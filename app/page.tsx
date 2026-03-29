"use client";

import { useState, useMemo } from "react";

// ─── USTA ↔ Elo conversion ───────────────────────────────────────────────────

const USTA_MIN = 1.0;
const USTA_MAX = 7.0;
const USTA_STEP = 0.5;

function toElo(usta: number): number { return usta * 100; }
function toUsta(elo: number): number { return Math.round(elo) / 100; }

// ─── S calculations ──────────────────────────────────────────────────────────

function sUTR(gA: number, gB: number) {
  const total = gA + gB;
  return total === 0 ? 0.5 : gA / total;
}

function sHybrid(gA: number, gB: number) {
  const total = gA + gB;
  const gRatio = total === 0 ? 0.5 : gA / total;
  const win = gA > gB ? 1 : gA < gB ? 0 : 0.5;
  return { sa: 0.5 * win + 0.5 * gRatio, win, gRatio };
}

function getS(gA: number, gB: number, mode: Mode) {
  return mode === "utr" ? sUTR(gA, gB) : sHybrid(gA, gB).sa;
}

// ─── Elo math ────────────────────────────────────────────────────────────────

function expectedScore(ra: number, rb: number): number {
  return 1 / (1 + Math.pow(10, (rb - ra) / 400));
}

function calcResult(ra: number, rb: number, k: number, sa: number) {
  const ea = expectedScore(ra, rb);
  const eb = expectedScore(rb, ra);
  const newA = ra + k * (sa - ea);
  const newB = rb + k * ((1 - sa) - eb);
  return { newA, newB, deltaA: newA - ra, deltaB: newB - rb, ea, eb };
}

// ─── Types ───────────────────────────────────────────────────────────────────

type Mode = "utr" | "hybrid";
type SetScore = { a: number; b: number };

function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
}

// Tournament types
type SimPlayer = { id: string; name: string; usta: number };
type SimMatch  = { id: string; pA: string; pB: string; sets: SetScore[] };

// ─── Tournament logic ────────────────────────────────────────────────────────

function replayMatches(players: SimPlayer[], matches: SimMatch[], k: number, algo: Mode) {
  const elo: Record<string, number> = {};
  players.forEach(p => { elo[p.id] = toElo(p.usta); });

  const history = matches.map(m => {
    const totals = totalGames(m.sets);
    const sa = getS(totals.a, totals.b, algo);
    const ra = elo[m.pA];
    const rb = elo[m.pB];
    const res = calcResult(ra, rb, k, sa);
    elo[m.pA] = res.newA;
    elo[m.pB] = res.newB;
    return { match: m, sa, deltaA: res.deltaA, deltaB: res.deltaB, rA: ra, rB: rb };
  });

  return { elo, history };
}

// ─── SVG Chart ───────────────────────────────────────────────────────────────

// ─── Delta bar ───────────────────────────────────────────────────────────────

function DeltaBar({ delta, max }: { delta: number; max: number }) {
  const pct = Math.min(Math.abs(delta) / Math.max(max, 0.001), 1) * 100;
  const positive = delta >= 0;
  return (
    <div className="flex items-center gap-2 mt-2">
      <div className="flex-1 h-[3px] rounded-full" style={{ background: "#1e1e1e" }}>
        <div className="h-full rounded-full transition-all duration-200"
          style={{ width: `${pct}%`, background: positive ? "#CCFF00" : "#ff4444" }} />
      </div>
      <span className="text-xs tabular-nums w-14 text-right"
        style={{ fontFamily: "var(--font-mono), monospace", color: positive ? "#CCFF00" : "#ff4444" }}>
        {positive ? "+" : ""}{delta.toFixed(2)}
      </span>
    </div>
  );
}

// ─── Player card ─────────────────────────────────────────────────────────────

