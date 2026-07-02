"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

// ─── NON-ZERO-SUM ENGINE ───────────────────────────────────────────────────────
// Difference from the main (zero-sum) dashboard: instead of one shared match K
// (`K_match = min(K_eff)`), EACH player updates by their OWN K_eff. So in the same
// match the newbie (few matches → high K) moves a lot and the veteran (many matches
// → low K) barely moves. The two deltas no longer cancel → Σ deltas ≠ 0. The system
// gains or loses points every match ("drift" / inflation). This is deliberate and
// is the whole point of this page.

const MONO = "var(--font-mono), monospace";

const toElo = (u: number) => u * 100;
const toUsta = (e: number) => Math.round(e) / 100;

function expectedScore(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / 400));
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

// App-determined config (mirrors the main dashboard — not user-tunable).
const APP_BASE_K = 32;
const APP_H = 10; // K half-life in matches — step halves by 10 matches; also the trustworthy/veteran threshold
const effK = (baseK: number, n: number, H: number) => baseK / (1 + n / H);

// TWO INDEPENDENT AXES — do not conflate them:
//  1. Experience (`exp` = matches played) — this is what makes someone a newbie vs a
//     veteran. It drives the K-decay curve: more matches → lower K → smaller swings.
//     This is the "changes proportionate to their matches" basis.
//  2. Confidence (`sure`/`quiz`) — how sure they are of their STARTING rating. A newbie
//     can be confident; a number-picker can be a veteran. "sure" adds a modest head-start
//     so we don't yank a trusted starting rating around, but it does NOT make them a veteran.
type Confidence = "sure" | "quiz";
function effExp(p: { exp?: number; confidence?: Confidence } | undefined, n: number, H: number) {
  const matches = (p?.exp ?? 0) + n;                                  // newbie ↔ veteran axis
  // Confidence head-start FADES with experience — gone by ~2H matches, so a player
  // with real match evidence is unaffected by whether they were sure or took the quiz.
  const fade = Math.max(0, 1 - matches / (2 * H));
  const confidenceBoost = ((p?.confidence ?? "quiz") === "sure" ? H / 2 : 0) * fade; // rating-trust axis
  return matches + confidenceBoost;
}
// A player is a "veteran" once they've actually played enough matches.
const isVeteran = (totalMatches: number) => totalMatches >= APP_H;

type MatchStatus = "confirmed" | "auto" | "disputed";
const STATUS_LABEL: Record<MatchStatus, string> = {
  confirmed: "confirmed", auto: "auto (24h)", disputed: "disputed — won't count",
};
const STATUS_ORDER: MatchStatus[] = ["confirmed", "auto", "disputed"];
const statusCounts = (s?: MatchStatus) => (s ?? "confirmed") !== "disputed";

type SetScore = { a: number; b: number };
type Player = { id: string; name: string; usta: number; exp?: number; confidence?: Confidence };
type Match = { id: string; a: string; b: string; sets: SetScore[]; status?: MatchStatus };

function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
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

type StepNZ = {
  match: Match;
  counted: boolean;
  ra: number; rb: number;
  sa: number; ea: number;
  kA: number; kB: number;
  deltaA: number; deltaB: number; // independent, do NOT sum to zero
  net: number;                     // deltaA + deltaB = points injected/removed
};

function replayNZ(players: Player[], matches: Match[], baseK: number, H: number) {
  const elo: Record<string, number> = {};
  const n: Record<string, number> = {};
  const pmap = new Map(players.map(p => [p.id, p]));
  players.forEach(p => { elo[p.id] = toElo(p.usta); n[p.id] = 0; });

  const history: StepNZ[] = matches.map(m => {
    const ra = elo[m.a] ?? 0;
    const rb = elo[m.b] ?? 0;
    const totals = totalGames(m.sets);
    const sa = sGradient(totals.a, totals.b, ra, rb);
    const ea = expectedScore(ra, rb);
    const counted = statusCounts(m.status);

    // Each player's own K — the source of the asymmetry.
    const kA = effK(baseK, effExp(pmap.get(m.a), n[m.a] ?? 0, H), H);
    const kB = effK(baseK, effExp(pmap.get(m.b), n[m.b] ?? 0, H), H);
    const deltaA = counted ? kA * (sa - ea) : 0;
    const deltaB = counted ? -kB * (sa - ea) : 0;
    const net = deltaA + deltaB;

    if (counted) {
      elo[m.a] += deltaA; n[m.a]++;
      elo[m.b] += deltaB; n[m.b]++;
    }
    return { match: m, counted, ra, rb, sa, ea, kA, kB, deltaA, deltaB, net };
  });

  return { elo, n, history };
}

// ─── Shared UI ───────────────────────────────────────────────────────────────

