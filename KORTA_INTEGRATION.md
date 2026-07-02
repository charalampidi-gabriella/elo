# Korta Rating Algorithm — Design & Integration Notes

## TL;DR

The current algorithm is **gradient Elo with experience-decayed K**, preserved zero-sum. It's a good fit for Korta's match-logging + rating surface, but self-reported matches open up several failure modes that need product guardrails (verification, rate limits, provisional ratings) more than they need algorithm changes.

---

## How the algorithm works

### 1. The core Elo update

After each match:

```
new_rating = old_rating + K_match × (S − E)

E = 1 / (1 + 10^((opponent − you) / 800))   ← expected win probability (divisor = 4 × ELO_PER_USTA)
S = your "score" for this match (see §2)
K = how much the rating is allowed to move
```

If you perform exactly as expected (`S = E`), your rating doesn't change. Outperform → gain. Underperform → lose. Classic Elo.

### 2. Gradient `S` — the margin-of-victory blend

Pure win/loss `S` ignores how dominant the match was. Pure games-ratio `S` (UTR-style) can punish a favourite who wins 6-4 instead of 6-0. The gradient compromise:

```
w       = clamp(|Ra − Rb| / 200, 0, 1)        ← gap in internal Elo points (200 = 1.0 USTA level)
S_NP    = 0.5 × (win indicator) + 0.5 × games_ratio
S_UTR   = games_ratio
S       = (1 − w) × S_NP + w × S_UTR
```

| Rating gap    | `w`  | Behaviour                                                           |
|---------------|------|---------------------------------------------------------------------|
| 0 (equal)     | 0.00 | Pure No-Punishment — winner always gains points                     |
| 1.0 level     | 0.77 | Heavily UTR — a favourite squeaking out 7-5 starts to lose points   |
| ≥1.3 levels   | 1.00 | Pure UTR — margin of victory is the whole story                     |

**Intent**: close matches between peers are forgiving; big favourites are expected to dominate, and only dominant scores keep their rating intact.

### 3. Dynamic K — experience-based decay

Every player tracks `n` = matches played. Their per-player K is:

```
K_eff(player) = baseK / (1 + n / H)
```

- **H** is a half-life in matches: at `n = H`, `K_eff = baseK / 2`; at `n = 2H`, `K_eff = baseK / 3`.
- New players move fast (rating finds its level). Veterans move slowly (established ratings are stable).

### 4. Match K — zero-sum preserving

`K_eff` is per player, but a single match needs one K to stay zero-sum:

```
K_match = min(K_eff across all participants)
```

The least-experienced player's K **caps** the match. Doubles: min across all 4 players. A veteran's rating is protected from being dragged around by a newbie; a newbie's rating still moves fast when playing other newbies.

Team deltas are symmetric (+Δ / −Δ) and split equally within a team → **Σ deltas = 0** across the match, always. No inflation. This is non-negotiable.

---

## How this maps to Korta

### Rating scale

The mockup shows a rating like **1,240** — classic Elo magnitude (beginners ~1000, strong club players ~1800+). The dashboard uses USTA × 200 internally (700 → 3.5; the chess-Elo convention of 200 points per skill level). Same math, different display scale. Two options for Korta:

- **Option A — keep classic Elo display**: store and show the raw Elo number. No conversion needed. Onboarding asks for self-reported skill or USTA and maps it to a starting Elo (e.g., `1000 + (usta - 3.0) × 200`).
- **Option B — dual display**: show a "Korta Rating" (1,240) prominently, with an optional USTA equivalent underneath for legibility.

⚠ **Scale-derived constants must move together.** The dashboard already uses the chess-Elo convention of 200 Elo per USTA level (`ELO_PER_USTA = 200`). Everything scale-dependent is derived from that constant — the expected-score divisor (`4 × ELO_PER_USTA` = 800), `GRADIENT_SPAN` (`= ELO_PER_USTA` = 200, so pure UTR at a 1.0-level gap), and the K multiplier (`K_SCALE = ELO_PER_USTA / 100`). If Korta picks a different points-per-level, change only `ELO_PER_USTA`; the divisor, span, and K scaling follow automatically and the win-prob calibration is preserved. The uncertainty bands and diversity target are expressed in USTA levels and are already scale-independent.

### Signup → starting rating

The signup screen ("What's your level?") offers two paths. Both produce a `Player` for the dashboard's replay engine: `{ usta, confidence }`. `confidence` drives both the K-decay seed (L1) and the uncertainty band (L3) — see §"Cold-start" below for failure modes this addresses.

