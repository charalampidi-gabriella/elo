# Elo Dashboard — How It Works

## Core Concept

This app calculates Elo-style ratings for tennis players using USTA ratings as a starting point.
Every player starts with a USTA rating that converts directly to an Elo number (USTA × 400).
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
w  = clamp(gap / 400, 0, 1)       gap = |Ra − Rb| in Elo points (400 = 1.0 USTA level)
S  = (1 − w) × S_NP + w × S_UTR
```

| Gap | w | Behaviour |
|-----|---|-----------|
| 0 (equal) | 0.00 | Full NP — winner always gains |
| 200 (0.5 levels) | 0.50 | Half NP / half UTR |
| 300 (0.75 levels) | 0.75 | Heavily UTR — a 7-5 win costs the favourite points |
| 400+ (1.0+ levels) | 1.00 | Pure UTR |

**Design intent**: equal players play under forgiving NP rules. As the rating gap grows,
the algorithm becomes progressively stricter — a heavily-favoured player who only squeaks
by 7-5 will lose points. The crossover where a 7-5 result breaks even is at ~1.05 levels.

Gradient is the scoring rule the workbench uses for **every** match, singles and doubles alike.

---

## The Elo Formula

After each match, both players' ratings update:

```
new_rating = old_rating + K × (S − E)

E = 1 / (1 + 10^((opponent_rating − your_rating) / 1600))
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

The app has two pages, switchable from the header. K (32) and H (10) are fixed on both and
shown in the header.

- **Combined** — a **non-zero replay of a generated match log** for singles and/or doubles.
  Population behaviour over hundreds of matches.
- **Single match** — one match, no history, with every step of the arithmetic shown.

Both run the exact same rating engine, so a number you see on one page is the number you'd
get on the other.

## Combined

### Generate (left panel)
- Choose a format — **singles**, **doubles**, or **both** (each generated match is
  independently 1v1 or 2v2).
- Choose a **match length** — 2 sets, 1 set, stopped early (a 4–8 game hitaround), or a rec mix
  of all three. With **weighting on**, the panel reports the average evidence per logged match.
- Set how many matches to generate (1–1000) and generate them. Matches are synthesised between
  the roster players and biased to real-world odds (a 5.0 beats a 4.5 ≈ 98%), with realistic
  margins and set counts.
- The roster lists every player with their starting USTA rating and matches played. **Roster
  size** (2–40) is editable until the first match is generated, then it locks along with the
  ratings. Note that small rosters skew the result: opponents are drawn from within ~1.5 USTA,
  so in a 5-player pool the top and bottom players end up facing the same opponent every time.

### Non-zero replay
Every generated match is replayed in order, each using the ratings *as they stood at that
moment*. Unlike a classic zero-sum Elo, **each player moves by their own `K_eff`**:

```
K_eff = K_SCALE × K / (1 + n / H)

n = matches this player has already played
H = 10 (decay half-life in matches)
```

- Newcomers (small `n`, high K) move fast; veterans (large `n`, low K) barely budge.
- **Short sessions count, in proportion.** Rec players often just hit for a while and stop at
  4-2 — a real result with less evidence behind it, and we want it logged. A **completed set is
  a full match** (a one-setter weighs the same as a 2-setter), while an unfinished session is
  worth `games / 10`: 4-2 → 60%, 3-1 → 40%, 1-0 → 10%. That fraction scales both how far the
  rating moves *and* how much experience the player banks, so someone who only plays short
  sessions doesn't freeze at a rating built from very little tennis.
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

## Single match

One match between two sides, with no history behind it — for answering "what would THIS result
do to THESE two players, and why".

### Inputs (left panel)
- **Singles or doubles**, then each side's players: NTRP rating and matches already played
  (which is what sets their `K_eff`).
- The **score**, set by set — add or drop sets (up to 5), or hit **roll realistic score** to
  fill in a plausible result for the two ratings. The roll uses the generator's steep
  real-world odds, *not* the algorithm's own expectation `E`, so a heavy favourite usually
  wins comfortably.

### The working (right panel)
Every term in `new = old + K_eff × (S − E)`, laid out in the order the algorithm computes it:

- `R_a` / `R_b` — each side's rating (a team's is its players' average) and the Elo gap.
- `E` — expected score from the rating gap.
- `S` — what actually happened, as the gradient blend, with its parts shown: the **games
  ratio** (UTR term), the **win term** (sets won), `S_np`, and the blend weight `w`.
- `S − E` — the signal: positive means side A did better than its rating predicted.
- **evidence** — how much of a match this was: 100% once a set is completed, otherwise
  games ÷ the games-per-set setting. It scales every Δ below and the experience both sides bank.
- **win term** — who won, counting **completed sets only**. A set still in progress when you
  stopped is games played, not a set won: if you win 6-3 and then stop at 2-4, you still won
  the match, and those four games only nudge the margin. If the completed sets are level the
  match is *undecided* (win term 0.5) no matter who was ahead in the unfinished set. Sets are
  complete at 6 games with a two-game margin — Korta has no tiebreaks, so 7-5 and 8-6 count
  but 7-6 is an abandoned set.

The **weighting** control under the score turns this on and off, so you can see what a 4-2
would do under either rule (with it off, a 4-2 moves you *more* than a full 6-4 6-4).

### Result
One row per player: matches played, `K_eff` (shown in NTRP units — the most that player could
move on a perfect 1.0 signal), rating before, Δ, and rating after. The Σ drift at the top right
is the sum of all four deltas — non-zero exactly when the two sides have different K.

### Same match, other scores
The same two sides replayed against a ladder of preset scores, from 6-0 6-0 down to 0-6 0-6,
showing the first player's Δ for each. The point where the sign flips is the break-even
margin — the result that player has to beat to gain rating at all.

---

> Scale note: ratings are on the NTRP scale internally (`Elo = USTA × 400`). Everything
> scale-dependent — the expected-score divisor (1600), the gradient span (400), and the K
> multiplier — is derived from the `ELO_PER_USTA` constant, so changing the scale preserves
> the calibration. When this moves into the Korta app the same numbers become "Korta score".
