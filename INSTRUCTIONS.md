# Elo Dashboard — How It Works

## Core Concept

This app calculates Elo-style ratings for tennis players using USTA ratings as a starting point.
Every player starts with a USTA rating that converts directly to an Elo number (USTA × 100).
After each match, ratings go up or down based on the result and the gap between the two players.

---

## The Three Algorithms

### UTR-style
The score `S` (how well you "did" in this match) is purely based on game ratio:

```
S = games_won / total_games
```

Win 6-0, 6-0 → S = 1.0. Lose 0-6, 0-6 → S = 0.0.
The margin of victory matters enormously. Close losses hurt almost as much as the actual loss.
If you lose a match but win more than half the total games (e.g., 4-6, 7-5, 6-7), you can
actually *gain* rating even though you lost.

### No Punishment (Hybrid)
The score `S` blends the win/loss outcome with game ratio:

```
S = 0.5 × win + 0.5 × (games_won / total_games)

win = 1 if you won more sets, 0 if you lost, 0.5 if tied
```

Whether you won or lost counts for half the score. Game margin still matters but is tempered
by the binary outcome. Losing 4-6, 4-6 → S = 0.22 instead of 0 in pure UTR.

**The key difference**: UTR-style can reward you for losing closely *or* punish you for
winning sloppily. No Punishment anchors the result to win/loss first, then adjusts by margin.

### Gradient
A blend of NP and UTR that scales with the rating gap between the two players:

```
w  = clamp(gap / 130, 0, 1)       gap = |Ra − Rb| in Elo points
S  = (1 − w) × S_NP + w × S_UTR
```

| Gap | w | Behaviour |
|-----|---|-----------|
| 0 (equal) | 0.00 | Full NP — winner always gains |
| 50 (0.5 levels) | 0.38 | Mostly NP |
| 100 (1.0 level) | 0.77 | Heavily UTR — a 7-5 win costs the favourite points |
| 130+ (1.3+ levels) | 1.00 | Pure UTR |

**Design intent**: equal players play under forgiving NP rules. As the rating gap grows,
the algorithm becomes progressively stricter — a heavily-favoured player who only squeaks
by 7-5 will lose points. The crossover where a 7-5 result breaks even is at ~1.05 levels.

The Gradient mode is available on the **Single Match** tab (algorithm toggle, top-right)
and on the **Doubles** tab (toggle inside the match panel).

---

## The Elo Formula

After each match, both players' ratings update:

```
new_rating = old_rating + K × (S − E)

E = 1 / (1 + 10^((opponent_rating − your_rating) / 400))
S = your score from the match (see above)
K = how much ratings can move per match
```

`E` is your expected score based on the rating gap. If you perform exactly as expected,
your rating doesn't change. Beat expectations → gain points. Fall short → lose points.

### K Factor
The K slider in the header (range 10–40, default 32) controls how much each match moves
ratings. Higher K = faster changes, more volatile. Lower K = slower, more stable.

---

## Confidence, Evidence, Diversity & Re-measure

These four features layer trust and proof onto the core Elo math. **Zero-sum is preserved
everywhere** — every effect that changes a match's impact does so through a single match-wide
scalar (`K_match`), so the points one player gains the other still loses. The only feature that
ever changes the *displayed* number without a match is re-measure (it just rewinds a clock).

> Scale note: ratings are still on the NTRP scale internally (`Elo = USTA × 100`). When this
> moves into the Korta app the same numbers become "Korta score" — at which point
> `GRADIENT_SPAN`, the uncertainty bands, and the diversity target must be re-tuned to the new
> scale.

### Confidence (two-option signup) — L1 + L3

At signup a player answers one question with two options:

- **sure / proof** — they know their level or can show a rating. Treated as already-calibrated.
- **took quiz** — a loose starting number; treated as volatile until they log matches.

This drives two separate things:

- **L1 — where you sit on the K-decay curve.** A "sure" player gets a head-start of `+H`
  effective matches, so they start at `K_eff = baseK/2` (stable). A "quiz" player starts at
  effective experience 0 (full `K_eff = baseK`, moves fast). This is the *only* confidence
  effect on the size of the rating swing, and it flows through the existing `K_match = min(K_eff)`
  rule — so zero-sum is untouched. Note: because a match shares one `K`, a quiz-player facing a
  settled "sure" player still moves at the slower player's `K` — the seesaw is symmetric. Quiz
  players converge fast mainly when they play other unsettled players.