function PlayerCard({ label, name, usta, onName, onUsta, after, delta, maxDelta, isWinner }: {
  label: string; name: string; usta: number;
  onName: (v: string) => void; onUsta: (v: number) => void;
  after: number; delta: number; maxDelta: number; isWinner: boolean;
}) {
  return (
    <div className="rounded p-4" style={{ background: "#0d0d0d", border: `1px solid ${isWinner ? "#CCFF00" : "#222"}` }}>
      <div className="flex items-center mb-3">
        <span className="text-[10px] tracking-[0.12em] uppercase" style={{ color: "#555", fontFamily: "var(--font-mono), monospace" }}>
          {label}
        </span>
        {isWinner && (
          <span className="ml-auto text-[10px] px-1.5 py-0.5 rounded font-semibold"
            style={{ background: "#CCFF00", color: "#000", fontFamily: "var(--font-mono), monospace" }}>WIN</span>
        )}
      </div>
      <input type="text" value={name} onChange={(e) => onName(e.target.value)} placeholder="Player name"
        className="w-full rounded px-3 py-2 text-sm mb-2 outline-none"
        style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#e0e0e0" }}
        onFocus={(e) => (e.currentTarget.style.borderColor = "#CCFF00")}
        onBlur={(e) => (e.currentTarget.style.borderColor = "#2a2a2a")} />
      <input type="number" value={usta} onChange={(e) => onUsta(Number(e.target.value))}
        min={USTA_MIN} max={USTA_MAX} step={USTA_STEP}
        className="w-full rounded px-3 py-2 text-sm outline-none"
        style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}
        onFocus={(e) => (e.currentTarget.style.borderColor = "#CCFF00")}
        onBlur={(e) => (e.currentTarget.style.borderColor = "#2a2a2a")} />
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl font-bold tabular-nums" style={{ fontFamily: "var(--font-mono), monospace", color: "#e0e0e0" }}>
          {after.toFixed(2)}
        </span>
        <span className="text-[11px]" style={{ color: "#444" }}>after</span>
      </div>
      <DeltaBar delta={delta} max={maxDelta} />
    </div>
  );
}

// ─── Formula block ───────────────────────────────────────────────────────────

