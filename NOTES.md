# Elo Dashboard — Project Notes

## What this is
A workbench for designing and testing an Elo-based rating system for USTA tennis players. Not a production app — built for algorithm exploration.

## Rating scale
USTA levels 1.0–7.0 are mapped to internal Elo by multiplying by 400 (`ELO_PER_USTA`).
- 3.5 → 1400, 4.0 → 1600, 7.0 → 2800
- All Elo math runs on the internal scale; results are divided by 400 to display as USTA levels
- The expected-score divisor (`4 × ELO_PER_USTA` = 1600) is derived from the same constant, so a 2-level gap (~800 pts) still gives ~76% win probability after a scale change

## The two algorithms

### Tab 1 — UTR-style
```
S = games_won / total_games
```
Mirror of how UTR works. Zero-sum (Sa + Sb = 1). Problem: if you're a 5.0 beating a 3.0,
your expected score E is ~0.98. Even winning 6-3 6-3 gives S = 0.67 < E, so you lose points
for winning. Intentional in UTR (ratings reflect dominance), but may not fit our use case.

### Tab 2 — No Punishment (our chosen direction)
```
S = 0.5 × W + 0.5 × (games_won / total_games)
```
- W = win indicator (1 win, 0 loss)
- Winner's S is always between 0.5 and 1.0 — always > E in any realistic matchup
- Still zero-sum: Sa + Sb = 0.5 + 0.5×1 = 1 → no rating inflation
- Margin of victory still affects how many points you gain, just can't go negative for winning

## K factor
Controls max rating change per match. Stored as internal Elo points (K=32 → max USTA delta ±0.32).
**Decided: base K = 32**, with dynamic (per-player) decay — see "Locked decisions" below.

## Workbench (match-log replay)
- Editable roster of players with names and starting USTA levels
- Generate a biased match log (singles / doubles / both), replayed in insertion order
- Each match uses the ratings as they stood at that moment; regenerating or a scale/algorithm change recomputes the whole replay instantly
- Convergence chart plots every player's rating over the replay; standings sorted by final (non-zero) rating
- Per-player tracker shows before → after per match, net Δ, and biggest swing

## Locked decisions (chosen algorithm: non-zero-sum, per-player K)
- **Base K = 32** — newcomer's max swing ±0.32 USTA/match.
- **Dynamic K**: `K_eff = K / (1 + matches / H)` — newcomers move fast, veterans stabilise.
- **H = 10** — step halves by 10 matches. Doubles as the trustworthy/veteran threshold.
- **GRADIENT_SPAN = 400** (`= ELO_PER_USTA`) — crossover to pure UTR at exactly a 1.0-level gap. Consequence:
  a 1-level favorite (e.g. 5.0 vs 4.0) winning only 6-4 **loses** points; 6-3 or better gains.