- **L3 — an uncertainty band (in USTA levels).** "sure" starts at ±0.20, "quiz" at ±0.60, both
  decaying toward a ±0.10 floor as matches are played. This **never** changes how much the
  rating moves — it only drives display: the "calibrating ±x" badge, the fuzzy-label width, and
  the pre-match outcome range.

The confidence toggle locks once a match is logged (it is part of the starting rating).

### Confirmation status — Korta confirmation flow

Skill is **binary**: a match either counts at full weight or not at all. There is no partial
down-weighting — that keeps the skill number purely about results. This mirrors Korta's flow:
the submitter logs a score, the opponent confirms, and only then does it count.

| Status    | Counts? | Meaning                                                |
|-----------|---------|--------------------------------------------------------|
| confirmed | yes     | opponent confirmed the score                           |
| auto (24h)| yes     | opponent didn't respond within 24h → auto-counts       |
| disputed  | **no**  | opponent proposed a different score, no agreement reached |

A **disputed** match is recorded but excluded from skill entirely: zero delta, no experience
gained, and it does not count toward opponent-diversity history. In the Multi-match log it shows
struck-through with a "disputed" tag and `K = —`. (If a dispute is *resolved* by agreeing on a
score, that agreed match is just a normal `confirmed` match.)

Note: this replaced an earlier graduated "gold-star" weight (×0.85 / ×0.5 / ×0.4). Korta has no
partial weighting — the only behavioural/trust signals (reliability, no-shows, streaks) live in a
**separate currency**, never in the skill score.

### Opponent diversity — anti-circling

Playing the same few people over and over makes ratings spin in circles, so `K_match` is reduced
when a player's recent opponents lack variety:

```
factor = clamp(distinct_recent_opponents / 8, 0.5, 1.0)   // over the last 20 matches
```

Fewer than 5 recent matches → no penalty (too little history to judge). The match uses the
**minimum** factor across its participants (single scalar → zero-sum preserved). The Multi-match
standings show each player's `div` factor; the log shows `div×0.xx` when a match was discounted.

### Re-measure (sandbagger re-check) — #4

The Multi-match standings have a re-measure button (↻) per player. It does **not** punish:
it sets `remeasureAtN` to the player's current match count and drops them back into the "quiz"
lane, so their K-decay clock rewinds and their *future* matches move fast again until they
re-settle. A ↻ marker appears next to re-measured players. Use it to model "this player's level
seems off — measure them again."

### Pre-match preview — #8 (Singles tab)

The Singles tab shows a **Before You Play** card from Player A's perspective:

- **Win probability** = `E(A)`, drawn as a bar.
- **If you win / if you lose** — the rating swing for a decisive win (12-6 games) vs a decisive
  loss, using the current `K_match` (including evidence weight).
- For a player who is still calibrating (wide L3 band), the swing is shown as a **range** that
  widens with their uncertainty, with a note explaining why.

---

## The Global Header

**K slider**: Applies to all tabs. Drag to change how much each match affects ratings.

---

## Tab 1 — Single Match

A calculator for one match between two players.

**Inputs:**
- Player names and starting USTA ratings
- Set scores (add up to 3 sets)
- Algorithm toggle (top-right): **UTR-style / No Punishment / Gradient**

**Output:**
Shows the rating change for both players under the selected algorithm:
- New USTA rating after the match
- Delta (+ or −) shown with a colored bar
- The WIN badge on whoever won
- In Gradient mode: blend weight `w` and label (e.g. "77% UTR") shown in the stats panel

This tab is for understanding how a specific result affects two specific players. Use it to
answer "what happens to my rating if I lose 6-4, 3-6, 4-6?"

---

---

## Tab 2 — Doubles

A match calculator for a doubles pair vs doubles pair. Each team has two players; Elo
updates are split equally between both players on the same team.

**Algorithm toggle** (inside the match panel): **Hybrid / Gradient**
- Hybrid: winner's team always gains points regardless of margin
- Gradient: uses team average ratings to compute the blend weight `w`; a heavily-favoured
  team that only wins 7-5 will lose points

**Inputs:**
- Names and USTA ratings for all four players
- Set scores

**Live preview** (score panel, bottom):
- Team average Elo for each side
- Blend weight `w` (Gradient mode only)
- E(A wins) — expected win probability for Team A

**Log Match**: records the result and advances the running Elo state so subsequent matches
in the same session build on each other. Clear History resets ratings back to USTA starting
values.

**Equal split**: each player on the winning/losing team receives the same delta
(`team_delta / 1`; effectively the full team delta applied to each individual).

---

## Tab 3 — Tournament

A free-form match log for any group of players. No bracket structure — just add matches in
any order.