**Picker path** — user selects an NTRP band (2.5 / 3.0 / 3.5 / 4.0 / 4.5 / 5.0+) and a sub-band (low / mid / high). Self-asserted level → `confidence: "sure"`. The NTRP number is the **centre** of the sub-band, with low/high a small step either side (±0.10). `mid` is the band's nominal value exactly:

| Sub-band | USTA offset from band centre |
|---|---|
| low  | −0.10 |
| mid  | ±0.00 |
| high | +0.10 |

Full table:

| Picker selection      | USTA | Internal Elo (USTA × 200) |
|-----------------------|------|--------------|
| 2.5-low / mid / high  | 2.40 / 2.50 / 2.60 | 480 / 500 / 520 |
| 3.0-low / mid / high  | 2.90 / 3.00 / 3.10 | 580 / 600 / 620 |
| 3.5-low / mid / high  | 3.40 / 3.50 / 3.60 | 680 / 700 / 720 |
| 4.0-low / mid / high  | 3.90 / 4.00 / 4.10 | 780 / 800 / 820 |
| 4.5-low / mid / high  | 4.40 / 4.50 / 4.60 | 880 / 900 / 920 |
| 5.0+ (no sub-band)    | 5.00               | 1000            |

Note: adjacent sub-bands don't tile — there's a 0.30-USTA gap between e.g. `2.5-high` (2.60) and `3.0-low` (2.90). That's intentional: the picker is a chooser of discrete plausible self-ratings, not a continuous slider. A player who feels "between 2.5 and 3.0" should round to whichever side feels closer; if they're genuinely uncertain, the quiz path is the right answer. K-decay closes the gap fast in either case.

