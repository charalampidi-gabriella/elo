# Elo Dashboard — Project Notes

## What this is
A workbench for designing and testing an Elo-based rating system for USTA tennis players. Not a production app — built for algorithm exploration.

## Rating scale
USTA levels 1.0–7.0 are mapped to internal Elo by multiplying by 100.
- 3.5 → 350, 4.0 → 400, 7.0 → 700
- All Elo math runs on the internal scale; results are divided by 100 to display as USTA levels
- The 400 scaling constant stays intact, so a 2-level gap (~200 pts) gives ~76% win probability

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
- **GRADIENT_SPAN = 200** (`= ELO_PER_USTA`) — crossover to pure UTR at exactly a 1.0-level gap. Consequence:
  a 1-level favorite (e.g. 5.0 vs 4.0) winning only 6-4 **loses** points; 6-3 or better gains.
- **Trustworthy / veteran = 10 matches** — single shared threshold (= H).
- **No unknown players** — everyone gets a rating at signup (sure/quiz); no 3.5 cold-start fallback in production.
- **Walkovers / retirements rejected** — never count toward ratings.

## Open questions for cofounder meeting
- **Confidence head-start size**: how much should "sure" slow early movement? Currently `H/2`
  (treats a confident signup as 5 matches already played). Lighter option: `H/4` (~2.5 matches).
- **Confidence fade window**: how many matches until real results erase the head-start?
  Currently `2H` = 20 matches (linear fade).
- **Match status weighting**: should an auto-approved (24h) match move ratings as much as a
  mutually-confirmed one, or less? Currently they count equally; only `disputed` is dropped.
