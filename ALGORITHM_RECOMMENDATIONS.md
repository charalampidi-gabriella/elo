# Korta Algorithm — Proposed Changes & Recommendations

**Date:** 2026-05-14
**Sources:** `research/runs/2026-05-09-2010-fb-augmented-synthesis/` + `docs/01-product-improvements.md` + `elo-dashboard/KORTA_INTEGRATION.md` + marketing-psychology lenses already in the product doc.
**Scope:** Algorithm-level changes only — not the product guardrails already covered in `KORTA_INTEGRATION.md` §"Where it could go wrong" (confirmation, rate limits, dispute flow, etc.).

The current algorithm is **gradient Elo with experience-decayed K**, zero-sum preserved. All seven proposals below preserve zero-sum. Most are additive — the existing math stays; new factors slot into `K_match` or the seed rating.

---

## 1. Replace the seed rating with a calibration prior

Kills the cold-start blast radius. Today a new player enters with a single point estimate and the same K as any other newcomer.

**Research anchor:** Daniel Springer's *"I have no clue on my rating"* (ASTennis, FB-aug run) + the sub-band register split (*"3.5-low 4.0," "3.5ish," "may 2.0+"*). §2.1 of the product doc already specs a "not sure?" lane — the algorithm has to consume it.

**Change:**
- Onboarding emits a **starting rating + uncertainty pair** `(R₀, σ₀)`, not a single number. Three lanes:
  - **Verified import** (USTA / UTR / ATN screenshot OCR): `σ₀ = 120` Elo (~0.3 NTRP) → tight prior.
  - **Self-pick NTRP integer**: `σ₀ = 300`.
  - **"No clue" behavioral swipes** (rally length tolerance, shot pace, competitive vs social): `σ₀ = 400`, `R₀` inferred from swipe answers.
- `σ` folds into `K_eff` via a confidence multiplier:
  ```
  K_eff(player) = baseK × min(1, σ_player / σ_anchor) / (1 + n / H)
  ```
  with `σ_anchor = 200`. A "no clue" player gets `K_eff` ≈ 2× a verified import for the first ~H matches.
- Decay after each match: `σ ← max(σ_floor, σ × 0.92)`. After ~H matches `σ ≈ σ_floor` and the multiplier collapses to 1.
- Zero-sum preserved: per-match `K_match` is still `min(K_eff)` across participants. Confidence only **widens** an individual's K, never narrows the cap.

This is Glicko-flavored without rewriting to full Glicko-2.

**Psychology:** *Pratfall effect* (admitting the system is uncertain on day 1 increases trust), *Reciprocity* (we give a faster-calibrating rating in exchange for honest onboarding).

---

## 2. Sub-band display, not sub-band storage

The filter UI in §2.7 of the product doc must accept "3.5–4.0" / "3.5-low 4.0" / "3.5ish" — overlapping bands, not exact half-points. The algorithm shouldn't have 10 internal levels to predict.

