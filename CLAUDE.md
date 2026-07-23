# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

- `npm run dev` — Next.js dev server (http://localhost:3000)
- `npm run build` — production build
- `npm run lint` — ESLint (flat config in `eslint.config.mjs`, extends `next/core-web-vitals` + `next/typescript`)
- No test runner is configured.

Stack: Next.js 16.2 (App Router) + React 19 + Tailwind v4 (PostCSS) + TypeScript 5. **Read AGENTS.md** — this Next.js version has breaking changes vs older training data; consult `node_modules/next/dist/docs/` before writing Next-specific code.

## Architecture

This is an **algorithm workbench**, not a production app. There is no backend, no database, no API routes — state is `useState` only and resets on reload. `app/layout.tsx` is just the root shell. (Earlier versions had a zero-sum tabbed dashboard at `/` and a `/non-zero` page; both were removed.)

**The rating math lives in `app/lib/rating.ts` and only there.** Both pages import it, so a change to the algorithm hits every view at once — never reimplement the math inside a page. `app/lib/ui.tsx` holds the shared chrome (`MONO`, `SectionCard`, `PageNav`, `PLAYER_COLORS`).

Two pages, both `"use client"`:

**`/` — `app/page.tsx`, the non-zero singles + doubles workbench** (population behaviour over many matches):
- **Generate** a match log (singles / doubles / both), biased to real-world odds via `trueWinProb` (`GEN_DIV = 0.3 × ELO_PER_USTA`) — a 5.0 beats a 4.5 ≈ 98%.
- The log is **replayed** with the non-zero rule: each player moves by their OWN `K_eff`, so a match's deltas don't cancel (Σ ≠ 0) — newbies (high K) and veterans (low K) converge at their own pace.
- Teams are arrays of player ids (1 = singles, 2 = doubles); a team's rating is its members' mean and the team delta is split equally between partners.
- A convergence chart plots every player's rating timeline, and a per-player panel shows their match-by-match history. Algorithm/scale changes recompute the whole replay instantly.
- Roster size is editable (2–40) until the first match is logged, after which the roster locks — the replay must never reference a player that no longer exists. Small rosters distort results: the generator pairs players within ~1.5 USTA, so in a 5-player pool the extreme players face the same opponent every time.

**`/match` — `app/match/page.tsx`, the single-match simulator** (one match, no history):
- Enter both sides (1v1 or 2v2) as NTRP + matches played, plus a set-by-set score, and it runs exactly that one match through `replay()`.
- Shows every intermediate term rather than just the answer: `R_a`/`R_b`, `E`, the `S` blend (games ratio, win term, `S_np`, `w`), `S − E`, each player's `K_eff` in NTRP units, Δ and after-rating, and the Σ drift.
- `sComponents()` in the lib exposes the blend's intermediate terms so the UI can display the working without re-deriving it.
- A sweep panel reruns the same two sides against ~10 preset scores so the break-even margin is visible.
- "roll realistic score" fills the score from `biasedMatchSets` (generator odds), not from the algorithm's `E`.

### Rating math (the actual product)

All Elo math runs on an internal scale where `Elo = USTA × 400` (the `ELO_PER_USTA` constant; 400 points per skill level, so a 2-level USTA gap ≈ 800 Elo ≈ 76% win prob with a 1600 divisor). The expected-score divisor (`4 × ELO_PER_USTA`) and `GRADIENT_SPAN` are derived from `ELO_PER_USTA` so the calibration survives a scale change; K is multiplied by `K_SCALE = ELO_PER_USTA / 100` so per-match movement in USTA terms is unchanged. `toElo` / `toUsta` convert at the UI boundary.

Three score functions, all sharing the same `new = old + K × (S − E)` update:

- **UTR-style**: `S = games_won / total_games` (margin is everything; winning 6-3 6-3 vs a much weaker player can still cost rating).
- **No Punishment (NP)**: `S = 0.5 × win + 0.5 × games_ratio` (winner's S is always ≥ 0.5; zero-sum preserved because Sa + Sb = 1). The `win` term comes from `winTerm()`, which counts **completed sets only** — see below.
- **Gradient**: `S = (1−w)·S_NP + w·S_UTR` where `w = clamp(|Ra−Rb| / 400, 0, 1)`. Equal players → pure NP; ≥1.0 USTA level gap → pure UTR. The span (`GRADIENT_SPAN`, currently = `ELO_PER_USTA` = 400 → crossover at exactly one level) is the main tunable.

**Zero-sum is non-negotiable** — every algorithm here preserves `Sa + Sb = 1` so rating updates sum to zero across participants. Any new scoring rule must keep this property; do not introduce inflation.

K and H are fixed app-level constants shown in the header (`APP_BASE_K = 32`, `APP_H = 10`), not user sliders. The replay always uses **dynamic K**: `K_eff = K_SCALE × K / (1 + n/H)` where `n` is that player's banked evidence and `H` is the decay half-life — newcomers move fast, established players stabilise.

### Evidence weighting (the rec-tennis rule)

Rec players often just hit for a while and stop at 4-2. That is a **legitimate result with less evidence behind it**, not a broken match — the opposite of a retirement or walkover, which are rejected outright (`NOTES.md`). So it counts, in proportion:

- `matchEvidence(sets)` = **1 if any set was completed** (6-0…6-4, 7-5, 7-6), else `games / GAMES_PER_SET` (default 10).
- **A completed set is a full match** — a one-setter weighs exactly the same as a 2-setter, because that's how rec tennis is actually played and nobody should be penalised for the shorter format. Only unfinished sessions are discounted: 4-2 → 60%, 3-1 → 40%, 1-0 → 10%, walkover → 0%.
- The weight scales `K_eff` **and** the `n` accumulated in `replay()`. Both must use the same unit — if `n` counted matches while K counted evidence, short-session players would bank experience without banking evidence and freeze early (30 hitarounds would crush K to 0.080 vs a full-match player's 0.204 at the same 180 games).
- ε is a property of the match, not the player, so both sides scale identically and `Sa + Sb = 1` is untouched.
- **Known trade-off**: since ε caps at 1 per logged match, logging an afternoon as two one-setters rather than one 2-set match is worth ≈ +0.14 NTRP (+0.10 sustained). Accepted price of the one-setter rule; close it at the product layer by merging same-pair-same-day logs, not in the math.

`replay()` takes `{ weightByEvidence, gamesPerSet }` (both default on / 10); both pages expose them via `EvidenceControls` so the old behaviour stays comparable.

### Partial sets and the win term

`isCompletedSet` is `hi >= 6 && hi - lo >= 2` — **no tiebreak clause, deliberately**. Korta doesn't play tiebreaks, so sets run on advantage: `7-6` is a set *abandoned* at 7-6, not a finished one, while `7-5` and every advantage score (`8-6`, `12-10`) still qualify via the margin.

**`winTerm()` decides the result from completed sets only; `setsWon()` is the raw count and must not be used for the result.** An unfinished set is games played, not a set won. Without the filter it breaks in both directions: winning `6-3` then stopping while behind `2-4` read as a *draw* (+0.011 instead of +0.171) and `0-4` read as a *loss*, while walking off `3-1` up in a decider counted as winning the match (+0.173 instead of +0.013). Evidence weighting can't catch these — ε = 1 whenever any set completed, so they carried full weight. Fully completed matches are bit-identical.

Both pages derive their displayed W/L badge from `winTerm` too, so the badge can never contradict the delta; a level match shows `–`.

### Replay behaviour to know

- The match log is replayed in insertion order; each match uses the ratings *as they stood at that moment*. Scale/algorithm changes recompute the whole history instantly.
- **Doubles** computes E from each team's average rating; the per-team delta is then applied equally to both teammates. Singles is just the one-member team case.
- **Non-zero by design**: each player uses their own `K_eff`, so per-match deltas don't sum to zero and the total drifts as newbies and veterans converge at different speeds. (The per-*match* score functions still satisfy `Sa + Sb = 1` — the drift comes from unequal K, not from a non-zero-sum scoring rule.)

### Reference docs in repo

- `INSTRUCTIONS.md` — user-facing description of the algorithms.
- `NOTES.md` — algorithm rationale and open questions (K calibration, reliability thresholds, walkovers).
- `KORTA_INTEGRATION.md` — design notes for integrating this algorithm into the Korta product (failure modes, guardrails).

When changing scoring or K behaviour, update the matching section of `INSTRUCTIONS.md` so the in-app explanation stays accurate.
