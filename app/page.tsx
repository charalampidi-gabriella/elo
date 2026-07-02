"use client";

import { useMemo, useState } from "react";

// ─── COMBINED: non-zero rating workbench (singles + doubles) ─────────────────────
// One match log replayed with the non-zero rule: each player moves by their OWN
// K_eff, so a match's deltas don't cancel (Σ ≠ 0) — newbies and veterans converge at
// their own pace. Supports singles (1v1) and doubles (2v2, team delta split equally).

const MONO = "var(--font-mono), monospace";

// Internal Elo scale: Elo = USTA × ELO_PER_USTA. The win-prob divisor and gradient
// span are derived from it so a scale change preserves calibration (see KORTA_INTEGRATION.md).
const ELO_PER_USTA = 200;
const toElo = (u: number) => u * ELO_PER_USTA;
const toUsta = (e: number) => Math.round(e) / ELO_PER_USTA;

// Internal expectation used by BOTH rating algorithms (the standard Elo curve).
// 4×EPU divisor ⇒ a 2-level USTA gap ≈ 76% win prob.
function expectedScore(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / (4 * ELO_PER_USTA)));
}

// Steeper "real-world" win probability used ONLY to generate match outcomes.
// 0.3×EPU → a half-level gap (½·EPU Elo) ≈ 98% win, a full level ≈ ~100%.
const GEN_DIV = 0.3 * ELO_PER_USTA;
function trueWinProb(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / GEN_DIV));
}

const GRADIENT_SPAN = ELO_PER_USTA; // 1.0-level gap → pure UTR: a full level up must win decisively or lose points
function gradientWeight(ra: number, rb: number) {
  return Math.min(Math.max(Math.abs(ra - rb) / GRADIENT_SPAN, 0), 1);
}
function sGradient(sets: SetScore[], ra: number, rb: number) {
  const g = totalGames(sets);
  const total = g.a + g.b;
  if (total === 0) return 0.5;
  const utrS = g.a / total;                          // margin (UTR-style) — always games
  const s = setsWon(sets);
  const win = s.a > s.b ? 1 : s.a < s.b ? 0 : 0.5;   // NP "win" — the MATCH result (sets won)
  const np = 0.5 * win + 0.5 * utrS;
  const w = gradientWeight(ra, rb);                  // win term fades to 0 as the gap → 1 level
  return (1 - w) * np + w * utrS;
}

const APP_BASE_K = 32;
const APP_H = 10; // K half-life in matches — step halves by 10 matches; also the trustworthy/veteran threshold
// K is in Elo units; scale it with the Elo scale so per-match USTA movement is unchanged.
const K_SCALE = ELO_PER_USTA / 100; // 100 = the scale the K slider (10–40) was calibrated on
const effK = (baseK: number, n: number, H: number) => K_SCALE * baseK / (1 + n / H);

// Every player is "sure" (proof-based signup) but gets a CALIBRATION head-start: a
// newcomer moves faster than the plain K-decay would allow, and the boost fades with
// experience — gone by ~2H matches, once real match evidence has accumulated.
// This is the old confidence boost flipped in sign: −H/2 effective experience at the
// very start (≈2× K), easing to 0 by 2H matches.
function effExp(p: { exp?: number } | undefined, n: number, H: number) {
  const matches = (p?.exp ?? 0) + n;
  const fade = Math.max(0, 1 - matches / (2 * H));
  const calib = (H / 2) * fade; // bigger movement in the beginning
  return matches - calib;
}