**Change:**
- Internally store the raw Elo float — never quantize.
- Display layer maps to sub-bands **centred on the NTRP number** (the founder's mental model — a `3.5-mid` is USTA 3.50 exactly, not 3.75):
  - `3.5-low` ≈ USTA 3.40, `3.5-mid` = 3.50, `3.5-high` ≈ 3.60.
  - Round to nearest 0.5, then split the ±0.25 zone around it into thirds (mid: `|Δ| ≤ 1/12`).
  - Adjacent sub-bands don't tile (gap from 3.60 to 3.90); a filter that needs to span "3.5–4.0" passes a numeric `[R_min, R_max]` and ignores labels.
- Filters pass numeric `[R_min, R_max]` to the backend; algorithm doesn't care about the labels.

Smallest possible change to make the filter honest to the corpus vocabulary without distorting the math.

**Psychology:** *Liking / Unity* — mirroring the in-group's actual vocabulary register.

---

## 3. Reliability-weighted match evidence (the WhatsApp-leak plug, in math)

Right now the algorithm treats every confirmed match as full-fidelity data. It shouldn't.

**Research anchor:** Insight #4 of the FB-aug exec summary — WhatsApp leak is the silent retention killer; §2.2 promoted the in-app messaging + RSVP flow to P0 because no-show data lives off-platform otherwise. The algorithm should reward matches with full receipts.

**Change — `K_match` becomes:**
```
K_match = min(K_eff across participants) × w_evidence
```
where `w_evidence ∈ [0.5, 1.0]`:

| Evidence | `w_evidence` |
|---|---|
| Both confirmed + both checked in (geofence ping or live "I'm here") | 1.0 |
| Both confirmed, no check-in | 0.85 |
| Confirmed but >24h after match date | 0.7 |
| Walkover / retirement | 0.5 |

Zero-sum preserved (both sides scale equally).

**Psychology:** The same surface that plugs the WhatsApp leak (T-2h ping + check-in) is what gives a match full rating weight. *Loss aversion* sharpens — skipping check-in costs you rating points your win earned. *Switching costs* compound: every check-in is another receipt that lives only inside Korta.

---

## 4. "Would play again?" pulse as a sandbagger detector

**Research anchor:** §5 *Map ≠ Territory* — the one-tap post-match `y/n` prompt is already specced as a tertiary rating input. Make it concrete. Also: sandbagging is the #1 pain in the corpus (highest emotional intensity, 6/6 platforms baseline).

**Change:**
- Aggregate per player: fraction of opponents who answered *"no, would not play again"* over the last 20 matches → `q ∈ [0, 1]`.
- Trigger investigation when **both** are true:
  1. `q > 0.4` — most opponents flag a level mismatch.
  2. Wins are disproportionately against opponents within ±400 Elo (±1 level) — i.e., crushing peers, not losing to betters.
- **Action — do not silently penalize.** That's the *Cobra Effect* from §2.6 (people learn the pattern and game it). Instead:
  - Bump that player's `σ` back to `300` → re-enter "calibrating." K doubles for the next ~H matches.
  - Public-facing: the green **Match-verified** badge flips back to yellow **Self-reported**.
- The action is mechanical and explainable: "Your last 20 opponents flagged level mismatches; recalibrating." No accusation, no leaderboard shaming — the math corrects itself.

**Psychology:** *Authority + Pratfall* combo from §2.1 — admitting the rating can be wrong is what makes the rest of it trustworthy. *Default effect* — the default response to a sandbag pattern is recalibration, not punishment.

---

## 5. Soften the gradient at the mismatch tail

`KORTA_INTEGRATION.md` §"Gradient harshness" flagged this: a 3.5 beating a 2.5 in straight sets currently **loses** rating, which directly undermines §2.7's pickup-mode pitch (mixed-level matches should be socially viable).

**Change:**
- Cap `w` at **0.75** instead of 1.0. A 1.3-level mismatch is no longer "pure UTR" — there's always a 25% NP floor protecting the favorite for winning.
- Widen `GRADIENT_SPAN` from the current **400** (`= ELO_PER_USTA`, pure UTR at a 1.0-level gap) to **~600** (1.5 levels) on the internal scale. Smoother slope; close peer matches still move ratings, the cliff at the mismatch end is gentler.
- A/B both constants per Phase 4 of the integration plan — but ship the cap first; the cap is the one that has direct UX consequences (whether strong players accept pickup matches with weaker ones).

**Psychology:** Removes the *Cobra Effect* against the §2.7 pickup wedge — if the math punishes strong players for doing the social thing, they stop doing the social thing.

---

## 6. Doubles-partner-exploitation fix is non-optional given pickup mode

**Research anchor:** §2.7 specifies **"Doubles-default for the spontaneous flow"** — most pickup matches will be 2v2. `KORTA_INTEGRATION.md` §3.6 already names the failure mode (strong player carries weak one, both gain). The "track separately" recommendation goes from optional to load-bearing.

**Change:**
- Two ratings, two `n`, two `σ` per user: `(R_singles, R_doubles)`.
- Cross-feed only at onboarding: `R_doubles₀ = R_singles₀ + N(0, 50²)` (Gaussian noise so calibration paths diverge immediately).
- Display: single **Korta Rating** by default (singles if both exist; whichever has more matches if only one). Power users get a toggle.

Without this, pickup-mode doubles becomes the largest sandbagger vector in the product — a strong 4.0 carrying a 3.0 friend in doubles, both gaining rating, then the 3.0 entering singles inflated.

---

## 7. Anti-oscillation for hyperlocal clusters

**Research anchor:** Insight #5 + §2.7 — 3–5 mi default radius, Caswell/Pharr launch cluster. By design the first 6 months of matches concentrate inside one zip cluster, which is the textbook small-community oscillation case from `KORTA_INTEGRATION.md` §3.3.

**Change:**
- Track **opponent diversity** per player: number of distinct opponents in the last 20 matches, `d`.
- Per-match K modifier: `K_match × (0.7 + 0.3 × min(1, d / 10))`.
  - All 20 matches against 3 opponents → ~70% K weight.
  - 10+ distinct opponents → 100% K weight.
- Both sides get the same modifier — symmetric, zero-sum preserved.

Dampens the A-beats-B-beats-C-beats-A bounce. The deeper fix (cross-cluster matches stitching ratings together) is a platform-growth problem, not an algorithm one.

---

## 8. Surface `E(win)`, "potential ±X," and the confidence band on every match card

Already in `KORTA_INTEGRATION.md` Phase 3. Worth being explicit about the marketing-psychology hook:

- **Anchoring + loss aversion together:** "+18 / −22" on a candidate card anchors the gain before the swipe. The negative number does the *Commitment & Consistency* work — the user swipes knowing the cost.
- **Calibrating players see a wider ±range** — a visual *Pratfall* signal: "the system isn't sure about you yet, that's fine."

Pair this with the yellow `Self-reported` badge from §2.1 — same psychological mechanism, surfaced in two places.

---

## What I would NOT change (worth being explicit)

- **Zero-sum.** All seven proposals above preserve it. Inactivity decay would be the one tempting deviation; the cleaner answer is the inactivity-K-bump from `KORTA_INTEGRATION.md` §3.4.
- **Per-match constant-time updates.** No reason to move to a batch/replay model. σ-decay, evidence weight, diversity modifier, and the `q` aggregate are all O(1) lookups per match.
- **The gradient blend itself.** It's the right shape. Only the cap and span change.

---

## Suggested sequencing

1. **First** (no UX changes needed): add `σ` per user, evidence weight, soften gradient cap to 0.75. Pure backend, A/B against current users.
2. **Second** (UX): "no clue" calibration lane → emits `(R₀, σ₀)`. Doubles separation. Sub-band display layer.
3. **Third** (needs collected data): `q` aggregate → σ-bump recalibration trigger. Opponent diversity modifier.
4. **Gate on density:** do not ship any of this until cluster density crosses ~30 active 7-day users. The math is irrelevant in a ghost-town.

---

## New tunables to expose as config (extending the table in `KORTA_INTEGRATION.md`)

| Param | Suggested | Notes |
|---|---|---|
| `σ_anchor` | 200 | Confidence-multiplier denominator |
| `σ_floor` | 120 | Minimum uncertainty after many matches |
| `σ_decay` | 0.92 | Per-match uncertainty decay |
| `σ_init_verified` | 120 | Verified import lane |
| `σ_init_selfpick` | 300 | Self-pick NTRP integer |
| `σ_init_noclue` | 400 | Behavioral-swipe lane |
| `σ_bump_recalibration` | 300 | Sandbagger re-calibration trigger |
| `w_evidence_*` | 1.0 / 0.85 / 0.7 / 0.5 | Match-evidence weights |
| `w_gradient_cap` | 0.75 | New cap on `w` in the gradient blend |
| `GRADIENT_SPAN` | 600 | Up from current 400 (1.0 → 1.5-level crossover) |
| `q_recalibration_threshold` | 0.4 | Fraction of "wouldn't play again" to trigger |
| `d_diversity_window` | 20 | Match window for opponent-diversity count |
| `d_diversity_target` | 10 | Distinct opponents for full K weight |
