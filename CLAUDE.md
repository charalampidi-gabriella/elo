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

This is a **single-page algorithm workbench**, not a production app. Effectively all UI and logic lives in `app/page.tsx` (~1000 lines, `"use client"`). `app/layout.tsx` is just the root shell. There is no backend, no database, no API routes — state is `useState` only and resets on reload.

The page is a tabbed dashboard with five tabs that all share the same rating math:
1. **Single Match** — two-player calculator
2. **Doubles** — 2v2, team Elo update split per player
3. **Tournament** — free-form match log, replays in order
4. **Bracket** — 8-player single-elim simulator, seeded by USTA rating
5. **Simulator** — bulk/CSV import, fixed or experience-decayed K

### Rating math (the actual product)

All Elo math runs on an internal scale where `Elo = USTA × 100` (so a 2-level USTA gap ≈ 200 Elo ≈ 76% win prob with the standard 400 divisor). `toElo` / `toUsta` convert at the UI boundary.

Three score functions, all sharing the same `new = old + K × (S − E)` update:

- **UTR-style**: `S = games_won / total_games` (margin is everything; winning 6-3 6-3 vs a much weaker player can still cost rating).
- **No Punishment (NP)**: `S = 0.5 × win + 0.5 × games_ratio` (winner's S is always ≥ 0.5; zero-sum preserved because Sa + Sb = 1).
- **Gradient**: `S = (1−w)·S_NP + w·S_UTR` where `w = clamp(|Ra−Rb| / 130, 0, 1)`. Equal players → pure NP; ≥1.3 USTA level gap → pure UTR. The 130-point span (`GRADIENT_SPAN`) is the main tunable.

**Zero-sum is non-negotiable** — every algorithm here preserves `Sa + Sb = 1` so rating updates sum to zero across participants. Any new scoring rule must keep this property; do not introduce inflation.

K factor is a header-level slider (10–40, default 32). The Simulator tab additionally supports **dynamic K**: `K_eff = K / (1 + n/H)` where `n` is matches played by that player and `H` is a half-life slider — newcomers move fast, established players stabilise.

### Tab interactions to know

- **Tournament** and **Simulator** replay the match log in insertion order; each match uses the ratings *as they stood at that moment*. Algorithm toggles recompute the whole history instantly — useful for comparing UTR vs NP on identical data.
- **Bracket** processes matches strictly in round order (all QFs before SFs before F), so an upset propagates into later-round expected scores.
- **Doubles** computes E from each team's average rating; the per-team delta is then applied equally to both teammates.
- **Simulator CSV import**: `Player A,Player B,a1,b1,a2,b2[,a3,b3]`. Unknown players get auto-added at USTA 3.5; a header row is auto-skipped.

### Reference docs in repo

- `INSTRUCTIONS.md` — user-facing description of every tab and the algorithms.
- `NOTES.md` — algorithm rationale and open questions (K calibration, reliability thresholds, walkovers).
- `KORTA_INTEGRATION.md` — design notes for integrating this algorithm into the Korta product (failure modes, guardrails).

When changing scoring or K behaviour, update the matching section of `INSTRUCTIONS.md` so the in-app explanation stays accurate.
