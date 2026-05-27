"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

// ─── COMBINED: zero-sum vs non-zero on the SAME matches ─────────────────────────
// One match log, scored two ways:
//   • zero-sum  → shared match K = min(K_eff); deltas cancel (Σ = 0)
//   • non-zero  → each player moves by their OWN K_eff; deltas don't cancel (Σ ≠ 0)
// Both replays start from the same ratings, so the graphs diverge purely because of
// the K rule.

const MONO = "var(--font-mono), monospace";

const toElo = (u: number) => u * 100;
const toUsta = (e: number) => Math.round(e) / 100;

// Internal expectation used by BOTH rating algorithms (the standard Elo curve).
function expectedScore(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / 400));
}

// Steeper "real-world" win probability used ONLY to generate match outcomes.
// Divisor 30 → a half-level gap (50 Elo) ≈ 98% win, a full level ≈ ~100%.
const GEN_DIV = 30;
function trueWinProb(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / GEN_DIV));
}

const GRADIENT_SPAN = 100; // 1.0-level gap → pure UTR: a full level up must win decisively or lose points
function gradientWeight(ra: number, rb: number) {
  return Math.min(Math.max(Math.abs(ra - rb) / GRADIENT_SPAN, 0), 1);
}
function sGradient(gA: number, gB: number, ra: number, rb: number) {
  const total = gA + gB;
  if (total === 0) return 0.5;
  const utrS = gA / total;
  const win = gA > gB ? 1 : gA < gB ? 0 : 0.5;
  const np = 0.5 * win + 0.5 * utrS;
  const w = gradientWeight(ra, rb);
  return (1 - w) * np + w * utrS;
}

const APP_BASE_K = 32;
const APP_H = 10; // K half-life in matches — step halves by 10 matches; also the trustworthy/veteran threshold
const effK = (baseK: number, n: number, H: number) => baseK / (1 + n / H);

// Experience (matches played) → newbie vs veteran. Confidence (rating certainty) is
// a separate axis that only adds a modest head-start.
type Confidence = "sure" | "quiz";
// Confidence only gives "sure" players a head-start on the K-decay curve, and it
// FADES with experience — gone by ~2H matches, so once a player has real match
// evidence it no longer matters whether they were sure or took the quiz.
function effExp(p: { exp?: number; confidence?: Confidence } | undefined, n: number, H: number) {
  const matches = (p?.exp ?? 0) + n;
  const fade = Math.max(0, 1 - matches / (2 * H));
  const boost = ((p?.confidence ?? "quiz") === "sure" ? H / 2 : 0) * fade;
  return matches + boost;
}

type SetScore = { a: number; b: number };
type Player = { id: string; name: string; usta: number; exp?: number; confidence?: Confidence };
type Match = { id: string; a: string; b: string; sets: SetScore[] };

function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
}
const scoreLabel = (sets: SetScore[]) => sets.map(s => `${s.a}-${s.b}`).join(", ");
function ustaLabel(usta: number) {
  const base = Math.floor(usta * 2) / 2;
  const frac = (usta - base) / 0.5;
  if (frac < 1 / 3) return `${base.toFixed(1)}-low`;
  if (frac < 2 / 3) return `${base.toFixed(1)}`;
  return `${base.toFixed(1)}-high`;
}

// ─── Two replays over the SAME match log ────────────────────────────────────────
type Mode = "zero" | "nz";
type ReplayOut = { elo: Record<string, number>; n: Record<string, number>; timeline: Record<string, number[]> };

