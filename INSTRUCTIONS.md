# Elo Dashboard — How It Works

## Core Concept

This app calculates Elo-style ratings for tennis players using USTA ratings as a starting point.
Every player starts with a USTA rating that converts directly to an Elo number (USTA × 200).
After each match, ratings go up or down based on the result and the gap between the two players.

---

## The Three Algorithms

The workbench scores every match with the **Gradient** rule below. UTR-style and No-Punishment
are its two endpoints — worth understanding first.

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
w  = clamp(gap / 200, 0, 1)       gap = |Ra − Rb| in Elo points (200 = 1.0 USTA level)
S  = (1 − w) × S_NP + w × S_UTR
```

| Gap | w | Behaviour |
|-----|---|-----------|
| 0 (equal) | 0.00 | Full NP — winner always gains |
| 100 (0.5 levels) | 0.50 | Half NP / half UTR |
| 150 (0.75 levels) | 0.75 | Heavily UTR — a 7-5 win costs the favourite points |
| 200+ (1.0+ levels) | 1.00 | Pure UTR |

**Design intent**: equal players play under forgiving NP rules. As the rating gap grows,
the algorithm becomes progressively stricter — a heavily-favoured player who only squeaks
by 7-5 will lose points. The crossover where a 7-5 result breaks even is at ~1.05 levels.

Gradient is the scoring rule the workbench uses for **every** match, singles and doubles alike.

---

## The Elo Formula

After each match, both players' ratings update:

```
new_rating = old_rating + K × (S − E)

E = 1 / (1 + 10^((opponent_rating − your_rating) / 800))
S = your score from the match (see above)
K = how much ratings can move per match
```

`E` is your expected score based on the rating gap. If you perform exactly as expected,
your rating doesn't change. Beat expectations → gain points. Fall short → lose points.

### K Factor
K is a fixed app constant (32, shown in the header next to H). It sets the base amount a
rating can move per match, before the per-player decay below is applied. Higher K = faster,
more volatile; lower K = slower, more stable.

---

## The Workbench

The app is a single page — a **non-zero replay of a generated match log** for singles and/or
doubles. There are no other tabs. K (32) and H (10) are fixed and shown in the header.

### Generate (left panel)
- Choose a format — **singles**, **doubles**, or **both** (each generated match is
  independently 1v1 or 2v2).
- Set how many matches to generate (1–1000) and generate them. Matches are synthesised between
  the roster players and biased to real-world odds (a 5.0 beats a 4.5 ≈ 98%), with realistic
  margins and set counts.
- The roster lists every player with their starting USTA rating.

### Non-zero replay
Every generated match is replayed in order, each using the ratings *as they stood at that
moment*. Unlike a classic zero-sum Elo, **each player moves by their own `K_eff`**:

```
K_eff = K_SCALE × K / (1 + n / H)

n = matches this player has already played
H = 10 (decay half-life in matches)
```

- Newcomers (small `n`, high K) move fast; veterans (large `n`, low K) barely budge.
- Brand-new players also get a short **calibration head-start** — they move roughly twice as
  fast at the very start, easing back to the normal curve by about `2H` (20) matches.
- Because the two sides use different K, their deltas don't cancel — the total rating in the
  system **drifts** as newbies and veterans converge at different speeds. That drift is the
  whole point of the page.
- **Doubles**: a team's rating is its two players' average; the team's delta is split equally
  between the partners. Singles is just the one-player-per-team case.

### Convergence chart & standings (right panel)
- The **convergence chart** plots every player's rating across the replay, so you can watch
  ratings settle.
- **Standings** rank all players by their final (non-zero) rating.

### Player tracker
Pick any player from the dropdown to see their match-by-match rating fluctuation: number of
matches played, starting USTA, net change, biggest single-match swing, a personal rating line,
and a per-match history list.

---

> Scale note: ratings are on the NTRP scale internally (`Elo = USTA × 200`). Everything
> scale-dependent — the expected-score divisor (800), the gradient span (200), and the K
> multiplier — is derived from the `ELO_PER_USTA` constant, so changing the scale preserves
> the calibration. When this moves into the Korta app the same numbers become "Korta score".