**Left panel:**
- **Players**: Up to any number of players. Edit names and starting USTA ratings. Once you
  add a match, starting ratings lock (the match history would be inconsistent otherwise).
- **Standings**: Ranked by UTR-style final rating. Shows current UTR and No Punishment
  ratings with deltas for each player.

**Right panel:**
- **Add Match**: Pick any two players, enter set scores, click Add. The match is appended
  to the log and ratings recalculate instantly.
- **Match History**: Every match listed with per-player rating changes under both algorithms.
  Most recent matches appear first. "Clear all" resets to starting ratings.

**How ratings accumulate**: Matches are replayed in the order they were added. Each match
uses the ratings as they stood at that moment (not the starting ratings). So match 3 uses
the ratings after matches 1 and 2.

---

## Tab 4 — Bracket

An 8-player single-elimination bracket simulator.

**Left panel — Bracket:**

Players are seeded by USTA rating (highest = seed 1). The bracket draws are:
- QF 1: Seed 1 vs Seed 8
- QF 2: Seed 5 vs Seed 4
- QF 3: Seed 3 vs Seed 6
- QF 4: Seed 7 vs Seed 2

Click any match to open the score entry panel below the bracket. Enter set scores and click
**Save Score**. The winner automatically advances to the next round. The next round's match
boxes update to show who qualified.

**Random bracket**: Fills in all matches with random realistic scores instantly. Click
multiple times to re-roll.

**Reset**: Clears all scores back to an empty bracket (players and seedings stay).

**Right panel:**
- **Final Ratings**: All 8 players ranked by UTR-style final rating. Shows starting USTA,
  UTR result, No Punishment result, and deltas. Champion marked with ★.
- **Results**: Chronological match results (QF → SF → F) showing who beat whom and the score.

**Important**: Elo calculations run through matches in round order (all QFs first, then SFs,
then the Final). This means an upset in the quarterfinals affects the Elo going into the
semifinal.

---

## Tab 5 — Simulator

The core of what this app is built for: feed in a large set of match data and see how ratings
settle under both algorithms.

### K Factor Formula (left panel, top)

Toggle between two modes:

**Fixed**: K is constant for every match for every player. Simple and consistent.

**Dynamic**: K decreases as a player accumulates matches:

```
K_eff = K / (1 + n / H)

n = number of matches this player has played so far
H = half-life (tunable 3–30, default 10)
```

At n=0: K_eff = K (full movement for new/unrated players).
At n=H: K_eff = K/2 (rating is half as volatile after H matches).
At n=2H: K_eff = K/3, and so on.

**Why this matters**: A player entering with a USTA estimate that's off by a lot will
correct quickly in their first few matches, then stabilize. Established players with many
matches will have more predictable, stable ratings. This better reflects how real rating
systems handle uncertainty.

The half-life slider controls how fast ratings stabilize. Low H (e.g., 5) means ratings
lock in quickly. High H (e.g., 25) means they keep moving for a long time.

When dynamic K is on, the standings table shows `K≈X` under each player's match count so
you can see exactly what K they're operating at.

### Players panel
Add or remove players. Each player has a name and a starting USTA rating. You can add
as many as you want. Removing a player also removes all their matches from the log.

### Add Match
Manual one-at-a-time match entry, same as Tournament tab.

### Bulk section

**Generate random**: Creates N random matches between your players (default 20, up to 500).
Scores are realistic (random set wins, occasional 3-set matches). Use this to stress-test
how ratings converge over a simulated season.

**Import CSV**: Paste raw match data, one match per line:

```
PlayerA,PlayerB,set1_A_games,set1_B_games,set2_A_games,set2_B_games
PlayerA,PlayerB,set1_A,set1_B,set2_A,set2_B,set3_A,set3_B  (3-set match)
```

Example:
```
Alice,Bob,6,4,6,3
Bob,Carol,3,6,6,2,6,4
Carol,Alice,6,1,6,2
```

Players that appear in the CSV but aren't in the roster are automatically added at USTA 3.5.
A header row (if present) is automatically skipped.

### Results table
All players ranked by UTR-style final rating. Columns:
- **start**: starting USTA rating
- **UTR**: final rating under UTR-style algorithm
- **Δ**: change from starting rating (green = up, red = down)
- **NP**: final rating under No Punishment algorithm
- **Δ**: change under No Punishment
- **n**: number of matches played (+ effective K when dynamic mode is on)

### Match log
Last 30 matches shown in reverse order. The winner's name is brighter. Useful for
verifying imports or checking what was generated.
