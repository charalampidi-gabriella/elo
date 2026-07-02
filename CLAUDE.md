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

This is a **single-page algorithm workbench**, not a production app. All UI and logic live in `app/page.tsx` (`"use client"`); `app/layout.tsx` is just the root shell. There is no backend, no database, no API routes — state is `useState` only and resets on reload. (Earlier versions had extra routes — a zero-sum tabbed dashboard at `/` and a `/non-zero` page — which have been removed; the combined workbench is now the only page.)

The single page is the **non-zero singles + doubles workbench**:
- **Generate** a match log (singles / doubles / both), biased to real-world odds via `trueWinProb` (`GEN_DIV = 0.3 × ELO_PER_USTA`) — a 5.0 beats a 4.5 ≈ 98%.
- The log is **replayed** with the non-zero rule: each player moves by their OWN `K_eff`, so a match's deltas don't cancel (Σ ≠ 0) — newbies (high K) and veterans (low K) converge at their own pace.
- Teams are arrays of player ids (1 = singles, 2 = doubles); a team's rating is its members' mean and the team delta is split equally between partners.
- A convergence chart plots every player's rating timeline, and a per-player panel shows their match-by-match history. Algorithm/scale changes recompute the whole replay instantly.

### Rating math (the actual product)

All Elo math runs on an internal scale where `Elo = USTA × 200` (the `ELO_PER_USTA` constant; chess-Elo convention of 200 points per skill level, so a 2-level USTA gap ≈ 400 Elo ≈ 76% win prob with an 800 divisor). The expected-score divisor (`4 × ELO_PER_USTA`) and `GRADIENT_SPAN` are derived from `ELO_PER_USTA` so the calibration survives a scale change; K is multiplied by `K_SCALE = ELO_PER_USTA / 100` so per-match movement in USTA terms is unchanged. `toElo` / `toUsta` convert at the UI boundary.

Three score functions, all sharing the same `new = old + K × (S − E)` update:

- **UTR-style**: `S = games_won / total_games` (margin is everything; winning 6-3 6-3 vs a much weaker player can still cost rating).
- **No Punishment (NP)**: `S = 0.5 × win + 0.5 × games_ratio` (winner's S is always ≥ 0.5; zero-sum preserved because Sa + Sb = 1).
- **Gradient**: `S = (1−w)·S_NP + w·S_UTR` where `w = clamp(|Ra−Rb| / 200, 0, 1)`. Equal players → pure NP; ≥1.0 USTA level gap → pure UTR. The span (`GRADIENT_SPAN`, currently = `ELO_PER_USTA` = 200 → crossover at exactly one level) is the main tunable.

**Zero-sum is non-negotiable** — every algorithm here preserves `Sa + Sb = 1` so rating updates sum to zero across participants. Any new scoring rule must keep this property; do not introduce inflation.

K and H are fixed app-level constants shown in the header (`APP_BASE_K = 32`, `APP_H = 10`), not user sliders. The replay always uses **dynamic K**: `K_eff = K_SCALE × K / (1 + n/H)` where `n` is matches played by that player and `H` is the decay half-life — newcomers move fast, established players stabilise.

### Replay behaviour to know

- The match log is replayed in insertion order; each match uses the ratings *as they stood at that moment*. Scale/algorithm changes recompute the whole history instantly.
- **Doubles** computes E from each team's average rating; the per-team delta is then applied equally to both teammates. Singles is just the one-member team case.
- **Non-zero by design**: each player uses their own `K_eff`, so per-match deltas don't sum to zero and the total drifts as newbies and veterans converge at different speeds. (The per-*match* score functions still satisfy `Sa + Sb = 1` — the drift comes from unequal K, not from a non-zero-sum scoring rule.)

### Reference docs in repo

- `INSTRUCTIONS.md` — user-facing description of the algorithms.
- `NOTES.md` — algorithm rationale and open questions (K calibration, reliability thresholds, walkovers).
- `KORTA_INTEGRATION.md` — design notes for integrating this algorithm into the Korta product (failure modes, guardrails).

When changing scoring or K behaviour, update the matching section of `INSTRUCTIONS.md` so the in-app explanation stays accurate.