function replayMode(players: Player[], matches: Match[], baseK: number, H: number, mode: Mode): ReplayOut {
  const elo: Record<string, number> = {};
  const n: Record<string, number> = {};
  const timeline: Record<string, number[]> = {};
  const pmap = new Map(players.map(p => [p.id, p]));
  players.forEach(p => { elo[p.id] = toElo(p.usta); n[p.id] = 0; timeline[p.id] = [elo[p.id]]; });

  matches.forEach(m => {
    const ra = elo[m.a] ?? 0, rb = elo[m.b] ?? 0;
    const t = totalGames(m.sets);
    const sa = sGradient(t.a, t.b, ra, rb);
    const ea = expectedScore(ra, rb);
    const kA = effK(baseK, effExp(pmap.get(m.a), n[m.a] ?? 0, H), H);
    const kB = effK(baseK, effExp(pmap.get(m.b), n[m.b] ?? 0, H), H);
    let dA: number, dB: number;
    if (mode === "zero") {
      const k = Math.min(kA, kB);   // shared K → zero-sum
      dA = k * (sa - ea); dB = -k * (sa - ea);
    } else {
      dA = kA * (sa - ea); dB = -kB * (sa - ea); // own K → non-zero
    }
    elo[m.a] += dA; elo[m.b] += dB; n[m.a]++; n[m.b]++;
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
  for (let u = Math.floor(minE / 100); u <= Math.ceil(maxE / 100); u++) grid.push(u);

  return (
    <svg viewBox={`0 0 ${W} ${Hpx}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {grid.map(u => {
        const y = yAt(u * 100);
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

function ConfidenceToggle({ value, onChange, locked }: { value: Confidence; onChange: (v: Confidence) => void; locked?: boolean }) {
  const opts: { v: Confidence; label: string }[] = [{ v: "sure", label: "sure / proof" }, { v: "quiz", label: "took quiz" }];
  return (
    <div className="flex gap-1">
      {opts.map(o => {
        const active = value === o.v;
        return (
          <button key={o.v} onClick={() => !locked && onChange(o.v)} disabled={locked}
            className="flex-1 rounded px-1.5 py-0.5 text-[9px]"
            style={{
              fontFamily: MONO,
              background: active ? (o.v === "sure" ? "#1c2a14" : "#2a2410") : "#0d0d0d",
              color: active ? (o.v === "sure" ? "#CCFF00" : "#ffaa00") : "#444",
              border: `1px solid ${active ? (o.v === "sure" ? "#3a5a1a" : "#5a4a1a") : "#1e1e1e"}`,
              opacity: locked && !active ? 0.4 : 1,
            }}>
            {o.label}
          </button>
        );
      })}
    </div>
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
    confidence: (i % 3 === 0 ? "sure" : "quiz") as Confidence,
  };
});

export default function CombinedPage() {
  const baseK = APP_BASE_K, H = APP_H;
  const [players, setPlayers] = useState<Player[]>(INIT);
  const [matches, setMatches] = useState<Match[]>([]);
  const [genCount, setGenCount] = useState(60);

  const locked = matches.length > 0;

  const zero = useMemo(() => replayMode(players, matches, baseK, H, "zero"), [players, matches, baseK, H]);
  const nz = useMemo(() => replayMode(players, matches, baseK, H, "nz"), [players, matches, baseK, H]);

  const startTotal = useMemo(() => players.reduce((s, p) => s + toElo(p.usta), 0), [players]);
  const zeroDrift = (Object.values(zero.elo).reduce((a, b) => a + b, 0) - startTotal) / 100;
  const nzDrift = (Object.values(nz.elo).reduce((a, b) => a + b, 0) - startTotal) / 100;

  function generateRandom() {
    if (players.length < 2) return;
    // Seed from current zero-sum ratings (already reflect any logged matches).
    const est: Record<string, number> = {};
    players.forEach(p => { est[p.id] = zero.elo[p.id] ?? toElo(p.usta); });
    const newM: Match[] = [];
    for (let i = 0; i < genCount; i++) {
      const ai = Math.floor(Math.random() * players.length);
      let bi = Math.floor(Math.random() * (players.length - 1));
      if (bi >= ai) bi++;
      const A = players[ai].id, B = players[bi].id;
      const sets = biasedMatchSets(est[A], est[B]);
      newM.push({ id: crypto.randomUUID(), a: A, b: B, sets });
      const t = totalGames(sets);
      const sa = t.a > t.b ? 1 : t.a < t.b ? 0 : 0.5;
      const ea = expectedScore(est[A], est[B]);
      est[A] += 16 * (sa - ea); est[B] -= 16 * (sa - ea);
    }
    setMatches(prev => [...prev, ...newM]);
  }

  const updatePlayer = (id: string, patch: Partial<Player>) =>
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p));

  // Combined standings sorted by zero-sum rating.
  const rows = [...players]
    .map(p => ({ p, z: toUsta(zero.elo[p.id] ?? toElo(p.usta)), nzr: toUsta(nz.elo[p.id] ?? toElo(p.usta)) }))
    .sort((a, b) => b.z - a.z);

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>
      <header className="flex flex-wrap items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#00d4ff", fontFamily: MONO }}>COMBINED</h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <span className="text-[10px] tracking-[0.15em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          zero-sum vs non-zero · same matches
        </span>
        <div className="ml-auto flex items-center gap-3">
          <Link href="/" className="text-[10px] tracking-[0.15em] uppercase px-2 py-1 rounded"
            style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>zero-sum</Link>
          <Link href="/non-zero" className="text-[10px] tracking-[0.15em] uppercase px-2 py-1 rounded"
            style={{ color: "#ff8800", background: "#1a1206", border: "1px solid #2a1f10", fontFamily: MONO }}>non-zero</Link>
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>K {baseK}</span>
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>H {H}</span>
        </div>
      </header>

      <div className="px-6 py-3 text-[11px] leading-relaxed" style={{ color: "#777", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
        Same generated match log scored two ways. Generation is biased to real-world odds
        (<span style={{ color: "#e0e0e0" }}>a 5.0 beats a 4.5 ≈ 98%</span>). Watch the zero-sum lines settle while the
        non-zero lines drift — and compare the Σ drift readouts.
      </div>

      <div className="p-5 flex flex-col lg:flex-row gap-5">
        {/* Left: roster + generate */}
        <div className="space-y-4" style={{ flex: "0 0 320px" }}>
          <SectionCard title="Generate">
            <div className="flex items-center gap-2">
              <button onClick={generateRandom} className="flex-1 py-2 rounded text-[11px] font-semibold"
                style={{ fontFamily: MONO, background: "#00d4ff", color: "#000" }}>
                Generate biased matches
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
            <div className="grid grid-cols-2 gap-2 mt-3">
              <div className="rounded p-2 text-center" style={{ background: "#0a0a0a", border: "1px solid #1a2a1a" }}>
                <div className="text-[8px]" style={{ color: "#444", fontFamily: MONO }}>zero-sum Σ drift</div>
                <div className="text-sm tabular-nums" style={{ color: Math.abs(zeroDrift) < 0.01 ? "#CCFF00" : "#ffaa00", fontFamily: MONO }}>
                  {zeroDrift >= 0 ? "+" : ""}{zeroDrift.toFixed(2)}
                </div>
              </div>
              <div className="rounded p-2 text-center" style={{ background: "#0a0a0a", border: "1px solid #2a1f10" }}>
                <div className="text-[8px]" style={{ color: "#444", fontFamily: MONO }}>non-zero Σ drift</div>
                <div className="text-sm tabular-nums" style={{ color: Math.abs(nzDrift) < 0.01 ? "#555" : "#ff8800", fontFamily: MONO }}>
                  {nzDrift >= 0 ? "+" : ""}{nzDrift.toFixed(2)}
                </div>
              </div>
            </div>
            <p className="text-[8px] mt-2" style={{ color: "#333", fontFamily: MONO }}>
              zero-sum drift is always ~0 by construction; non-zero drifts as newbies and veterans move unequally.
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
                    <span className="text-[9px]" style={{ color: "#444" }}>matches</span>
                    <input type="number" value={p.exp ?? 0} min={0} max={200} step={1} disabled={locked}
                      onChange={e => updatePlayer(p.id, { exp: Math.max(0, Number(e.target.value)) })}
                      className="rounded px-1 py-1 text-[10px] text-center outline-none"
                      style={{ width: 40, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800", fontFamily: MONO }} />
                    <div className="flex-1"><ConfidenceToggle value={p.confidence ?? "quiz"} locked={locked} onChange={v => updatePlayer(p.id, { confidence: v })} /></div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        {/* Right: the two graphs + standings */}
        <div className="flex-1 space-y-4">
          <SectionCard title="Zero-sum — rating over matches (shared K, Σ=0)">
            <ConvergenceChart players={players} timeline={zero.timeline} accent="#CCFF00" />
          </SectionCard>
          <SectionCard title="Non-zero — rating over matches (own K, Σ≠0)">
            <ConvergenceChart players={players} timeline={nz.timeline} accent="#ff8800" />
          </SectionCard>

          <SectionCard title="Standings — both algorithms">
            <div className="grid gap-2 text-[9px] pb-2"
              style={{ gridTemplateColumns: "1.5rem 1fr 3rem 4rem 4rem 4.5rem", color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
              <span>#</span><span>player</span><span className="text-right">start</span>
              <span className="text-right" style={{ color: "#7a8a3a" }}>zero</span>
              <span className="text-right" style={{ color: "#aa7a3a" }}>non-zero</span>
              <span className="text-right">Δ (nz−zero)</span>
            </div>
            {rows.map((r, i) => {
              const diff = r.nzr - r.z;
              return (
                <div key={r.p.id} className="grid gap-2 items-center py-1 text-[11px]"
                  style={{ gridTemplateColumns: "1.5rem 1fr 3rem 4rem 4rem 4.5rem", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
                  <span style={{ color: i === 0 ? "#00d4ff" : "#444" }}>{i + 1}</span>
                  <span className="truncate" style={{ color: "#e0e0e0" }}>{r.p.name}
                    <span className="text-[8px] ml-1" style={{ color: "#555" }}>{(r.p.exp ?? 0) >= H ? "vet" : "new"}</span>
                  </span>
                  <span className="text-right tabular-nums" style={{ color: "#444" }}>{r.p.usta.toFixed(1)}</span>
                  <span className="text-right tabular-nums" style={{ color: "#CCFF00" }}>{r.z.toFixed(2)} <span className="text-[8px]" style={{ color: "#555" }}>{ustaLabel(r.z)}</span></span>
                  <span className="text-right tabular-nums" style={{ color: "#ff8800" }}>{r.nzr.toFixed(2)}</span>
                  <span className="text-right tabular-nums" style={{ color: Math.abs(diff) < 0.005 ? "#444" : diff > 0 ? "#66e0a3" : "#ff7b7b" }}>
                    {diff >= 0 ? "+" : ""}{diff.toFixed(2)}
                  </span>
                </div>
              );
            })}
          </SectionCard>

          {matches.length > 0 && (
            <SectionCard title="Match Log (last 20)">
              <div className="space-y-0.5">
                {matches.slice(-20).reverse().map((m, i) => {
                  const pA = players.find(p => p.id === m.a), pB = players.find(p => p.id === m.b);
                  const t = totalGames(m.sets);
                  const aWon = t.a > t.b;
                  return (
                    <div key={m.id} className="flex items-center gap-2 py-0.5 text-[10px]" style={{ fontFamily: MONO, borderBottom: "1px solid #121212" }}>
                      <span className="tabular-nums text-[8px] w-6 text-right shrink-0" style={{ color: "#2e2e2e" }}>{matches.length - i}</span>
                      <span style={{ color: aWon ? "#c0c0c0" : "#444" }}>{pA?.name}</span>
                      <span style={{ color: "#252525" }}>vs</span>
                      <span style={{ color: !aWon ? "#c0c0c0" : "#444" }}>{pB?.name}</span>
                      <span className="ml-auto shrink-0" style={{ color: "#444" }}>{scoreLabel(m.sets)}</span>
                    </div>
                  );
                })}
              </div>
            </SectionCard>
          )}
        </div>
      </div>
    </main>
  );
}