type SetScore = { a: number; b: number };
type Player = { id: string; name: string; usta: number; exp?: number };
// Teams are arrays: 1 id each = singles, 2 ids each = doubles. The replay treats both
// uniformly — a team's rating is its members' average, and the team delta is split equally.
type Match = { id: string; teamA: string[]; teamB: string[]; sets: SetScore[] };
type Format = "singles" | "doubles" | "both";

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
}
// Sets won by each side — drives the NP "win" term so winning the MATCH is what counts.
function setsWon(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({
    a: acc.a + (s.a > s.b ? 1 : 0),
    b: acc.b + (s.b > s.a ? 1 : 0),
  }), { a: 0, b: 0 });
}
const scoreLabel = (sets: SetScore[]) => sets.map(s => `${s.a}-${s.b}`).join(", ");
function ustaLabel(usta: number) {
  // NTRP number is the centre of its sub-band (X.X-mid = X.X exactly).
  const base = Math.round(usta * 2) / 2;
  const delta = usta - base;
  if (delta < -1 / 12) return `${base.toFixed(1)}-low`;
  if (delta > 1 / 12) return `${base.toFixed(1)}-high`;
  return `${base.toFixed(1)}`;
}

// ─── Non-zero replay over the match log ─────────────────────────────────────────
// Each player moves by their OWN K_eff, so a match's deltas don't cancel (Σ≠0):
// newbies and veterans converge at their own pace. Within a team the delta is split
// equally between partners, so singles is just the team-size-1 case.
type ReplayOut = { elo: Record<string, number>; n: Record<string, number>; timeline: Record<string, number[]> };

function replay(players: Player[], matches: Match[], baseK: number, H: number): ReplayOut {
  const elo: Record<string, number> = {};
  const n: Record<string, number> = {};
  const timeline: Record<string, number[]> = {};
  const pmap = new Map(players.map(p => [p.id, p]));
  players.forEach(p => { elo[p.id] = toElo(p.usta); n[p.id] = 0; timeline[p.id] = [elo[p.id]]; });

  const kOf = (id: string) => effK(baseK, effExp(pmap.get(id), n[id] ?? 0, H), H);

  matches.forEach(m => {
    const ra = avg(m.teamA.map(id => elo[id] ?? 0));
    const rb = avg(m.teamB.map(id => elo[id] ?? 0));
    const sa = sGradient(m.sets, ra, rb);
    const ea = expectedScore(ra, rb);
    const signal = sa - ea; // >0 ⇒ team A over-performed
    m.teamA.forEach(id => { elo[id] += kOf(id) * signal / m.teamA.length; });
    m.teamB.forEach(id => { elo[id] -= kOf(id) * signal / m.teamB.length; });
    [...m.teamA, ...m.teamB].forEach(id => { n[id]++; });
    players.forEach(p => timeline[p.id].push(elo[p.id]));
  });

  return { elo, n, timeline };
}

// ─── Biased match generation ────────────────────────────────────────────────────
function biasedSet(aWonSet: boolean, dominance: number): SetScore {
  const mean = (1 - dominance) * 4.5;
  let lg = Math.round(mean + (Math.random() - 0.5) * 3);
  lg = Math.min(5, Math.max(0, lg));
  let wg = lg === 5 ? 7 : 6;
  if (Math.random() < 0.07) { wg = 7; lg = 6; }
  return aWonSet ? { a: wg, b: lg } : { a: lg, b: wg };
}
function biasedMatchSets(ra: number, rb: number): SetScore[] {
  const pA = trueWinProb(ra, rb);
  const aWins = Math.random() < pA;
  const favoriteWon = (pA >= 0.5) === aWins;
  const gap = Math.abs(pA - 0.5) * 2;
  const dominance = favoriteWon
    ? Math.min(1, gap * (0.7 + Math.random() * 0.5))
    : Math.random() * 0.25;
  const threeSet = Math.random() < 0.05 + 0.45 * (1 - dominance);
  if (threeSet) {
    const dropFirst = Math.random() < 0.5;
    return dropFirst
      ? [biasedSet(!aWins, dominance), biasedSet(aWins, dominance), biasedSet(aWins, dominance)]
      : [biasedSet(aWins, dominance), biasedSet(!aWins, dominance), biasedSet(aWins, dominance)];
  }
  return [biasedSet(aWins, dominance), biasedSet(aWins, dominance)];
}

