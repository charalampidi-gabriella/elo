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
Slider in the header, range 10–40. Not yet calibrated to a target — still open question.

## Tournament tab
- 5 players (A–E), editable names and starting USTA levels
- Starting ratings lock once the first match is logged
- Algorithm toggle recalculates the entire match history instantly (good for comparing UTR vs No Punishment on the same data)
- Match history shows before → after ratings per match
- Standings sorted by current rating with delta from start

## Open questions / next steps
- K calibration: how many points should move per match at different levels?
- Should K vary by player reliability (fewer matches played = higher K)?
- How to handle walkovers or retired matches?
- At what point does a rating become "reliable" (minimum match threshold)?