function FormulaBlock({ step, title, formula, vars }: {
  step: string; title: string; formula: React.ReactNode;
  vars: { name: string; desc: React.ReactNode }[];
}) {
  return (
    <div className="rounded p-4" style={{ background: "#0a0a0a", border: "1px solid #1e1e1e", fontFamily: "var(--font-mono), monospace" }}>
      <div className="text-[9px] tracking-[0.18em] uppercase mb-2" style={{ color: "#3a3a3a" }}>{step} — {title}</div>
      <div className="text-sm leading-relaxed mb-3" style={{ color: "#CCFF00" }}>{formula}</div>
      <div className="pt-3 space-y-[5px] text-[11px]" style={{ borderTop: "1px solid #1a1a1a", color: "#555" }}>
        {vars.map(({ name, desc }) => (
          <div key={name} className="flex gap-3">
            <span className="w-8 shrink-0" style={{ color: "#888" }}>{name}</span>
            <span>{desc}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Set score input (reusable) ───────────────────────────────────────────────

function SetInputs({ sets, onUpdate, onAdd, onRemove, labelA, labelB }: {
  sets: SetScore[];
  onUpdate: (i: number, p: "a" | "b", v: number) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
  labelA: string;
  labelB: string;
}) {
  return (
    <div className="rounded p-3 space-y-2" style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: "var(--font-mono), monospace" }}>
      <div className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 text-[9px]" style={{ color: "#333" }}>
        <span /><span className="text-center">{labelA}</span><span /><span className="text-center">{labelB}</span><span />
      </div>
      {sets.map((s, i) => (
        <div key={i} className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 items-center">
          <span className="text-[9px]" style={{ color: "#444" }}>S{i + 1}</span>
          <input type="number" min={0} max={7} value={s.a} onChange={(e) => onUpdate(i, "a", Number(e.target.value))}
            className="w-full rounded px-2 py-1 text-sm text-center outline-none"
            style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00" }} />
          <span className="text-center text-xs" style={{ color: "#333" }}>—</span>
          <input type="number" min={0} max={7} value={s.b} onChange={(e) => onUpdate(i, "b", Number(e.target.value))}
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

// ─── Tournament tab ───────────────────────────────────────────────────────────

const INITIAL_PLAYERS: SimPlayer[] = [
  { id: "A", name: "Player A", usta: 3.5 },
  { id: "B", name: "Player B", usta: 3.5 },
  { id: "C", name: "Player C", usta: 3.5 },
  { id: "D", name: "Player D", usta: 3.5 },
  { id: "E", name: "Player E", usta: 3.5 },
];

function TournamentTab({ k }: { k: number }) {
  const [algo, setAlgo] = useState<Mode>("utr");
  const [players, setPlayers] = useState<SimPlayer[]>(INITIAL_PLAYERS);
  const [matches, setMatches] = useState<SimMatch[]>([]);

  const [fPA, setFPA] = useState("A");
  const [fPB, setFPB] = useState("B");
  const [fSets, setFSets] = useState<SetScore[]>([{ a: 6, b: 4 }]);

  const locked = matches.length > 0; // lock initial ratings once any match is logged

  const { elo, history } = useMemo(
    () => replayMatches(players, matches, k, algo),
    [players, matches, k, algo]
  );

  const standings = [...players].sort((a, b) => (elo[b.id] ?? 0) - (elo[a.id] ?? 0));

  function addMatch() {
    if (fPA === fPB) return;
    setMatches(prev => [...prev, { id: crypto.randomUUID(), pA: fPA, pB: fPB, sets: fSets }]);
    setFSets([{ a: 6, b: 4 }]);
  }

  function clearAll() {
    setMatches([]);
  }

  function scoreLabel(sets: SetScore[]) {
    return sets.map(s => `${s.a}-${s.b}`).join(", ");
  }

  function playerName(id: string) { return players.find(p => p.id === id)?.name ?? id; }
  function currentUsta(id: string) { return toUsta(elo[id] ?? toElo(players.find(p => p.id === id)?.usta ?? 3.5)); }

  return (
    <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">

      {/* ── Left: Players + Standings ────────────────────────────────────────── */}
      <div className="space-y-4">

        {/* Algorithm toggle */}
        <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-[9px] tracking-[0.18em] uppercase" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
              Algorithm  —  applies to all matches
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {([["utr", "UTR-style"], ["hybrid", "No Punishment"]] as [Mode, string][]).map(([id, label]) => (
              <button key={id} onClick={() => setAlgo(id)}
                className="py-2 rounded text-xs font-medium"
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  background: algo === id ? "#CCFF00" : "#161616",
                  color: algo === id ? "#000" : "#555",
                  border: `1px solid ${algo === id ? "#CCFF00" : "#222"}`,
                }}>
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Player roster */}
        <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-[9px] tracking-[0.18em] uppercase" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
              Players
            </p>
            {locked && (
              <span className="text-[9px] px-2 py-0.5 rounded" style={{ color: "#555", background: "#1a1a1a", border: "1px solid #222", fontFamily: "var(--font-mono), monospace" }}>
                starting ratings locked
              </span>
            )}
          </div>
          <div className="space-y-2">
            {/* header */}
            <div className="grid grid-cols-[1.5rem_1fr_4.5rem_4.5rem] gap-2 text-[9px] pb-1" style={{ color: "#333", fontFamily: "var(--font-mono), monospace", borderBottom: "1px solid #1a1a1a" }}>
              <span /><span>name</span>
              <span className="text-center">start</span>
              <span className="text-center">current</span>
            </div>
            {players.map(p => {
              const cur = currentUsta(p.id);
              const delta = cur - p.usta;
              return (
                <div key={p.id} className="grid grid-cols-[1.5rem_1fr_4.5rem_4.5rem] gap-2 items-center">
                  <span className="text-[10px]" style={{ color: "#555", fontFamily: "var(--font-mono), monospace" }}>{p.id}</span>
                  <input type="text" value={p.name}
                    onChange={(e) => setPlayers(prev => prev.map(pl => pl.id === p.id ? { ...pl, name: e.target.value } : pl))}
                    className="rounded px-2 py-1 text-sm outline-none"
                    style={{ background: "#0d0d0d", border: "1px solid #222", color: "#e0e0e0" }}
                    onFocus={(e) => (e.currentTarget.style.borderColor = "#CCFF00")}
                    onBlur={(e) => (e.currentTarget.style.borderColor = "#222")} />
                  {/* starting rating — editable only before first match */}
                  {locked ? (
                    <span className="text-center text-sm tabular-nums" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
                      {p.usta.toFixed(1)}
                    </span>
                  ) : (
                    <input type="number" value={p.usta}
                      onChange={(e) => setPlayers(prev => prev.map(pl => pl.id === p.id ? { ...pl, usta: Number(e.target.value) } : pl))}
                      min={USTA_MIN} max={USTA_MAX} step={USTA_STEP}
                      className="rounded px-2 py-1 text-sm outline-none text-center"
                      style={{ background: "#0d0d0d", border: "1px solid #222", color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}
                      onFocus={(e) => (e.currentTarget.style.borderColor = "#CCFF00")}
                      onBlur={(e) => (e.currentTarget.style.borderColor = "#222")} />
                  )}
                  {/* current rating */}
                  <div className="text-center">
                    <span className="text-sm tabular-nums font-semibold" style={{ color: "#e0e0e0", fontFamily: "var(--font-mono), monospace" }}>
                      {cur.toFixed(2)}
                    </span>
                    {locked && delta !== 0 && (
                      <span className="block text-[9px] tabular-nums" style={{ color: delta > 0 ? "#CCFF00" : "#ff4444" }}>
                        {delta > 0 ? "+" : ""}{delta.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Standings */}
        <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <p className="text-[9px] tracking-[0.18em] uppercase mb-3" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
            Standings
          </p>
          <div className="space-y-1">
            <div className="grid grid-cols-[1.5rem_1fr_4rem_3rem] gap-2 text-[9px] pb-2"
              style={{ color: "#333", fontFamily: "var(--font-mono), monospace", borderBottom: "1px solid #1a1a1a" }}>
              <span>#</span><span>player</span><span className="text-right">rating</span><span className="text-right">Δ</span>
            </div>
            {standings.map((p, i) => {
              const cur = toUsta(elo[p.id]);
              const delta = cur - p.usta;
              const mc = matches.filter(m => m.pA === p.id || m.pB === p.id).length;
              return (
                <div key={p.id} className="grid grid-cols-[1.5rem_1fr_4rem_3rem] gap-2 items-center py-1 text-[11px]"
                  style={{ fontFamily: "var(--font-mono), monospace", borderBottom: "1px solid #141414" }}>
                  <span style={{ color: i === 0 ? "#CCFF00" : "#444" }}>{i + 1}</span>
                  <div>
                    <span style={{ color: "#e0e0e0" }}>{p.name}</span>
                    <span className="ml-2 text-[9px]" style={{ color: "#333" }}>{mc}m</span>
                  </div>
                  <span className="text-right tabular-nums font-semibold" style={{ color: "#e0e0e0" }}>{cur.toFixed(2)}</span>
                  <span className="text-right tabular-nums" style={{ color: delta > 0 ? "#CCFF00" : delta < 0 ? "#ff4444" : "#444" }}>
                    {delta > 0 ? "+" : ""}{delta.toFixed(2)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Right: Add match + history ──────────────────────────────────────── */}
      <div className="space-y-4">

        {/* Add match form */}
        <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <p className="text-[9px] tracking-[0.18em] uppercase mb-3" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
            Add Match
          </p>

          {/* Player selects — show current ratings */}
          <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center mb-3">
            <div>
              <select value={fPA} onChange={(e) => setFPA(e.target.value)}
                className="w-full rounded px-2 py-2 text-sm outline-none"
                style={{ background: "#0d0d0d", border: "1px solid #2a2a2a", color: "#e0e0e0", fontFamily: "var(--font-mono), monospace" }}>
                {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="text-center text-[10px] mt-1 tabular-nums" style={{ color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}>
                {currentUsta(fPA).toFixed(2)}
              </div>
            </div>
            <span className="text-center text-xs pb-5" style={{ color: "#444" }}>vs</span>
            <div>
              <select value={fPB} onChange={(e) => setFPB(e.target.value)}
                className="w-full rounded px-2 py-2 text-sm outline-none"
                style={{ background: "#0d0d0d", border: "1px solid #2a2a2a", color: "#e0e0e0", fontFamily: "var(--font-mono), monospace" }}>
                {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="text-center text-[10px] mt-1 tabular-nums" style={{ color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}>
                {currentUsta(fPB).toFixed(2)}
              </div>
            </div>
          </div>

          <div className="mb-3">
            <SetInputs
              sets={fSets}
              onUpdate={(i, p, v) => setFSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s))}
              onAdd={() => setFSets(prev => [...prev, { a: 6, b: 3 }])}
              onRemove={(i) => setFSets(prev => prev.filter((_, idx) => idx !== i))}
              labelA={playerName(fPA)}
              labelB={playerName(fPB)}
            />
          </div>

          <button onClick={addMatch} disabled={fPA === fPB}
            className="w-full py-2 rounded text-xs font-semibold"
            style={{
              fontFamily: "var(--font-mono), monospace",
              background: fPA === fPB ? "#1a1a1a" : "#CCFF00",
              color: fPA === fPB ? "#333" : "#000",
            }}>
            Add Match
          </button>
          {fPA === fPB && (
            <p className="text-[10px] mt-1 text-center" style={{ color: "#555" }}>select two different players</p>
          )}
        </div>

        {/* Match history */}
        <div className="rounded-lg p-4" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
          <div className="flex items-center justify-between mb-3">
            <p className="text-[9px] tracking-[0.18em] uppercase" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
              Match History
            </p>
            {matches.length > 0 && (
              <button onClick={clearAll} className="text-[9px] px-2 py-0.5 rounded"
                style={{ fontFamily: "var(--font-mono), monospace", background: "#1a1a1a", color: "#555", border: "1px solid #2a2a2a" }}>
                clear all
              </button>
            )}
          </div>

          {matches.length === 0 ? (
            <p className="text-[11px] text-center py-6" style={{ color: "#333", fontFamily: "var(--font-mono), monospace" }}>
              no matches yet
            </p>
          ) : (
            <div className="space-y-2">
              {[...history].reverse().map((h, ri) => {
                const idx = history.length - 1 - ri;
                const pA = players.find(p => p.id === h.match.pA)!;
                const pB = players.find(p => p.id === h.match.pB)!;
                const dA = h.deltaA / 100;
                const dB = h.deltaB / 100;
                const rA = toUsta(h.rA);
                const rB = toUsta(h.rB);
                return (
                  <div key={h.match.id} className="rounded p-3" style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: "var(--font-mono), monospace" }}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[9px]" style={{ color: "#444" }}>#{idx + 1}</span>
                      <span className="text-[10px]" style={{ color: "#555" }}>{scoreLabel(h.match.sets)}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <div style={{ color: "#e0e0e0" }}>{pA.name}</div>
                        <div className="tabular-nums text-[10px]" style={{ color: "#555" }}>{rA.toFixed(2)} →{" "}
                          <span style={{ color: dA > 0 ? "#CCFF00" : "#ff4444" }}>{(rA + dA).toFixed(2)}</span>
                        </div>
                      </div>
                      <div className="text-right">
                        <div style={{ color: "#e0e0e0" }}>{pB.name}</div>
                        <div className="tabular-nums text-[10px]" style={{ color: "#555" }}>{rB.toFixed(2)} →{" "}
                          <span style={{ color: dB > 0 ? "#CCFF00" : "#ff4444" }}>{(rB + dB).toFixed(2)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function EloDashboard() {
  const [mode, setMode] = useState<Mode>("utr");
  const [tab, setTab] = useState<"single" | "tournament">("single");
  const [nameA, setNameA] = useState("Player A");
  const [nameB, setNameB] = useState("Player B");
  const [ustaA, setUstaA] = useState(3.5);
  const [ustaB, setUstaB] = useState(3.5);
  const [sets, setSets] = useState<SetScore[]>([{ a: 6, b: 4 }, { a: 6, b: 3 }]);
  const [k, setK] = useState(32);

  const computed = useMemo(() => {
    const totals = totalGames(sets);
    const { sa: saH, win, gRatio } = sHybrid(totals.a, totals.b);
    const saU = sUTR(totals.a, totals.b);
    const rawU = calcResult(toElo(ustaA), toElo(ustaB), k, saU);
    const rawH = calcResult(toElo(ustaA), toElo(ustaB), k, saH);
    return {
      utr:    { sa: saU, newUstaA: toUsta(rawU.newA), newUstaB: toUsta(rawU.newB), deltaA: rawU.deltaA / 100, deltaB: rawU.deltaB / 100, ea: rawU.ea },
      hybrid: { sa: saH, newUstaA: toUsta(rawH.newA), newUstaB: toUsta(rawH.newB), deltaA: rawH.deltaA / 100, deltaB: rawH.deltaB / 100, ea: rawH.ea },
      totals, win, gRatio,
    };
  }, [ustaA, ustaB, k, sets]);

  const r = mode === "utr" ? computed.utr : computed.hybrid;
  const maxUstaDelta = k / 100;

  function updateSet(i: number, p: "a" | "b", v: number) {
    setSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s));
  }

  const TABS = [
    { id: "single" as const,     label: "Single Match" },
    { id: "tournament" as const, label: "Tournament" },
  ];

  const ALGO_TABS: { id: Mode; label: string }[] = [
    { id: "utr",    label: "UTR-style" },
    { id: "hybrid", label: "No Punishment" },
  ];

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>

      {/* Header */}
      <header className="flex items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}>
          ELO DASHBOARD
        </h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <div className="flex items-center gap-3 ml-auto">
          <span className="text-xs" style={{ color: "#555", fontFamily: "var(--font-mono), monospace" }}>K</span>
          <input type="range" min={10} max={40} step={1} value={k} onChange={(e) => setK(Number(e.target.value))}
            style={{ width: "80px" }} />
          <span className="text-xs tabular-nums w-4" style={{ color: "#CCFF00", fontFamily: "var(--font-mono), monospace" }}>{k}</span>
        </div>
      </header>

      {/* Tab bar */}
      <div className="flex gap-0 px-5" style={{ borderBottom: "1px solid #1a1a1a" }}>
        {TABS.map(({ id, label }) => (
          <button key={id} onClick={() => setTab(id)}
            className="px-4 py-3 text-xs font-medium transition-colors"
            style={{
              fontFamily: "var(--font-mono), monospace",
              color: tab === id ? "#CCFF00" : "#444",
              borderBottom: `2px solid ${tab === id ? "#CCFF00" : "transparent"}`,
              background: "transparent",
              marginBottom: "-1px",
            }}>
            {label}
          </button>
        ))}

        {/* Algorithm toggle — only shown on single match tab */}
        {tab === "single" && (
          <div className="ml-auto flex items-center gap-1 py-2">
            {ALGO_TABS.map(({ id, label }) => (
              <button key={id} onClick={() => setMode(id)}
                className="px-3 py-1 rounded text-[10px]"
                style={{
                  fontFamily: "var(--font-mono), monospace",
                  background: mode === id ? "#CCFF00" : "#161616",
                  color: mode === id ? "#000" : "#444",
                  border: `1px solid ${mode === id ? "#CCFF00" : "#222"}`,
                }}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Tournament tab ─────────────────────────────────────────────────── */}
      {tab === "tournament" && <TournamentTab k={k} />}

      {/* ── Single match tab ───────────────────────────────────────────────── */}
      {tab !== "tournament" && (
        <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">

          {/* Panel 1: Match Simulator */}
          <section className="rounded-lg p-5" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
              <p className="text-[9px] tracking-[0.18em] uppercase mb-1" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
                01 / Match Simulator
              </p>
              <h2 className="text-sm font-semibold mb-4" style={{ color: "#e0e0e0" }}>Rate a Match</h2>

              <div className="space-y-3 mb-5">
                <PlayerCard label="Player A" name={nameA} usta={ustaA} onName={setNameA} onUsta={setUstaA}
                  after={r.newUstaA} delta={r.deltaA} maxDelta={maxUstaDelta} isWinner={r.sa > 0.5} />
                <PlayerCard label="Player B" name={nameB} usta={ustaB} onName={setNameB} onUsta={setUstaB}
                  after={r.newUstaB} delta={r.deltaB} maxDelta={maxUstaDelta} isWinner={r.sa < 0.5} />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[9px] tracking-[0.12em] uppercase" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>Score</p>
                  <button onClick={() => setSets(prev => [...prev, { a: 6, b: 3 }])} disabled={sets.length >= 3}
                    className="text-[9px] px-2 py-0.5 rounded"
                    style={{ fontFamily: "var(--font-mono), monospace", background: "#1a1a1a", color: sets.length >= 3 ? "#333" : "#888", border: "1px solid #2a2a2a" }}>
                    + set
                  </button>
                </div>
                <div className="rounded p-3 space-y-2" style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: "var(--font-mono), monospace" }}>
                  <div className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 text-[9px] mb-1" style={{ color: "#333" }}>
                    <span /><span className="text-center">{nameA || "A"}</span><span /><span className="text-center">{nameB || "B"}</span><span />
                  </div>
                  {sets.map((s, i) => (
                    <div key={i} className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 items-center">
                      <span className="text-[9px]" style={{ color: "#444" }}>S{i + 1}</span>
                      <input type="number" min={0} max={7} value={s.a} onChange={(e) => updateSet(i, "a", Number(e.target.value))}
                        className="w-full rounded px-2 py-1 text-sm text-center outline-none"
                        style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00" }} />
                      <span className="text-center text-xs" style={{ color: "#333" }}>—</span>
                      <input type="number" min={0} max={7} value={s.b} onChange={(e) => updateSet(i, "b", Number(e.target.value))}
                        className="w-full rounded px-2 py-1 text-sm text-center outline-none"
                        style={{ background: "#141414", border: "1px solid #2a2a2a", color: "#CCFF00" }} />
                      <button onClick={() => setSets(prev => prev.filter((_, idx) => idx !== i))} disabled={sets.length <= 1}
                        className="text-[10px] text-center" style={{ color: sets.length <= 1 ? "#222" : "#555" }}>×</button>
                    </div>
                  ))}
                  <div className="grid grid-cols-[2rem_1fr_1rem_1fr_1.5rem] gap-1 items-center text-[10px] pt-2 mt-1" style={{ borderTop: "1px solid #1a1a1a" }}>
                    <span style={{ color: "#333" }}>tot</span>
                    <span className="text-center tabular-nums" style={{ color: "#e0e0e0" }}>{computed.totals.a}</span>
                    <span />
                    <span className="text-center tabular-nums" style={{ color: "#e0e0e0" }}>{computed.totals.b}</span>
                    <span />
                  </div>
                  <div className="pt-2 mt-1 space-y-1 text-[10px]" style={{ borderTop: "1px solid #1a1a1a" }}>
                    {mode === "hybrid" && (
                      <>
                        <div className="flex justify-between">
                          <span style={{ color: "#444" }}>win indicator</span>
                          <span style={{ color: "#e0e0e0" }}>{computed.win.toFixed(1)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span style={{ color: "#444" }}>games ratio</span>
                          <span style={{ color: "#e0e0e0" }}>{computed.gRatio.toFixed(3)}</span>
                        </div>
                      </>
                    )}
                    <div className="flex justify-between" style={mode === "hybrid" ? { borderTop: "1px solid #1a1a1a", paddingTop: 4 } : {}}>
                      <span style={{ color: "#444" }}>S({nameA || "A"})</span>
                      <span style={{ color: "#CCFF00" }}>{r.sa.toFixed(3)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span style={{ color: "#444" }}>E({nameA || "A"})</span>
                      <span style={{ color: "#e0e0e0" }}>{r.ea.toFixed(3)}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

          {/* Panel 2: Formula Reference */}
          <section className="rounded-lg p-5" style={{ background: "#111", border: "1px solid #1e1e1e" }}>
            <p className="text-[9px] tracking-[0.18em] uppercase mb-1" style={{ color: "#444", fontFamily: "var(--font-mono), monospace" }}>
              03 / Formula Reference
            </p>
            <h2 className="text-sm font-semibold mb-4" style={{ color: "#e0e0e0" }}>Elo Mathematics</h2>
            <div className="space-y-3">
              <FormulaBlock step="Mapping" title="USTA → Internal Elo" formula={<>Elo{"  "}= USTA × 100</>}
                vars={[
                  { name: "1.0", desc: <span style={{ color: "#e0e0e0" }}>→ 100</span> },
                  { name: "3.5", desc: <span style={{ color: "#e0e0e0" }}>→ 350</span> },
                  { name: "7.0", desc: <span style={{ color: "#e0e0e0" }}>→ 700</span> },
                  { name: "disp", desc: "Elo / 100 to show as USTA" },
                ]} />
              <FormulaBlock step="Step 1" title="Expected Score"
                formula={<>E{"  "}= 1 / (1 + 10<sup style={{ fontSize: "0.7em" }}>((Rb − Ra) / 400)</sup>)</>}
                vars={[
                  { name: "E",   desc: "probability the player wins" },
                  { name: "Ra",  desc: "player A's internal Elo" },
                  { name: "Rb",  desc: "player B's internal Elo" },
                  { name: "400", desc: "scaling constant" },
                ]} />
              {mode === "utr" ? (
                <FormulaBlock step="Step 2a" title="Score  —  UTR style" formula={<>S{"  "}= games_won / total_games</>}
                  vars={[
                    { name: "S",  desc: "ranges 0–1 continuously" },
                    { name: "⚠", desc: <span style={{ color: "#ff8800" }}>winner can lose points if S {"<"} E</span> },
                    { name: "∑",  desc: "Sa + Sb = 1  →  zero-sum ✓" },
                  ]} />
              ) : (
                <FormulaBlock step="Step 2b" title="Score  —  No Punishment" formula={<>S{"  "}= 0.5 × W + 0.5 × (games_won / total)</>}
                  vars={[
                    { name: "W",   desc: "win indicator  (1 win / 0 loss)" },
                    { name: "0.5", desc: "equal weight to win and margin" },
                    { name: "✓",   desc: <span style={{ color: "#CCFF00" }}>winner always gains points</span> },
                    { name: "∑",   desc: "Sa + Sb = 1  →  zero-sum ✓" },
                  ]} />
              )}
              <FormulaBlock step="Step 3" title="New Rating" formula={<>R&apos;{"  "}= R + K × (S − E)</>}
                vars={[
                  { name: "R'", desc: "updated internal Elo" },
                  { name: "R",  desc: "current internal Elo" },
                  { name: "K",  desc: <><span style={{ color: "#CCFF00" }}>{k}</span>{"  "}(USTA Δ max ±<span style={{ color: "#CCFF00" }}>{(k / 100).toFixed(2)}</span>)</> },
                  { name: "S",  desc: "actual score (from step 2)" },
                  { name: "E",  desc: "expected score (from step 1)" },
                ]} />
            </div>
          </section>

        </div>
      )}
    </main>
  );
}