// ─── UI ─────────────────────────────────────────────────────────────────────────
const PLAYER_COLORS = [
  "#CCFF00", "#00d4ff", "#ff6ec7", "#ffaa00", "#9d7bff", "#7bff9d", "#ff7b7b",
  "#7bffff", "#ffd47b", "#c77bff", "#ff8800", "#66e0a3", "#e066a3", "#a3a3ff",
  "#ffd166", "#06d6a0", "#ef476f", "#118ab2", "#f78c6b", "#c0c0c0",
];

function SectionCard({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
      <div className="flex items-center justify-between mb-3">
        <p className="text-[9px] tracking-[0.18em] uppercase" style={{ color: "#444", fontFamily: MONO }}>{title}</p>
        {right}
      </div>
      {children}
    </div>
  );
}

function ConvergenceChart({ players, timeline, accent }: {
  players: Player[]; timeline: Record<string, number[]>; accent: string;
}) {
  const W = 600, Hpx = 240, padL = 36, padR = 8, padT = 8, padB = 18;
  const matchCount = Math.max(0, ...players.map(p => (timeline[p.id]?.length ?? 1) - 1));
  if (matchCount === 0) return <p className="text-[11px] text-center py-8" style={{ color: "#333", fontFamily: MONO }}>generate matches to see convergence</p>;

  let minE = Infinity, maxE = -Infinity;
  players.forEach(p => (timeline[p.id] ?? []).forEach(v => { if (v < minE) minE = v; if (v > maxE) maxE = v; }));
  const span = Math.max(maxE - minE, 20);
  minE -= span * 0.08; maxE += span * 0.08;
  const xAt = (i: number) => padL + (i / Math.max(matchCount, 1)) * (W - padL - padR);
  const yAt = (e: number) => padT + (1 - (e - minE) / (maxE - minE)) * (Hpx - padT - padB);
  const grid: number[] = [];
  for (let u = Math.floor(minE / ELO_PER_USTA); u <= Math.ceil(maxE / ELO_PER_USTA); u++) grid.push(u);

  return (
    <svg viewBox={`0 0 ${W} ${Hpx}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {grid.map(u => {
        const y = yAt(u * ELO_PER_USTA);
        if (y < padT || y > Hpx - padB) return null;
        return (
          <g key={u}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#1a1a1a" strokeWidth={1} />
            <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={9} fill="#444" fontFamily={MONO}>{u.toFixed(1)}</text>
          </g>
        );
      })}
      <text x={padL} y={Hpx - 4} fontSize={9} fill="#333" fontFamily={MONO}>match 0</text>
      <text x={W - padR} y={Hpx - 4} textAnchor="end" fontSize={9} fill="#333" fontFamily={MONO}>{matchCount}</text>
      {players.map((p, idx) => {
        const series = timeline[p.id] ?? [];
        if (series.length < 2) return null;
        const color = PLAYER_COLORS[idx % PLAYER_COLORS.length];
        const d = series.map((v, k) => `${k === 0 ? "M" : "L"} ${xAt(k).toFixed(1)} ${yAt(v).toFixed(1)}`).join(" ");
        return <path key={p.id} d={d} fill="none" stroke={color} strokeWidth={1.4} opacity={0.9} />;
      })}
      <text x={W - padR} y={padT + 10} textAnchor="end" fontSize={10} fill={accent} fontFamily={MONO} opacity={0.5}>
        {matchCount} matches
      </text>
    </svg>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────
const INIT: Player[] = Array.from({ length: 20 }, (_, i) => {
  const veteran = i % 2 === 1;
  return {
    id: `m${i + 1}`,
    name: `Player ${i + 1}`,
    usta: 2.5 + (i % 6) * 0.5,
    exp: veteran ? 20 + (i % 4) * 8 : 0,
  };
});

export default function CombinedPage() {
  const baseK = APP_BASE_K, H = APP_H;
  const [players, setPlayers] = useState<Player[]>(INIT);
  const [matches, setMatches] = useState<Match[]>([]);
  const [genCount, setGenCount] = useState(60);
  const [format, setFormat] = useState<Format>("singles");
  const [trackedId, setTrackedId] = useState<string>(INIT[0].id);

  const locked = matches.length > 0;
  const minPlayers = format === "singles" ? 2 : 4;

  const nz = useMemo(() => replay(players, matches, baseK, H), [players, matches, baseK, H]);

  const startTotal = useMemo(() => players.reduce((s, p) => s + toElo(p.usta), 0), [players]);
  const nzDrift = (Object.values(nz.elo).reduce((a, b) => a + b, 0) - startTotal) / ELO_PER_USTA;

  function generateRandom() {
    if (players.length < minPlayers) return;
    // Seed from current ratings (already reflect any logged matches).
    const est: Record<string, number> = {};
    players.forEach(p => { est[p.id] = nz.elo[p.id] ?? toElo(p.usta); });
    const newM: Match[] = [];
    const DOUBLES_RANGE = 100; // 1.0 USTA — a realistic foursome plays within one level
    const SINGLES_RANGE = 150; // 1.5 USTA — opponents are within 1.5 levels of each other

    // Singles: a random player vs an opponent within ~1.5 USTA — a 2.5 won't face a 4.5.
    const makeSingles = (): { teamA: string[]; teamB: string[] } => {
      const a = players[Math.floor(Math.random() * players.length)];
      let pool = players.filter(p => p.id !== a.id && Math.abs(est[p.id] - est[a.id]) <= SINGLES_RANGE);
      if (!pool.length) {
        // nobody in range → take the single nearest opponent in rating
        pool = players.filter(p => p.id !== a.id)
          .sort((x, y) => Math.abs(est[x.id] - est[a.id]) - Math.abs(est[y.id] - est[a.id]))
          .slice(0, 1);
      }
      const b = pool[Math.floor(Math.random() * pool.length)];
      return { teamA: [a.id], teamB: [b.id] };
    };
    // Doubles: the 4 players must span ≤1.0 USTA TOTAL (not just be near one anchor) — so
    // a 4.5 never partners or faces a 2.5. Sort by rating and draw a random window of 4
    // consecutive players whose top-to-bottom spread is ≤ range, then balance the teams.
    const makeDoubles = (): { teamA: string[]; teamB: string[] } => {
      const sorted = [...players].sort((a, b) => est[a.id] - est[b.id]);
      const starts: number[] = [];
      for (let s = 0; s + 4 <= sorted.length; s++) {
        if (est[sorted[s + 3].id] - est[sorted[s].id] <= DOUBLES_RANGE) starts.push(s);
      }
      let s: number;
      if (starts.length) {
        s = starts[Math.floor(Math.random() * starts.length)];
      } else {
        // No 4 players sit within range → use the tightest window available.
        s = 0; let bestSpan = Infinity;
        for (let t = 0; t + 4 <= sorted.length; t++) {
          const span = est[sorted[t + 3].id] - est[sorted[t].id];
          if (span < bestSpan) { bestSpan = span; s = t; }
        }
      }
      const four = sorted.slice(s, s + 4).map(p => p.id); // already rating-sorted
      // Pair weakest with strongest vs the middle two so the two team averages stay close.
      return { teamA: [four[0], four[3]], teamB: [four[1], four[2]] };
    };

    for (let i = 0; i < genCount; i++) {
      // In "both" mode each match is independently singles or doubles (50/50); a single
      // player thus accrues both kinds into one rating. Force singles if too few players.
      const kind = format === "both" ? (Math.random() < 0.5 ? "doubles" : "singles") : format;
      const { teamA, teamB } = kind === "doubles" && players.length >= 4 ? makeDoubles() : makeSingles();
      const ra = avg(teamA.map(id => est[id]));
      const rb = avg(teamB.map(id => est[id]));
      const sets = biasedMatchSets(ra, rb);
      newM.push({ id: crypto.randomUUID(), teamA, teamB, sets });
      const t = totalGames(sets);
      const sa = t.a > t.b ? 1 : t.a < t.b ? 0 : 0.5;
      const ea = expectedScore(ra, rb);
      const d = 16 * (sa - ea);
      teamA.forEach(id => { est[id] += d / teamA.length; });
      teamB.forEach(id => { est[id] -= d / teamB.length; });
    }
    setMatches(prev => [...prev, ...newM]);
  }

  const updatePlayer = (id: string, patch: Partial<Player>) =>
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p));

  // Standings sorted by non-zero rating.
  const rows = [...players]
    .map(p => ({ p, nzr: toUsta(nz.elo[p.id] ?? toElo(p.usta)) }))
    .sort((a, b) => b.nzr - a.nzr);

  // Per-match rating history for the tracked player, derived from the timeline so the
  // before/after/delta exactly match what the algorithm produced.
  const tracked = useMemo(() => {
    const id = trackedId;
    const tl = nz.timeline[id] ?? [];
    const nameOf = (pid: string) => players.find(p => p.id === pid)?.name ?? pid;
    const startElo = tl[0] ?? toElo(players.find(p => p.id === id)?.usta ?? 0);
    const series: number[] = [startElo]; // elo after each of THEIR matches (for the chart)
    // Rating a given player carried INTO match j (the value the algorithm actually used).
    const ratingAt = (pid: string, j: number) =>
      toUsta(nz.timeline[pid]?.[j] ?? toElo(players.find(p => p.id === pid)?.usta ?? 0));
    const hist = matches.flatMap((m, j) => {
      const inA = m.teamA.includes(id), inB = m.teamB.includes(id);
      if (!inA && !inB) return [];
      const beforeElo = tl[j] ?? startElo;
      const afterElo = tl[j + 1] ?? beforeElo;
      series.push(afterElo);
      const mine = inA ? m.teamA : m.teamB;
      const opp = inA ? m.teamB : m.teamA;
      const withRating = (ids: string[]) => ids.map(pid => ({ name: nameOf(pid), rating: ratingAt(pid, j) }));
      // Score and result oriented to the TRACKED player (their games first). Win follows
      // sets won — the match result — matching the NP "win" term in the algorithm.
      const sw = setsWon(m.sets);
      const score = m.sets.map(s => `${inA ? s.a : s.b}-${inA ? s.b : s.a}`).join(", ");
      const won = inA ? sw.a > sw.b : sw.b > sw.a;
      return [{
        no: j + 1,
        doubles: m.teamA.length > 1,
        partner: withRating(mine.filter(x => x !== id)),
        opp: withRating(opp),
        score,
        won,
        before: toUsta(beforeElo),
        after: toUsta(afterElo),
        delta: (afterElo - beforeElo) / ELO_PER_USTA,
      }];
    });
    const netElo = (series[series.length - 1] ?? startElo) - startElo;
    const biggest = hist.reduce((mx, r) => Math.abs(r.delta) > Math.abs(mx) ? r.delta : mx, 0);
    return { hist, series, count: hist.length, net: netElo / ELO_PER_USTA, biggest, startUsta: toUsta(startElo) };
  }, [matches, nz, trackedId, players]);
  const trackName = players.find(p => p.id === trackedId)?.name ?? trackedId;

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>
      <header className="flex flex-wrap items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#00d4ff", fontFamily: MONO }}>COMBINED</h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <span className="text-[10px] tracking-[0.15em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          non-zero · singles + doubles
        </span>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>K {baseK}</span>
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>H {H}</span>
        </div>
      </header>

      <div className="px-6 py-3 text-[11px] leading-relaxed" style={{ color: "#777", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
        Non-zero replay of a generated match log (singles or doubles). Generation is biased to
        real-world odds (<span style={{ color: "#e0e0e0" }}>a 5.0 beats a 4.5 ≈ 98%</span>). Each player
        moves by their own K, so the Σ drifts as newbies and veterans converge at different speeds.
      </div>

      <div className="p-5 flex flex-col lg:flex-row gap-5">
        {/* Left: roster + generate */}
        <div className="space-y-4" style={{ flex: "0 0 320px" }}>
          <SectionCard title="Generate" right={
            <div className="flex gap-1">
              {(["singles", "doubles", "both"] as Format[]).map(f => {
                const active = format === f;
                return (
                  <button key={f} onClick={() => setFormat(f)}
                    className="rounded px-2 py-0.5 text-[9px] tracking-[0.1em] uppercase"
                    style={{
                      fontFamily: MONO,
                      background: active ? "#06283a" : "#0d0d0d",
                      color: active ? "#00d4ff" : "#444",
                      border: `1px solid ${active ? "#0e4d6b" : "#1e1e1e"}`,
                    }}>
                    {f}
                  </button>
                );
              })}
            </div>
          }>
            <div className="flex items-center gap-2">
              <button onClick={generateRandom} className="flex-1 py-2 rounded text-[11px] font-semibold"
                style={{ fontFamily: MONO, background: "#00d4ff", color: "#000" }}>
                Generate biased {format === "both" ? "singles + doubles" : format}
              </button>
              <input type="number" value={genCount} min={1} max={1000}
                onChange={e => setGenCount(Math.max(1, Number(e.target.value)))}
                className="rounded px-2 py-1 text-xs text-center outline-none"
                style={{ width: 56, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#00d4ff", fontFamily: MONO }} />
            </div>
            {matches.length > 0 && (
              <button onClick={() => setMatches([])} className="w-full mt-2 py-1 rounded text-[9px]"
                style={{ fontFamily: MONO, background: "#1a1a1a", color: "#555", border: "1px solid #1e1e1e" }}>
                clear all {matches.length} matches
              </button>
            )}
            <div className="rounded p-2 text-center mt-3" style={{ background: "#0a0a0a", border: "1px solid #2a1f10" }}>
              <div className="text-[8px]" style={{ color: "#444", fontFamily: MONO }}>Σ drift (non-zero)</div>
              <div className="text-sm tabular-nums" style={{ color: Math.abs(nzDrift) < 0.01 ? "#555" : "#ff8800", fontFamily: MONO }}>
                {nzDrift >= 0 ? "+" : ""}{nzDrift.toFixed(2)}
              </div>
            </div>
            <p className="text-[8px] mt-2" style={{ color: "#333", fontFamily: MONO }}>
              non-zero drifts away from 0 as newbies and veterans move at different K.
            </p>
          </SectionCard>

          <SectionCard title={`Players (${players.length})`} right={locked && (
            <span className="text-[9px] px-2 py-0.5 rounded" style={{ color: "#555", background: "#1a1a1a", border: "1px solid #222", fontFamily: MONO }}>locked</span>
          )}>
            <div className="space-y-2 max-h-[28rem] overflow-y-auto">
              {players.map(p => (
                <div key={p.id} className="space-y-1" style={{ fontFamily: MONO }}>
                  <div className="flex items-center gap-2 text-[11px]">
                    <input type="text" value={p.name} onChange={e => updatePlayer(p.id, { name: e.target.value })}
                      className="flex-1 rounded px-2 py-1 text-xs outline-none"
                      style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }} />
                    <input type="number" value={p.usta} min={1} max={7} step={0.5} disabled={locked}
                      onChange={e => updatePlayer(p.id, { usta: Number(e.target.value) })}
                      className="rounded px-1 py-1 text-xs text-center outline-none"
                      style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px]" style={{ color: "#444" }}>matches played</span>
                    <input type="number" value={p.exp ?? 0} min={0} max={200} step={1} disabled={locked}
                      onChange={e => updatePlayer(p.id, { exp: Math.max(0, Number(e.target.value)) })}
                      className="rounded px-1 py-1 text-[10px] text-center outline-none"
                      style={{ width: 40, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800", fontFamily: MONO }} />
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        {/* Right: graph + standings */}
        <div className="flex-1 space-y-4">
          <SectionCard title="Rating over matches (non-zero, own K)">
            <ConvergenceChart players={players} timeline={nz.timeline} accent="#ff8800" />
          </SectionCard>

          <SectionCard title="Standings">
            <div className="grid gap-2 text-[9px] pb-2"
              style={{ gridTemplateColumns: "1.5rem 1fr 3rem 5rem", color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
              <span>#</span><span>player</span><span className="text-right">start</span>
              <span className="text-right" style={{ color: "#aa7a3a" }}>rating</span>
            </div>
            {rows.map((r, i) => (
              <div key={r.p.id} className="grid gap-2 items-center py-1 text-[11px]"
                style={{ gridTemplateColumns: "1.5rem 1fr 3rem 5rem", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
                <span style={{ color: i === 0 ? "#00d4ff" : "#444" }}>{i + 1}</span>
                <span className="truncate" style={{ color: "#e0e0e0" }}>{r.p.name}
                  <span className="text-[8px] ml-1" style={{ color: "#555" }}>{(r.p.exp ?? 0) >= H ? "vet" : "new"}</span>
                </span>
                <span className="text-right tabular-nums" style={{ color: "#444" }}>{r.p.usta.toFixed(1)}</span>
                <span className="text-right tabular-nums" style={{ color: "#ff8800" }}>{r.nzr.toFixed(2)} <span className="text-[8px]" style={{ color: "#555" }}>{ustaLabel(r.nzr)}</span></span>
              </div>
            ))}
          </SectionCard>

          {matches.length > 0 && (
            <SectionCard title="Match Log (last 20)">
              <div className="space-y-0.5">
                {matches.slice(-20).reverse().map((m, i) => {
                  const nameOf = (id: string) => players.find(p => p.id === id)?.name ?? id;
                  const labelA = m.teamA.map(nameOf).join(" / ");
                  const labelB = m.teamB.map(nameOf).join(" / ");
                  const isDoubles = m.teamA.length > 1;
                  const sw = setsWon(m.sets);
                  const aWon = sw.a > sw.b;
                  return (
                    <div key={m.id} className="flex items-center gap-2 py-0.5 text-[10px]" style={{ fontFamily: MONO, borderBottom: "1px solid #121212" }}>
                      <span className="tabular-nums text-[8px] w-6 text-right shrink-0" style={{ color: "#2e2e2e" }}>{matches.length - i}</span>
                      <span className="text-[7px] px-1 py-0.5 rounded shrink-0" style={{ color: isDoubles ? "#00d4ff" : "#888", background: isDoubles ? "#06283a" : "#1a1a1a", border: `1px solid ${isDoubles ? "#0e4d6b" : "#222"}` }}>{isDoubles ? "2v2" : "1v1"}</span>
                      <span style={{ color: aWon ? "#c0c0c0" : "#444" }}>{labelA}</span>
                      <span style={{ color: "#252525" }}>vs</span>
                      <span style={{ color: !aWon ? "#c0c0c0" : "#444" }}>{labelB}</span>
                      <span className="ml-auto shrink-0" style={{ color: "#444" }}>{scoreLabel(m.sets)}</span>
                    </div>
                  );
                })}
              </div>
            </SectionCard>
          )}

          {matches.length > 0 && (
            <SectionCard title="Player tracker — rating fluctuation" right={
              <select value={trackedId} onChange={e => setTrackedId(e.target.value)}
                className="rounded px-2 py-0.5 text-[10px] outline-none"
                style={{ fontFamily: MONO, background: "#06283a", color: "#00d4ff", border: "1px solid #0e4d6b" }}>
                {players.map(p => <option key={p.id} value={p.id} style={{ background: "#0d0d0d" }}>{p.name}</option>)}
              </select>
            }>
              {tracked.count === 0 ? (
                <p className="text-[11px] text-center py-8" style={{ color: "#333", fontFamily: MONO }}>
                  {trackName} hasn’t played any of the generated matches yet
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-4 gap-2 mb-3 text-center">
                    {[
                      { label: "matches", value: String(tracked.count), color: "#888" },
                      { label: "start", value: tracked.startUsta.toFixed(2), color: "#666" },
                      { label: "net Δ", value: `${tracked.net >= 0 ? "+" : ""}${tracked.net.toFixed(2)}`, color: tracked.net >= 0 ? "#66e0a3" : "#ff7b7b" },
                      { label: "biggest swing", value: `${tracked.biggest >= 0 ? "+" : ""}${tracked.biggest.toFixed(2)}`, color: tracked.biggest >= 0 ? "#66e0a3" : "#ff7b7b" },
                    ].map(s => (
                      <div key={s.label} className="rounded p-1.5" style={{ background: "#0a0a0a", border: "1px solid #1a1a1a" }}>
                        <div className="text-[8px]" style={{ color: "#444", fontFamily: MONO }}>{s.label}</div>
                        <div className="text-sm tabular-nums" style={{ color: s.color, fontFamily: MONO }}>{s.value}</div>
                      </div>
                    ))}
                  </div>

                  <ConvergenceChart
                    players={[{ id: trackedId, name: trackName, usta: tracked.startUsta }]}
                    timeline={{ [trackedId]: tracked.series }}
                    accent="#00d4ff" />

                  <div className="grid gap-2 text-[8px] pt-3 pb-1"
                    style={{ gridTemplateColumns: "2rem 2.2rem 1fr 1.4rem 4rem 4rem 3.5rem", color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
                    <span>#</span><span>type</span><span>vs (rating) · partner</span>
                    <span className="text-center">w/l</span><span className="text-right">score</span><span className="text-right">→ rating</span><span className="text-right">Δ</span>
                  </div>
                  <div className="max-h-64 overflow-y-auto">
                    {[...tracked.hist].reverse().map(r => (
                      <div key={r.no} className="grid gap-2 items-center py-1 text-[10px]"
                        style={{ gridTemplateColumns: "2rem 2.2rem 1fr 1.4rem 4rem 4rem 3.5rem", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
                        <span className="tabular-nums" style={{ color: "#2e2e2e" }}>{r.no}</span>
                        <span className="text-[7px] px-1 py-0.5 rounded text-center" style={{ color: r.doubles ? "#00d4ff" : "#888", background: r.doubles ? "#06283a" : "#1a1a1a", border: `1px solid ${r.doubles ? "#0e4d6b" : "#222"}` }}>{r.doubles ? "2v2" : "1v1"}</span>
                        <span className="leading-tight" style={{ color: "#bbb" }}>
                          {r.opp.map((o, k) => (
                            <span key={k}>
                              {k > 0 && <span style={{ color: "#333" }}> / </span>}
                              {o.name} <span className="tabular-nums" style={{ color: "#d09a4a" }}>{o.rating.toFixed(2)}</span>
                            </span>
                          ))}
                          {r.partner.length > 0 && (
                            <span style={{ color: "#555" }}> · w/ {r.partner.map((p, k) => (
                              <span key={k}>{k > 0 && ", "}{p.name} <span className="tabular-nums" style={{ color: "#6a6a55" }}>{p.rating.toFixed(2)}</span></span>
                            ))}</span>
                          )}
                        </span>
                        <span className="text-center text-[9px] font-bold" style={{ color: r.won ? "#66e0a3" : "#ff7b7b" }}>{r.won ? "W" : "L"}</span>
                        <span className="text-right tabular-nums" style={{ color: r.won ? "#9a9a9a" : "#7a5a5a" }}>{r.score}</span>
                        <span className="text-right tabular-nums" style={{ color: "#ff8800" }}>{r.after.toFixed(2)}</span>
                        <span className="text-right tabular-nums" style={{ color: Math.abs(r.delta) < 0.005 ? "#444" : r.delta > 0 ? "#66e0a3" : "#ff7b7b" }}>
                          {r.delta >= 0 ? "+" : ""}{r.delta.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </SectionCard>
          )}
        </div>
      </div>
    </main>
  );
}