- **Trustworthy / veteran = 10 matches** — single shared threshold (= H).
- **No unknown players** — everyone gets a rating at signup (sure/quiz); no 3.5 cold-start fallback in production.
- **Walkovers / retirements rejected** — never count toward ratings. This is about *broken*
  matches (no result, or a result the score can't express), and is separate from short play below.
- **Short sessions COUNT, weighted by evidence** — rec players go out, hit for a while and stop
  at 4-2; we want those logged. `ε = 1` if any set was completed, else `games / 10`.
  **A completed set is a full match**: a one-setter weighs the same as a 2-setter, since that's
  how rec tennis is actually played. ε scales K *and* the experience banked — both must use the
  same unit or short-session players freeze early (measured: K 0.080 vs 0.204 at equal games).
  Without ε a 4-2 moves a rating *more* than a full 6-4 6-4 (+0.114 vs +0.082), which is backwards.
- **Partial sets never decide a match** — the win term counts *completed* sets only
  (`hi ≥ 6 ∧ margin ≥ 2`); an unfinished set is games played, and shows up in the margin only.
  Before this, winning 6-3 then stopping at 2-4 read as a draw (+0.011 vs +0.171) and 0-4 as a
  loss, while walking off 3-1 up in a decider counted as a match win (+0.173 vs +0.013).
- **No tiebreaks** — sets run on advantage, so 7-6 is an *abandoned* set, not a completed one.
  7-5 and 8-6 still count. If Korta ever adopts tiebreaks this rule must be revisited.
- **Accepted trade-off**: ε caps at 1 per logged match, so splitting an afternoon into two
  one-set logs is worth ≈ +0.14 NTRP. Bounded and self-limiting; fix at the product layer
  (merge same-pair-same-day logs) rather than in the math.

## Open questions for cofounder meeting
- **Confidence head-start size**: how much should "sure" slow early movement? Currently `H/2`
  (treats a confident signup as 5 matches already played). Lighter option: `H/4` (~2.5 matches).
- **Confidence fade window**: how many matches until real results erase the head-start?
  Currently `2H` = 20 matches (linear fade).
- **Match status weighting**: should an auto-approved (24h) match move ratings as much as a
  mutually-confirmed one, or less? Currently they count equally; only `disputed` is dropped.

### Raised by the rec-scoring audit — still undecided

Everything below was measured against the real engine; the numbers are what the shipped code
does today. None of it is fixed, on purpose — each needs a product decision first.

- **No rating floor or ceiling** *(the one outright bug)*. Nothing clamps to the NTRP range.
  A 2.5 beginner losing their first 20 matches lands at **0.95** NTRP (label reads "1.0"),
  0.60 by 40 losses, 0.41 by 60; a 6.5 winning 40 straight reaches **8.40**. Decision needed:
  clamp the stored rating (simple, but creates a sticky floor — a player pinned at 1.0 stops
  registering evidence) or let the internal Elo float and clamp only at the display boundary
  (`toUsta` / `ustaLabel`). Recommended: clamp at display.
- **`6-6` stopped**. With no tiebreaks this is a real, loggable score. It reads as an undecided
  match at full evidence, so the favourite pays −0.090 against a weaker player. Is that a draw
  (defensible Elo — you failed to beat someone weaker) or a no-result that shouldn't be rated?
- **Short-set formats (Fast4, ITF first-to-4)**. Only matters if Korta ever offers them. A Fast4
  set won 4-2 is a *completed set* under ITF rules but reads as 60% evidence, and `4-2` is
  indistinguishable from a rec hitaround that stopped. Unfixable by threshold — it needs the
  format recorded on the match.
- **Split-logging edge**. Because ε caps at 1 per logged match, an afternoon logged as two
  one-set matches beats the same tennis logged as one 2-setter by ≈ **+0.14 NTRP** (+0.10
  sustained). Mitigation is product-layer: merge same-pair-same-day logs. Not implemented.
- **Collusion is cheap, and the non-zero design is why**. A settled 100-match accomplice can
  hand a friend **+1.77 NTRP** (3.50 → 5.27) for a personal cost of **0.18** (3.50 → 3.32,
  which doesn't even change their displayed band) — a **10:1** ratio, versus 1:1 between two
  newcomers. Mutual confirmation is no defence when both parties are complicit, and an alt
  account costs nothing at all. Needs behavioural detection (same-pair frequency, lopsided
  scorelines) or an explicit decision to accept the risk. Connects to *match status weighting*
  above.
- **Doubles coattails ride on the K gap, not the rating gap**. Rating spread is irrelevant —
  partners split the delta equally, so equal experience gives *identical* movement regardless
  of how far apart they are. What matters is experience: a 4.5 regular (30 matches) partnering
  a brand-new 3.5 gives the newcomer **+0.101** against the 4.5's **+0.013**, 8:1, for a result
  the 4.5 largely produced. Ordinary club pairing. This is the concrete case for the
  separate singles/doubles ratings recommended in KORTA_INTEGRATION.md §6.
- **Retirements/walkovers, if ever accepted**. Currently rejected outright, which is what makes
  them safe. If that changes, the score alone cannot express who won: a player who retires
  while ahead is recorded as the winner, inverting the sign (measured: the actual winner
  −0.262 while the retiree gains +0.262). Would require an explicit `winner` field on the
  match — evidence weighting only shrinks tiny-sample junk, it cannot fix a wrong sign.

### Rules to keep, not decisions

- **Canonical replay order.** Rating is order-dependent (inherent to sequential Elo). The 24h
  confirmation deadline bounds live exposure to **0.044 NTRP**; without any ordering discipline
  it is 0.228. Any *rebuild* of history (after an algorithm change) must replay in a fixed
  canonical order — sort by played-at, not confirmed-at — or every rebuild shifts ratings.