function SectionCard({ title, children, right }: {
  title: string; children: React.ReactNode; right?: React.ReactNode;
}) {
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

function ConfidenceToggle({ value, onChange, locked }: {
  value: Confidence; onChange: (v: Confidence) => void; locked?: boolean;
}) {
  const opts: { v: Confidence; label: string }[] = [
    { v: "sure", label: "sure / proof" },
    { v: "quiz", label: "took quiz" },
  ];
  return (
    <div className="flex gap-1">
      {opts.map(o => {
        const active = value === o.v;
        return (
          <button key={o.v} onClick={() => !locked && onChange(o.v)} disabled={locked}
            className="flex-1 rounded px-1.5 py-0.5 text-[9px] tracking-wide"
            style={{
              fontFamily: MONO,
              background: active ? (o.v === "sure" ? "#1c2a14" : "#2a2410") : "#0d0d0d",
              color: active ? (o.v === "sure" ? "#CCFF00" : "#ffaa00") : "#444",
              border: `1px solid ${active ? (o.v === "sure" ? "#3a5a1a" : "#5a4a1a") : "#1e1e1e"}`,
              cursor: locked ? "default" : "pointer",
              opacity: locked && !active ? 0.4 : 1,
            }}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function SetInputs({ sets, onUpdate, onAdd, onRemove, labelA, labelB }: {
  sets: SetScore[];
  onUpdate: (i: number, p: "a" | "b", v: number) => void;
  onAdd: () => void; onRemove: (i: number) => void;
  labelA: string; labelB: string;
}) {
  return (
    <div className="rounded p-3 space-y-2" style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: MONO }}>
      <div className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 text-[9px]" style={{ color: "#333" }}>
        <span /><span className="text-center truncate">{labelA}</span><span /><span className="text-center truncate">{labelB}</span><span />
      </div>
      {sets.map((s, i) => (
        <div key={i} className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 items-center">
          <span className="text-[9px]" style={{ color: "#444" }}>S{i + 1}</span>
          <input type="number" min={0} max={7} value={s.a} onChange={e => onUpdate(i, "a", Number(e.target.value))}
            className="w-full rounded px-2 py-1 text-sm text-center outline-none"
            style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00" }} />
          <span className="text-center text-xs" style={{ color: "#333" }}>—</span>
          <input type="number" min={0} max={7} value={s.b} onChange={e => onUpdate(i, "b", Number(e.target.value))}
            className="w-full rounded px-2 py-1 text-sm text-center outline-none"
            style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00" }} />
          <button onClick={() => onRemove(i)} disabled={sets.length <= 1}
            className="text-[10px] text-center" style={{ color: sets.length <= 1 ? "#222" : "#555" }}>×</button>
        </div>
      ))}
      <button onClick={onAdd} disabled={sets.length >= 3}
        className="text-[9px] px-2 py-0.5 rounded"
        style={{ background: "#1a1a1a", color: sets.length >= 3 ? "#333" : "#666", border: "1px solid #2a2a2a" }}>
        + set
      </button>
    </div>
  );
}

// ─── Realistic biased match generation (for bulk multi-match) ───────────────────
// Higher-rated player wins most of the time; the underdog wins at their Elo win
// probability (upsets, more often when the gap is small); margin tracks the gap.
function biasedSet(aWonSet: boolean, dominance: number): SetScore {
  const mean = (1 - dominance) * 4.5;
  let lg = Math.round(mean + (Math.random() - 0.5) * 3);
  lg = Math.min(5, Math.max(0, lg));
  let wg = lg === 5 ? 7 : 6;
  if (Math.random() < 0.07) { wg = 7; lg = 6; } // occasional tiebreak set
  return aWonSet ? { a: wg, b: lg } : { a: lg, b: wg };
}
function biasedMatchSets(ra: number, rb: number): SetScore[] {
  const pA = expectedScore(ra, rb);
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

const PLAYER_COLORS = [
  "#ff8800", "#00d4ff", "#ff6ec7", "#CCFF00", "#9d7bff",
  "#7bff9d", "#ff7b7b", "#7bffff", "#ffd47b", "#c77bff",
];

// Per-player rating trajectory over the match sequence.
function ConvergenceChart({ players, timeline }: { players: Player[]; timeline: Record<string, number[]> }) {
  const W = 600, Hpx = 220, padL = 36, padR = 8, padT = 8, padB = 18;
  const matchCount = Math.max(0, ...players.map(p => (timeline[p.id]?.length ?? 1) - 1));
  if (matchCount === 0) return null;

  let minE = Infinity, maxE = -Infinity;
  players.forEach(p => (timeline[p.id] ?? []).forEach(v => { if (v < minE) minE = v; if (v > maxE) maxE = v; }));
  const span = Math.max(maxE - minE, 20);
  minE -= span * 0.08; maxE += span * 0.08;

  const xAt = (i: number) => padL + (i / Math.max(matchCount, 1)) * (W - padL - padR);
  const yAt = (e: number) => padT + (1 - (e - minE) / (maxE - minE)) * (Hpx - padT - padB);

  const minU = Math.floor(minE / 100), maxU = Math.ceil(maxE / 100);
  const grid: number[] = [];
  for (let u = minU; u <= maxU; u++) grid.push(u);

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
        return (
          <g key={p.id}>
            <path d={d} fill="none" stroke={color} strokeWidth={1.5} />
            <circle cx={xAt(series.length - 1)} cy={yAt(series[series.length - 1])} r={2.5} fill={color} />
          </g>
        );
      })}
    </svg>
  );
}

// ─── Drift chart — cumulative non-zero-sum points injected over matches ──────────
function DriftChart({ series }: { series: number[] }) {
  const W = 600, Hpx = 140, padL = 40, padR = 10, padT = 10, padB = 18;
  if (series.length < 2) return null;
  const minV = Math.min(0, ...series), maxV = Math.max(0, ...series);
  const span = Math.max(maxV - minV, 0.2);
  const lo = minV - span * 0.1, hi = maxV + span * 0.1;
  const xAt = (i: number) => padL + (i / (series.length - 1)) * (W - padL - padR);
  const yAt = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * (Hpx - padT - padB);
  const path = series.map((v, i) => `${i === 0 ? "M" : "L"} ${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`).join(" ");
  const zeroY = yAt(0);
  const last = series[series.length - 1];
  return (
    <svg viewBox={`0 0 ${W} ${Hpx}`} style={{ width: "100%", height: "auto", display: "block" }}>
      <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="#333" strokeWidth={1} strokeDasharray="3 3" />
      <text x={padL - 6} y={zeroY + 3} textAnchor="end" fontSize={9} fill="#555" fontFamily={MONO}>0</text>
      <path d={path} fill="none" stroke={last >= 0 ? "#ff8800" : "#00d4ff"} strokeWidth={1.75} />
      <circle cx={xAt(series.length - 1)} cy={yAt(last)} r={2.5} fill={last >= 0 ? "#ff8800" : "#00d4ff"} />
      <text x={padL} y={Hpx - 4} fontSize={9} fill="#333" fontFamily={MONO}>match 0</text>
      <text x={W - padR} y={Hpx - 4} textAnchor="end" fontSize={9} fill="#333" fontFamily={MONO}>{series.length - 1}</text>
    </svg>
  );
}

// ─── Single Match Simulator ──────────────────────────────────────────────────
// Self-contained: two players you can set freely (rating · matches played · confidence),
// one score, and the non-zero result — each player moves by their OWN K, so Σ deltas ≠ 0.
// Independent of the roster/log above; nothing here is stored.

type SingleP = { name: string; usta: number; exp: number; confidence: Confidence };

function PlayerEditorNZ({ p, label, onChange }: {
  p: SingleP; label: string; onChange: (patch: Partial<SingleP>) => void;
}) {
  const total = p.exp;
  const vet = isVeteran(total);
  return (
    <div className="space-y-2" style={{ fontFamily: MONO }}>
      <div className="flex items-center justify-between">
        <span className="text-[10px] tracking-[0.12em] uppercase" style={{ color: "#555" }}>{label}</span>
        <span className="text-[8px] px-1 rounded"
          style={{ background: vet ? "#1c2a14" : "#2a2410", color: vet ? "#CCFF00" : "#ffaa00" }}>
          {vet ? "veteran" : "newbie"} · {p.confidence === "sure" ? "sure" : "quiz"}
        </span>
      </div>
      <div className="flex items-center gap-2">
        <input type="text" value={p.name} onChange={e => onChange({ name: e.target.value })}
          className="flex-1 rounded px-2 py-1 text-xs outline-none"
          style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }} />
        <input type="number" value={p.usta} min={1} max={7} step={0.5}
          onChange={e => onChange({ usta: Number(e.target.value) })}
          className="rounded px-1 py-1 text-xs text-center outline-none"
          style={{ width: 50, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00" }} />
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[9px]" style={{ color: "#444" }}>matches played</span>
        <input type="number" value={p.exp} min={0} max={200} step={1}
          onChange={e => onChange({ exp: Math.max(0, Number(e.target.value)) })}
          className="rounded px-1 py-1 text-[10px] text-center outline-none"
          style={{ width: 46, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800" }} />
      </div>
      <ConfidenceToggle value={p.confidence} onChange={v => onChange({ confidence: v })} />
    </div>
  );
}

function SingleMatchNZ({ baseK, H }: { baseK: number; H: number }) {
  const [pa, setPa] = useState<SingleP>({ name: "Player A", usta: 5.0, exp: 30, confidence: "sure" });
  const [pb, setPb] = useState<SingleP>({ name: "Player B", usta: 3.0, exp: 0, confidence: "quiz" });
  const [sets, setSets] = useState<SetScore[]>([{ a: 6, b: 2 }]);
  const [status, setStatus] = useState<MatchStatus>("confirmed");

  const r = useMemo(() => {
    const ra = toElo(pa.usta), rb = toElo(pb.usta);
    const totals = totalGames(sets);
    const sa = sGradient(totals.a, totals.b, ra, rb);
    const ea = expectedScore(ra, rb);
    const counted = statusCounts(status);
    // Single match → no prior session matches, so n = 0 for both.
    const kA = effK(baseK, effExp(pa, 0, H), H);
    const kB = effK(baseK, effExp(pb, 0, H), H);
    const deltaA = counted ? kA * (sa - ea) : 0;
    const deltaB = counted ? -kB * (sa - ea) : 0;
    return { ra, rb, sa, ea, counted, kA, kB, deltaA, deltaB, net: deltaA + deltaB, w: gradientWeight(ra, rb) };
  }, [pa, pb, sets, status, baseK, H]);

  const aWins = r.sa > 0.5;

  return (
    <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
      {/* Left: inputs */}
      <div className="space-y-4">
        <SectionCard title="Players">
          <div className="grid grid-cols-2 gap-4">
            <PlayerEditorNZ p={pa} label="Player A" onChange={patch => setPa(prev => ({ ...prev, ...patch }))} />
            <PlayerEditorNZ p={pb} label="Player B" onChange={patch => setPb(prev => ({ ...prev, ...patch }))} />
          </div>
        </SectionCard>

        <SectionCard title="Score">
          <SetInputs sets={sets}
            onUpdate={(i, side, v) => setSets(prev => prev.map((s, idx) => idx === i ? { ...s, [side]: v } : s))}
            onAdd={() => setSets(prev => [...prev, { a: 6, b: 3 }])}
            onRemove={i => setSets(prev => prev.filter((_, idx) => idx !== i))}
            labelA={pa.name} labelB={pb.name} />
          <div className="flex items-center gap-2 mt-3">
            <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>status</span>
            <select value={status} onChange={e => setStatus(e.target.value as MatchStatus)}
              className="flex-1 rounded px-2 py-1 text-[10px] outline-none"
              style={{ background: "#0d0d0d", border: `1px solid ${status === "disputed" ? "#5a1a1a" : "#1e1e1e"}`,
                color: status === "disputed" ? "#ff6666" : "#e0e0e0", fontFamily: MONO }}>
              {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </div>
        </SectionCard>

        <SectionCard title="Expected result">
          <div style={{ fontFamily: MONO }}>
            <div className="flex justify-between text-[11px] mb-1">
              <span style={{ color: "#444" }}>{pa.name} win probability (by rating)</span>
              <span style={{ color: "#CCFF00" }}>{(r.ea * 100).toFixed(0)}%</span>
            </div>
            <div className="h-[6px] rounded-full" style={{ background: "#1e1e1e" }}>
              <div className="h-full rounded-full" style={{ width: `${r.ea * 100}%`, background: "#CCFF00" }} />
            </div>
            <p className="text-[9px] mt-2" style={{ color: "#555" }}>
              scoring mode: {(r.w * 100).toFixed(0)}% margin (UTR) / {((1 - r.w) * 100).toFixed(0)}% win-based (NP)
              {r.w >= 1 ? " — pure margin (≥1-level gap)" : ""}
            </p>
          </div>
        </SectionCard>
      </div>

      {/* Right: result */}
      <div className="space-y-4">
        <SectionCard title="Result — independent deltas">
          <div className="grid grid-cols-2 gap-3" style={{ fontFamily: MONO }}>
            {[
              { p: pa, r: r.ra, k: r.kA, d: r.deltaA, win: aWins },
              { p: pb, r: r.rb, k: r.kB, d: r.deltaB, win: !aWins },
            ].map(({ p, r: ra, k, d, win }, i) => (
              <div key={i} className="rounded p-3"
                style={{ background: "#0d0d0d", border: `1px solid ${win ? "#3a5a1a" : "#1c1c1c"}` }}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[11px]" style={{ color: "#e0e0e0" }}>{p.name}</span>
                  {win && <span className="text-[8px] px-1 rounded font-semibold"
                    style={{ background: "#CCFF00", color: "#000" }}>WIN</span>}
                </div>
                <div className="text-[9px] mb-1" style={{ color: "#555" }}>K<sub>eff</sub> = {k.toFixed(1)}</div>
                <div className="flex items-baseline gap-2">
                  <span className="text-[11px]" style={{ color: "#555" }}>{(ra / 100).toFixed(3)}</span>
                  <span style={{ color: "#333" }}>→</span>
                  <span className="text-lg font-bold tabular-nums" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                    {((ra + d) / 100).toFixed(3)}
                  </span>
                  <span className="text-[11px]" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                    {d >= 0 ? "+" : ""}{(d / 100).toFixed(3)}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded p-2 text-[11px] flex justify-between"
            style={{ background: "#0a0a0a", border: "1px solid #2a1f10", fontFamily: MONO }}>
            <span style={{ color: "#888" }}>net points injected this match (Σ deltas)</span>
            <span style={{ color: Math.abs(r.net) < 0.001 ? "#555" : "#ff8800" }}>
              {r.net >= 0 ? "+" : ""}{(r.net / 100).toFixed(3)} levels
            </span>
          </div>
          {!r.counted && (
            <p className="text-[9px] mt-2" style={{ color: "#ff6666", fontFamily: MONO }}>disputed — won&apos;t count</p>
          )}
        </SectionCard>

        <SectionCard title="Why">
          <div className="space-y-1 text-[11px]" style={{ fontFamily: MONO, color: "#888" }}>
            <div className="flex justify-between"><span>actual score (S<sub>A</sub>)</span><span style={{ color: "#e0e0e0" }}>{r.sa.toFixed(3)}</span></div>
            <div className="flex justify-between"><span>expected (E<sub>A</sub>)</span><span style={{ color: "#e0e0e0" }}>{r.ea.toFixed(3)}</span></div>
            <div className="flex justify-between"><span>S − E</span>
              <span style={{ color: r.sa - r.ea >= 0 ? "#CCFF00" : "#ff4444" }}>{(r.sa - r.ea) >= 0 ? "+" : ""}{(r.sa - r.ea).toFixed(3)}</span></div>
            <p className="text-[9px] pt-1" style={{ color: "#555" }}>
              {aWins ? pa.name : pb.name} won. {r.sa - r.ea >= 0
                ? "They beat expectations → rating rises."
                : "They under-performed expectations for this gap → the winner LOSES points despite winning."}
            </p>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────────

// 20 players. Experience (newbie↔veteran) and confidence (rating certainty) vary
// INDEPENDENTLY — e.g. Player 1 is a newbie (0 matches) who is confident in their rating.
const INIT: Player[] = Array.from({ length: 20 }, (_, i) => {
  const veteran = i % 2 === 1;
  return {
    id: `m${i + 1}`,
    name: `Player ${i + 1}`,
    usta: 2.5 + (i % 6) * 0.5,
    exp: veteran ? 20 + (i % 4) * 8 : 0,                        // matches played → newbie vs veteran
    confidence: (i % 3 === 0 ? "sure" : "quiz") as Confidence,  // independent rating certainty
  };
});

export default function NonZeroPage() {
  const baseK = APP_BASE_K, H = APP_H;

  const [view, setView] = useState<"single" | "roster">("single");
  const [players, setPlayers] = useState<Player[]>(INIT);
  const [matches, setMatches] = useState<Match[]>([]);
  const [fA, setFA] = useState(INIT[0].id);
  const [fB, setFB] = useState(INIT[1].id);
  const [fSets, setFSets] = useState<SetScore[]>([{ a: 6, b: 4 }]);
  const [fStatus, setFStatus] = useState<MatchStatus>("confirmed");
  const [newName, setNewName] = useState("");
  const [genCount, setGenCount] = useState(20);

  const locked = matches.length > 0;
  const { elo, n, history } = useMemo(() => replayNZ(players, matches, baseK, H), [players, matches, baseK, H]);

  const startTotal = useMemo(() => players.reduce((s, p) => s + toElo(p.usta), 0), [players]);
  const curTotal = useMemo(() => players.reduce((s, p) => s + (elo[p.id] ?? toElo(p.usta)), 0), [players, elo]);
  const drift = (curTotal - startTotal) / 100; // in USTA levels

  // Cumulative system drift after each match (the non-zero-sum signature).
  const driftSeries = useMemo(() => {
    let total = 0;
    const pts = [0];
    history.forEach(h => { total += h.counted ? h.net : 0; pts.push(total / 100); });
    return pts;
  }, [history]);

  // Per-player rating trajectory: timeline[id][i] = rating after i-th match.
  const timeline = useMemo(() => {
    const tl: Record<string, number[]> = {};
    const cur: Record<string, number> = {};
    players.forEach(p => { const s = toElo(p.usta); tl[p.id] = [s]; cur[p.id] = s; });
    history.forEach(h => {
      if (h.counted) { cur[h.match.a] += h.deltaA; cur[h.match.b] += h.deltaB; }
      players.forEach(p => tl[p.id].push(cur[p.id]));
    });
    return tl;
  }, [players, history]);

  // Preview the next match (independent deltas).
  const preview = useMemo(() => {
    const pa = players.find(p => p.id === fA);
    const pb = players.find(p => p.id === fB);
    if (!pa || !pb || fA === fB) return null;
    const ra = elo[fA] ?? toElo(pa.usta);
    const rb = elo[fB] ?? toElo(pb.usta);
    const totals = totalGames(fSets);
    const sa = sGradient(totals.a, totals.b, ra, rb);
    const ea = expectedScore(ra, rb);
    const counted = statusCounts(fStatus);
    const kA = effK(baseK, effExp(pa, n[fA] ?? 0, H), H);
    const kB = effK(baseK, effExp(pb, n[fB] ?? 0, H), H);
    const deltaA = counted ? kA * (sa - ea) : 0;
    const deltaB = counted ? -kB * (sa - ea) : 0;
    return { pa, pb, ra, rb, sa, ea, kA, kB, deltaA, deltaB, net: deltaA + deltaB, counted };
  }, [players, fA, fB, fSets, fStatus, elo, n, baseK, H]);

  function addMatch() {
    if (fA === fB) return;
    setMatches(prev => [...prev, { id: crypto.randomUUID(), a: fA, b: fB, sets: fSets, status: fStatus }]);
    setFSets([{ a: 6, b: 4 }]);
  }
  function addPlayer() {
    if (!newName.trim()) return;
    setPlayers(prev => [...prev, { id: `p_${crypto.randomUUID().slice(0, 8)}`, name: newName.trim(), usta: 3.5, confidence: "quiz" }]);
    setNewName("");
  }
  function generateRandom() {
    if (players.length < 2) return;
    // Running rating estimate so outcomes stay realistic across the batch.
    const est: Record<string, number> = {};
    players.forEach(p => { est[p.id] = elo[p.id] ?? toElo(p.usta); });
    const newM: Match[] = [];
    for (let i = 0; i < genCount; i++) {
      const ai = Math.floor(Math.random() * players.length);
      let bi = Math.floor(Math.random() * (players.length - 1));
      if (bi >= ai) bi++;
      const A = players[ai].id, B = players[bi].id;
      const sets = biasedMatchSets(est[A], est[B]);
      newM.push({ id: crypto.randomUUID(), a: A, b: B, sets, status: "confirmed" });
      const t = totalGames(sets);
      const sa = t.a > t.b ? 1 : t.a < t.b ? 0 : 0.5;
      const ea = expectedScore(est[A], est[B]);
      est[A] += 16 * (sa - ea);
      est[B] -= 16 * (sa - ea);
    }
    setMatches(prev => [...prev, ...newM]);
  }
  function removePlayer(id: string) {
    setPlayers(prev => prev.filter(p => p.id !== id));
    setMatches(prev => prev.filter(m => m.a !== id && m.b !== id));
  }
  const updatePlayer = (id: string, patch: Partial<Player>) =>
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p));

  const sorted = [...players].sort((a, b) => (elo[b.id] ?? 0) - (elo[a.id] ?? 0));

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>
      {/* Header */}
      <header className="flex flex-wrap items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#ff8800", fontFamily: MONO }}>
          NON-ZERO
        </h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <span className="text-[10px] tracking-[0.15em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          own-K per player · Σdeltas ≠ 0
        </span>
        <Link href="/" className="ml-auto text-[10px] tracking-[0.15em] uppercase px-2 py-1 rounded"
          style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>
          ← zero-sum dashboard
        </Link>
        <span className="text-xs px-2 py-1 rounded tabular-nums"
          style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>K {baseK}</span>
        <span className="text-xs px-2 py-1 rounded tabular-nums"
          style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>H {H}</span>
      </header>

      {/* View switcher */}
      <div className="flex gap-1 px-6 py-2" style={{ borderBottom: "1px solid #141414" }}>
        {([["single", "Single Match"], ["roster", "Roster"]] as const).map(([v, label]) => {
          const active = view === v;
          return (
            <button key={v} onClick={() => setView(v)}
              className="px-3 py-1 rounded text-[10px] tracking-[0.12em] uppercase"
              style={{
                fontFamily: MONO,
                background: active ? "#1a1206" : "transparent",
                color: active ? "#ff8800" : "#555",
                border: `1px solid ${active ? "#5a3a1a" : "#1e1e1e"}`,
              }}>
              {label}
            </button>
          );
        })}
      </div>

      {view === "single" && <SingleMatchNZ baseK={baseK} H={H} />}

      {view === "roster" && <>
      {/* Explainer */}
      <div className="px-6 py-3 text-[11px] leading-relaxed" style={{ color: "#777", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
        Each player moves by their <span style={{ color: "#ffaa00" }}>own</span> K (K<sub>eff</sub> = {baseK}/(1+matches/H)).
        A newbie (few matches → high K) swings hard; a veteran (many matches → low K) barely moves — in the <span style={{ color: "#e0e0e0" }}>same</span> match.
        Deltas no longer cancel, so the system <span style={{ color: "#ff8800" }}>gains or loses points</span> every match.
        <br />
        <span style={{ color: "#555" }}>
          Newbie/veteran = <span style={{ color: "#888" }}>matches played</span> (separate from confidence). Confidence (sure/quiz) is how sure they are of their <span style={{ color: "#888" }}>starting rating</span> — a newbie can be confident.
        </span>
      </div>

      <div className="p-5 flex flex-col lg:flex-row gap-5">
        {/* Left: setup */}
        <div className="space-y-4" style={{ flex: "0 0 340px" }}>
          <SectionCard title={`Players (${players.length})`} right={locked && (
            <span className="text-[9px] px-2 py-0.5 rounded"
              style={{ color: "#555", background: "#1a1a1a", border: "1px solid #222", fontFamily: MONO }}>ratings locked</span>
          )}>
            <div className="space-y-2 mb-3 max-h-72 overflow-y-auto">
              {players.map(p => (
                <div key={p.id} className="space-y-1" style={{ fontFamily: MONO }}>
                  <div className="flex items-center gap-2 text-[11px]">
                    <input type="text" value={p.name}
                      onChange={e => updatePlayer(p.id, { name: e.target.value })}
                      className="flex-1 rounded px-2 py-1 text-xs outline-none"
                      style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }} />
                    <input type="number" value={p.usta} min={1} max={7} step={0.5}
                      onChange={e => updatePlayer(p.id, { usta: Number(e.target.value) })}
                      disabled={locked}
                      className="rounded px-1 py-1 text-xs text-center outline-none"
                      style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
                    <span className="text-[9px] tabular-nums w-14 text-right" style={{ color: "#555" }}
                      title="total matches · K_eff">
                      n={(p.exp ?? 0) + (n[p.id] ?? 0)}·K{effK(baseK, effExp(p, n[p.id] ?? 0, H), H).toFixed(1)}
                    </span>
                    <button onClick={() => removePlayer(p.id)} style={{ color: "#3a3a3a", fontSize: 11 }}>×</button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[9px]" style={{ color: "#444" }}>matches played</span>
                    <input type="number" value={p.exp ?? 0} min={0} max={200} step={1}
                      onChange={e => updatePlayer(p.id, { exp: Math.max(0, Number(e.target.value)) })}
                      disabled={locked}
                      className="rounded px-1 py-1 text-[10px] text-center outline-none"
                      style={{ width: 40, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800", fontFamily: MONO }} />
                    <span className="text-[8px]" style={{ color: isVeteran((p.exp ?? 0) + (n[p.id] ?? 0)) ? "#CCFF00" : "#ffaa00" }}>
                      {isVeteran((p.exp ?? 0) + (n[p.id] ?? 0)) ? "veteran" : "newbie"}
                    </span>
                  </div>
                  <ConfidenceToggle value={p.confidence ?? "quiz"} locked={locked}
                    onChange={v => updatePlayer(p.id, { confidence: v })} />
                </div>
              ))}
            </div>
            <div className="flex gap-1">
              <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
                placeholder="add player (0 matches → newbie)" onKeyDown={e => e.key === "Enter" && addPlayer()}
                className="flex-1 rounded px-2 py-1 text-xs outline-none"
                style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0, fontFamily: MONO }} />
              <button onClick={addPlayer} disabled={!newName.trim()}
                className="rounded px-2 py-1 text-[10px]"
                style={{ background: newName.trim() ? "#ff8800" : "#1a1a1a", color: newName.trim() ? "#000" : "#333", fontFamily: MONO }}>+</button>
            </div>
          </SectionCard>

          <SectionCard title="Add Match">
            <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center mb-3">
              <select value={fA} onChange={e => setFA(e.target.value)}
                className="w-full rounded px-2 py-1.5 text-xs outline-none"
                style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", fontFamily: MONO }}>
                {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <span className="text-[10px] text-center" style={{ color: "#333" }}>vs</span>
              <select value={fB} onChange={e => setFB(e.target.value)}
                className="w-full rounded px-2 py-1.5 text-xs outline-none"
                style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", fontFamily: MONO }}>
                {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <SetInputs sets={fSets}
              onUpdate={(i, p, v) => setFSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s))}
              onAdd={() => setFSets(prev => [...prev, { a: 6, b: 3 }])}
              onRemove={i => setFSets(prev => prev.filter((_, idx) => idx !== i))}
              labelA={players.find(p => p.id === fA)?.name ?? "A"}
              labelB={players.find(p => p.id === fB)?.name ?? "B"} />
            <div className="flex items-center gap-2 mt-3">
              <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>status</span>
              <select value={fStatus} onChange={e => setFStatus(e.target.value as MatchStatus)}
                className="flex-1 rounded px-2 py-1 text-[10px] outline-none"
                style={{ background: "#0d0d0d", border: `1px solid ${fStatus === "disputed" ? "#5a1a1a" : "#1e1e1e"}`,
                  color: fStatus === "disputed" ? "#ff6666" : "#e0e0e0", fontFamily: MONO }}>
                {STATUS_ORDER.map(s => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </div>
            <button onClick={addMatch} disabled={fA === fB}
              className="w-full mt-3 py-2 rounded text-xs font-semibold"
              style={{ fontFamily: MONO, background: fA !== fB ? "#ff8800" : "#1a1a1a", color: fA !== fB ? "#000" : "#333" }}>
              Add Match
            </button>
          </SectionCard>

          <SectionCard title="Bulk">
            <div className="flex items-center gap-2">
              <button onClick={generateRandom} className="flex-1 py-1.5 rounded text-[10px] font-semibold"
                style={{ fontFamily: MONO, background: "#ff8800", color: "#000" }}>
                Generate random
              </button>
              <input type="number" value={genCount} min={1} max={500}
                onChange={e => setGenCount(Math.max(1, Number(e.target.value)))}
                className="rounded px-2 py-1 text-xs text-center outline-none"
                style={{ width: 52, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800", fontFamily: MONO }} />
              <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>matches</span>
            </div>
            {matches.length > 0 && (
              <button onClick={() => setMatches([])}
                className="w-full py-1 rounded text-[9px] mt-2"
                style={{ fontFamily: MONO, background: "#1a1a1a", color: "#555", border: "1px solid #1e1e1e" }}>
                clear all {matches.length} matches
              </button>
            )}
          </SectionCard>
        </div>

        {/* Right: preview + standings + log */}
        <div className="flex-1 space-y-4">
          {preview && (
            <SectionCard title="Next match — independent deltas">
              <div className="grid grid-cols-2 gap-3" style={{ fontFamily: MONO }}>
                {[
                  { p: preview.pa, r: preview.ra, k: preview.kA, d: preview.deltaA },
                  { p: preview.pb, r: preview.rb, k: preview.kB, d: preview.deltaB },
                ].map(({ p, r, k, d }) => (
                  <div key={p.id} className="rounded p-3" style={{ background: "#0d0d0d", border: "1px solid #1c1c1c" }}>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[11px]" style={{ color: "#e0e0e0" }}>{p.name}</span>
                      {(() => {
                        const tot = (p.exp ?? 0) + (n[p.id] ?? 0);
                        const vet = isVeteran(tot);
                        return (
                          <span className="text-[8px] px-1 rounded" title={`${tot} matches played · ${p.confidence ?? "quiz"}`}
                            style={{ background: vet ? "#1c2a14" : "#2a2410", color: vet ? "#CCFF00" : "#ffaa00" }}>
                            {vet ? "veteran" : "newbie"} · {(p.confidence ?? "quiz") === "sure" ? "sure" : "quiz"}
                          </span>
                        );
                      })()}
                    </div>
                    <div className="text-[9px] mb-1" style={{ color: "#555" }}>K<sub>eff</sub> = {k.toFixed(1)}</div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-[11px]" style={{ color: "#555" }}>{toUsta(r).toFixed(2)}</span>
                      <span style={{ color: "#333" }}>→</span>
                      <span className="text-lg font-bold tabular-nums" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                        {toUsta(r + d).toFixed(2)}
                      </span>
                      <span className="text-[11px]" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                        {d >= 0 ? "+" : ""}{(d / 100).toFixed(2)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 rounded p-2 text-[11px] flex justify-between"
                style={{ background: "#0a0a0a", border: "1px solid #2a1f10", fontFamily: MONO }}>
                <span style={{ color: "#888" }}>net points injected this match (Σ deltas)</span>
                <span style={{ color: Math.abs(preview.net) < 0.001 ? "#555" : "#ff8800" }}>
                  {preview.net >= 0 ? "+" : ""}{(preview.net / 100).toFixed(3)} levels
                </span>
              </div>
              {!preview.counted && (
                <p className="text-[9px] mt-2" style={{ color: "#ff6666", fontFamily: MONO }}>disputed — won&apos;t count</p>
              )}
            </SectionCard>
          )}

          <SectionCard title={`Standings — ${matches.length} match${matches.length !== 1 ? "es" : ""}`}
            right={
              <span className="text-[10px] tabular-nums px-2 py-0.5 rounded"
                style={{ fontFamily: MONO, color: Math.abs(drift) < 0.005 ? "#555" : "#ff8800",
                  background: "#0a0a0a", border: "1px solid #2a1f10" }}
                title="cumulative points injected/removed vs starting total — non-zero-sum drift">
                Σ system drift: {drift >= 0 ? "+" : ""}{drift.toFixed(2)} levels
              </span>
            }>
            <div className="grid gap-2 text-[9px] pb-2"
              style={{ gridTemplateColumns: "1.5rem 1fr 5rem 3rem 4.5rem 3.5rem 2.5rem 3rem",
                color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
              <span>#</span><span>player</span><span>type</span>
              <span className="text-right">start</span><span className="text-right">rating</span>
              <span className="text-right">Δ</span><span className="text-right">n</span><span className="text-right">K<sub>eff</sub></span>
            </div>
            {sorted.map((p, i) => {
              const cur = toUsta(elo[p.id] ?? toElo(p.usta));
              const d = cur - p.usta;
              const nn = n[p.id] ?? 0;
              const ke = effK(baseK, effExp(p, nn, H), H);
              const totalMatches = (p.exp ?? 0) + nn;
              const vet = isVeteran(totalMatches);
              return (
                <div key={p.id} className="grid gap-2 items-center py-1 text-[11px]"
                  style={{ gridTemplateColumns: "1.5rem 1fr 5rem 3rem 4.5rem 3.5rem 2.5rem 3rem",
                    fontFamily: MONO, borderBottom: "1px solid #141414" }}>
                  <span style={{ color: i === 0 ? "#ff8800" : "#444" }}>{i + 1}</span>
                  <span className="truncate" style={{ color: "#e0e0e0" }}>{p.name}</span>
                  <span className="text-[8px]" style={{ color: vet ? "#CCFF00" : "#ffaa00" }}
                    title={`${totalMatches} matches played`}>
                    {vet ? "veteran" : "newbie"}·{(p.confidence ?? "quiz") === "sure" ? "s" : "q"}
                  </span>
                  <span className="text-right tabular-nums" style={{ color: "#444" }}>{p.usta.toFixed(1)}</span>
                  <span className="text-right tabular-nums font-semibold" style={{ color: "#e0e0e0" }}>
                    {cur.toFixed(2)} <span className="text-[8px]" style={{ color: "#555" }}>{ustaLabel(cur)}</span>
                  </span>
                  <span className="text-right tabular-nums" style={{ color: d > 0 ? "#CCFF00" : d < 0 ? "#ff4444" : "#444" }}>
                    {d > 0 ? "+" : ""}{d.toFixed(2)}
                  </span>
                  <span className="text-right tabular-nums" style={{ color: "#555" }} title={`${p.exp ?? 0} start + ${nn} this session`}>{totalMatches}</span>
                  <span className="text-right tabular-nums" style={{ color: "#666" }}>{ke.toFixed(1)}</span>
                </div>
              );
            })}
          </SectionCard>

          {matches.length > 0 && (
            <SectionCard title={`Convergence — rating over ${matches.length} match${matches.length !== 1 ? "es" : ""}`}>
              <ConvergenceChart players={players} timeline={timeline} />
            </SectionCard>
          )}

          {matches.length > 0 && (
            <SectionCard title={`System drift — Σ points injected over ${matches.length} match${matches.length !== 1 ? "es" : ""}`}>
              <DriftChart series={driftSeries} />
              <p className="text-[9px] mt-2" style={{ color: "#555", fontFamily: MONO }}>
                In a zero-sum system this line would stay flat at 0. Here it drifts because newbies and
                veterans move by different amounts — net points enter or leave the pool each match.
              </p>
            </SectionCard>
          )}

          {matches.length > 0 && (
            <SectionCard title="Match Log (last 30)" right={
              <button onClick={() => setMatches([])} className="text-[9px] px-2 py-0.5 rounded"
                style={{ fontFamily: MONO, background: "#1a1a1a", color: "#555", border: "1px solid #2a2a2a" }}>clear all</button>
            }>
              <div className="space-y-0.5">
                {[...history].slice(-30).reverse().map((h, i) => {
                  const pA = players.find(p => p.id === h.match.a);
                  const pB = players.find(p => p.id === h.match.b);
                  return (
                    <div key={h.match.id} className="flex items-center gap-2 py-0.5 text-[10px]"
                      style={{ fontFamily: MONO, borderBottom: "1px solid #121212" }}>
                      <span className="tabular-nums text-[8px] w-6 text-right shrink-0" style={{ color: "#2e2e2e" }}>{history.length - i}</span>
                      <span className="shrink-0" style={{ color: "#c0c0c0", textDecoration: h.counted ? "none" : "line-through" }}>{pA?.name}</span>
                      <span style={{ color: h.deltaA >= 0 ? "#CCFF00" : "#ff4444" }}>{h.counted ? `${h.deltaA >= 0 ? "+" : ""}${(h.deltaA / 100).toFixed(2)}` : ""}</span>
                      <span style={{ color: "#252525" }}>vs</span>
                      <span className="shrink-0" style={{ color: "#c0c0c0", textDecoration: h.counted ? "none" : "line-through" }}>{pB?.name}</span>
                      <span style={{ color: h.deltaB >= 0 ? "#CCFF00" : "#ff4444" }}>{h.counted ? `${h.deltaB >= 0 ? "+" : ""}${(h.deltaB / 100).toFixed(2)}` : ""}</span>
                      <span className="shrink-0" style={{ color: "#444" }}>{scoreLabel(h.match.sets)}</span>
                      {!h.counted
                        ? <span className="ml-auto shrink-0 text-[8px]" style={{ color: "#ff6666" }}>disputed</span>
                        : <span className="ml-auto shrink-0" style={{ color: Math.abs(h.net) < 0.001 ? "#444" : "#ff8800" }}>
                            net {h.net >= 0 ? "+" : ""}{(h.net / 100).toFixed(2)}
                          </span>}
                    </div>
                  );
                })}
              </div>
            </SectionCard>
          )}
        </div>
      </div>
      </>}
    </main>
  );
}