5.0+ is an open bucket on the picker — no sub-band shown. Treat it as 5.00; a genuinely stronger player will rise through K-decay (a "sure" 5.0+ player still starts at `K_eff = baseK/2`, which is volatile enough to lift them in ~H matches if they're winning decisively).

**Quiz path** — "Help me figure it out". The quiz resolves an NTRP band but typically not a sub-band → map to the band centre (X.00). `confidence: "quiz"`, which means the uncertainty band starts at ±0.60 USTA levels (vs ±0.20 for "sure") and `K_eff` starts at full `baseK` (vs `baseK/2` for "sure"). Both effects fade with matches played.

**Why picker = "sure":** the dashboard's confidence toggle is labelled "sure / proof", but per the L1+L3 model, `confidence` only seeds *initial* volatility and uncertainty — both fade by ~2H matches. Treating a confident self-rating as "sure" gives users credit for knowing their level; if they're wrong, normal K-decay corrects it within the same window. The "Self-rated → Match-verified after 5 matches" copy on the signup screen is consistent with this — the badge change is cosmetic; the math is already calibrating from match 1.

**Round-trip with `ustaLabel`:** the dashboard's display function carves a ±0.25 zone around each 0.5-step centre into thirds (mid: `|Δ| ≤ 1/12 ≈ 0.083`). Signup values round-trip cleanly: 3.40 → "3.5-low", 3.50 → "3.5", 3.60 → "3.5-high". After a few matches a rating drifts; once `|Δ|` crosses 0.083 the label moves to low/high, and once it crosses 0.25 the base level rolls over (3.75 → "4.0-low").

```ts
// Reference implementation — drop into Korta backend as-is.
type NtrpBand = 2.5 | 3.0 | 3.5 | 4.0 | 4.5 | 5.0;
type SubBand = "low" | "mid" | "high";
const SUBBAND_OFFSET: Record<SubBand, number> = { low: -0.10, mid: 0, high: +0.10 };

function signupToUsta(band: NtrpBand, sub?: SubBand): number {
  return band + SUBBAND_OFFSET[sub ?? "mid"];
}

// Picker → confidence "sure"; Quiz → confidence "quiz".
const fromPicker = (band: NtrpBand, sub: SubBand) =>
  ({ usta: signupToUsta(band, sub), confidence: "sure" as const });
const fromQuiz = (band: NtrpBand) =>
  ({ usta: signupToUsta(band, "mid"), confidence: "quiz" as const });
```

A third path — "I have proof" (USTA card / verified rating upload) — isn't in the current signup screen but would map the same way as the picker (`confidence: "sure"`) with potentially a smaller starting uncertainty than ±0.20 if proof is verified. Mention this as a future hook.

### The match-logging flow feeds the rating

Korta's loop is: log a match → rating updates → shows on profile/activity feed. The algorithm plugs in at the moment a match is confirmed:

1. Player logs result (score, opponent, sets).
2. Opponent confirms (**critical — see failure modes**).
3. Server runs one replay step: look up both players' current rating + `n`, compute `K_match`, apply deltas, increment `n` for both.
4. Deltas and new ratings are written to the activity feed ("+18 Korta points").

This is a per-match constant-time operation. No need to replay history unless a past match is disputed or edited.

### Matchmaking integration ("Players Near You")

The rating is already the right signal for "same level" matchmaking. Recommendations:

- **Filter by rating band**: show players within ±150 points (~0.75 levels) by default. Tunable by the user.
- **Show E(win)**: when browsing a potential opponent, display their rating plus "E ≈ 58%" so the user understands the matchup.
- **Don't hide rating behind distance only**: if two players have a 500-point gap, proximity doesn't make the match good.

### Doubles in Korta

Same algorithm handles doubles — team Elo = average of the two partners. `K_match = min` across all 4. Integrates cleanly **if** Korta models doubles as "4 player IDs + one score." No per-doubles-partnership rating needed.

---

## Where it could go wrong in Korta's context

These are **product problems more than math problems**. The algorithm can't defend itself against bad input.

### 1. Self-reported match fraud (highest risk)

Self-reporting is the single biggest attack surface. Specific failure modes:

- **Sandbagging**: player deliberately throws matches (or only logs losses) to keep rating low, then crushes "Players Near You" matches for ego wins or tournament seeding abuse.
- **Phantom matches**: logging matches that didn't happen, against consenting friends (collusion — trade wins to both gain).
- **One-sided logging**: only the winner logs; loser never confirms; rating changes without consent.

**Mitigation (product, not algorithm):**
- Matches require **both-player confirmation** to count. Log in "pending" state, apply deltas only on confirmation.
- **Rate limit** rating-changing matches: e.g., max 3 per day, max 7 per week per pair. Prevents grinding against the same partner.
- **Flag anomalies**: a player reporting >N matches per day, same opponent pair repeatedly, or matches that repeatedly trigger large rating swings against weaker players — surface for review.

### 2. Cold-start / bad starting rating

Gradient Elo assumes starting ratings are approximately correct. A new player who is actually much stronger than their starting rating will:

- Win early matches by huge margins.
- Their rating rises, but so do their opponents' who lose more than expected.
- Net effect: early opponents' ratings are **dragged down unfairly** before the new player settles.

**Mitigation:**
- **Provisional period**: first ~H matches, mark rating as provisional; consider not letting a provisional player *lower* an established player's rating (or dampen the established player's downside). This breaks zero-sum transiently, so flag it as a design tradeoff.
- **Onboarding skill self-assessment**: ask good enough questions at signup (USTA level, years playing, recent competitive results) to place the rating within ±200 points (±1 level) on day one.

### 3. Small-community oscillation

Korta's "Players Near You" will naturally concentrate matches within a small group. If 5 people only play each other, ratings can:

- Oscillate (A beats B, B beats C, C beats A — ratings bounce but nothing stabilises).
- Drift as a cluster (the whole group's average rating is arbitrary relative to the rest of the platform).

The algorithm is **zero-sum within a match**, not between disconnected communities. A Denver cluster and an Austin cluster that never cross-play will have ratings that are internally consistent but not globally comparable.

**Mitigation:** mostly a platform-growth problem — over time, travel and cross-region matches will stitch clusters together. In the short term, be honest in the UI: rating comparisons are strongest within your local pool.

### 4. Stale / inactive ratings

A player improves in real life but doesn't log matches — their Korta rating stays stuck. Or a player stops playing for a year; their rating shouldn't stay authoritative.

**Options:**
- **Do nothing** (simplest, and honestly defensible — rating reflects the last observed data).
- **Inactivity decay** toward a neutral prior (e.g., rating drifts 1% per month of inactivity). This breaks zero-sum.
- **Inactivity K bump**: on return from inactivity, temporarily raise that player's `K_eff` so their first few matches re-calibrate faster. This preserves zero-sum and is the cleanest option.

### 5. Gradient harshness on mismatches

When a strong player plays a weak one (1.3+ level gap), the gradient goes to pure UTR. A 6-4, 6-4 win (20-8 games, ratio 0.71) against a much weaker opponent gives `S = 0.71`, which is probably **below `E`** (expected score of someone 1.3 levels higher is ~0.90). So the favourite *loses points* despite winning in straight sets.

In Korta this might feel punitive and discourage stronger players from casual matches with weaker ones — defeating the "match with nearby players" premise.

**Mitigation**: consider **softening the gradient** for Korta — e.g., cap `w` at 0.8 instead of 1.0, or widen `GRADIENT_SPAN` beyond one level (e.g. `1.5 × ELO_PER_USTA`) so pure UTR only kicks in at a larger gap. This means close wins still cost something for big favourites, but less aggressively. Trade-off: more rating inflation-pressure on high ratings.

### 6. Doubles partner exploitation

Pair a strong player with a weak one, match them against two middling players. Team average is equal, so E ≈ 0.5 — but the strong player carries the team to a win. Both partners gain the same delta, which means the weak player rides the strong one's coattails.

This is a known-but-tolerable property of average-team Elo. In Korta's context, if "find a doubles partner" is a surfaced feature, it could be actively gamed.

**Mitigation**: track singles and doubles ratings **separately** (recommended regardless — they're different games). Don't let doubles outcomes affect singles rating or vice versa.

### 7. Retirements / abandonments

Player A is winning, player B retires. How does that score? Currently no handling. Options:
- Score it as played (whatever games were completed, winner gets the set).
- Score it as a walkover: winner gets `S = 1.0`, use a **reduced K** (e.g., half) to reflect incomplete data.
- Don't count it at all. Simplest and defensible.

### 8. Disputed matches

Player A logs 6-4, 6-4. Player B says it was 6-4, 4-6, 6-4. Both submit; neither confirms. Must have a product path: a dispute flow, optionally a third-party verifier (club admin, league admin), or default to "match doesn't count until both agree."

---

## Integration plan

In rough order of what to ship first:

### Phase 1 — Plumb the algorithm in (days, not weeks)

- Port the `replay()` function from `app/page.tsx` into Korta's backend (same math; it's ~40 lines of pure TypeScript).
- Decide rating scale (§"Rating scale" above) and set the `GRADIENT_SPAN` constant to match.
- Schema: each user has `rating` (float) and `n` (int, matches played). Each match has `teamA`, `teamB`, `sets`, `confirmedAt`, `ratingDeltas` (snapshot per player).
- On match confirmation: run one step, persist the deltas in the match row **and** update the players. The snapshot is what lets you show "+18 Korta points" in the activity feed forever, even if the algorithm is later retuned.

### Phase 2 — Guardrails

- Both-player confirmation required.
- Rate limits on matches/day and matches/pair.
- Provisional rating flag for `n < H`; show a badge in the UI ("calibrating").

### Phase 3 — Matchmaking surface

- Rating band filter on "Players Near You."
- Show `E(win)` on each candidate.
- On match proposal: show "potential rating change: +X / −Y" for both players so expectations are clear.

### Phase 4 — Tuning & monitoring

- Dashboard (internal) showing rating distribution, match volume, flag counts.
- A/B the gradient span (200 vs 300 — i.e. pure UTR at a 1.0- vs 1.5-level gap) on a subset of new users; measure whether strong players play weaker ones more.
- Consider inactivity K-bump once there's >3 months of data.

### Parameters to expose as config (not constants)

These should be environment/remote-config, not hard-coded:

| Param          | Current | Notes                                                |
|----------------|---------|------------------------------------------------------|
| `baseK`        | 32      | Global multiplier for rating volatility              |
| `H`            | 10      | K half-life in matches                               |
| `GRADIENT_SPAN`| 200     | `= ELO_PER_USTA`; pure UTR at a 1.0-level gap        |
| `RATING_SPREAD`| 800     | The `/800` (`4 × ELO_PER_USTA`) in the expected-score formula |
| `ELO_PER_USTA` | 200     | Internal Elo points per USTA level; drives the above |
| `PROVISIONAL_N`| H       | Matches before "calibrating" badge disappears        |

---

## What the algorithm *doesn't* decide

Worth being explicit:

- **Seeding for tournaments / ladders** — rating is an input, but tournament director can override.
- **Skill tiers / titles** — "3.5 NTRP equivalent" or "Silver tier" is a UI layer on top of the rating number, and needs separate cutoffs.
- **Anti-fraud** — the algorithm is completely trusting of its inputs. All fraud defence lives at the match-confirmation layer.
- **Rating privacy** — if some users want their rating hidden, that's a product decision; the math runs the same.
