"use client";

import { useState, useMemo } from "react";
import Link from "next/link";

// ─── USTA ↔ Elo ──────────────────────────────────────────────────────────────

const USTA_MIN = 1.0;
const USTA_MAX = 7.0;
const USTA_STEP = 0.5;
const toElo = (u: number) => u * 100;
const toUsta = (e: number) => Math.round(e) / 100;

// ─── Math ────────────────────────────────────────────────────────────────────

function expectedScore(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / 400));
}

// Gradient blends NP → UTR linearly over a 0–130 Elo gap (0 → 1.3 USTA levels).
// Equal players → pure NP (winner never loses points). ≥1.3-level gap → pure UTR
// (margin-of-victory matters; close win over a much lower rated opponent can cost points).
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

// K_eff per player — more matches played → slower to move (rating stabilises)
const effK = (baseK: number, n: number, H: number) => baseK / (1 + n / H);

// ─── App-determined config ─────────────────────────────────────────────────────
// In Korta these are server/remote-config values, NOT user-tunable. The dashboard
// reads them the same way the app would. Change them here to mirror a config change.
const APP_BASE_K = 32; // base K-factor (rating volatility)
const APP_H = 10;      // K half-life in matches — step halves by 10 matches; also the trustworthy/veteran threshold

// ─── Confidence (signup) — L1 + L3 ─────────────────────────────────────────────
// Two-option signup: "sure" (knows level / has proof) vs "quiz" (took the quiz,
// loose starting number).
//
// L1 — confidence seeds where you sit on the K-decay curve. A "sure" player is
// treated as already-calibrated (effective experience offset = H → starts at
// baseK/2, stable). A "quiz" player starts at offset 0 (full K, volatile). This
// is the ONLY effect on the rating point-swing, and it flows through the existing
// min() K_match, so zero-sum is preserved exactly.
//
// L3 — confidence ALSO seeds a separate uncertainty band (in USTA levels) that
// decays with matches played. It never changes how much the rating moves; it only
// drives display (calibrating badge, fuzzy label width) and the pre-match range.

type Confidence = "sure" | "quiz";

// Effective experience for the K-decay curve. "sure" gets a head-start so it behaves
// like an established player — but that head-start FADES with matches and is gone by
// ~2H, so after enough real matches it no longer matters whether they were sure or
// took the quiz. Re-measuring (#4) rewinds the clock (and so revives the head-start).
function effExp(p: { confidence?: Confidence; remeasureAtN?: number } | undefined, nBefore: number, H: number) {
  const since = Math.max(0, nBefore - (p?.remeasureAtN ?? 0));
  const fade = Math.max(0, 1 - since / (2 * H));
  const boost = ((p?.confidence ?? "quiz") === "sure" ? H : 0) * fade;
  return since + boost;
}

const RD_FLOOR = 0.1;       // floor uncertainty (USTA levels) once well-calibrated
const RD_SURE = 0.2;        // starting uncertainty for "sure"
const RD_QUIZ = 0.6;        // starting uncertainty for "quiz"

// Uncertainty band in USTA levels — decays toward RD_FLOOR as the player logs matches.
function uncertaintyUsta(p: { confidence?: Confidence; remeasureAtN?: number } | undefined, nBefore: number, H: number) {
  const rd0 = (p?.confidence ?? "quiz") === "sure" ? RD_SURE : RD_QUIZ;
  const since = Math.max(0, nBefore - (p?.remeasureAtN ?? 0));
  return RD_FLOOR + (rd0 - RD_FLOOR) / (1 + since / H);
}

// 0 (fully calibrated) → 1 (max uncertain). Drives the width of the #8 range band.
function calibFraction(uUsta: number) {
  return Math.min(Math.max((uUsta - RD_FLOOR) / (RD_QUIZ - RD_FLOOR), 0), 1);
}

// ─── Confirmation status — #3 (Korta confirmation flow) ────────────────────────
// Skill is binary: a match either counts at FULL weight or not at all. No partial
// down-weighting — that keeps the skill number purely about results.
//   confirmed → opponent confirmed the score          → counts
//   auto      → opponent didn't respond within 24h     → counts (logged)
//   disputed  → no agreement on the score              → does NOT count
type MatchStatus = "confirmed" | "auto" | "disputed";
const STATUS_LABEL: Record<MatchStatus, string> = {
  confirmed: "confirmed",
  auto: "auto (24h)",
  disputed: "disputed — won't count",
};
const STATUS_ORDER: MatchStatus[] = ["confirmed", "auto", "disputed"];
const statusCounts = (s?: MatchStatus) => (s ?? "confirmed") !== "disputed";

// ─── Opponent diversity — #7 ───────────────────────────────────────────────────
// Playing the same few people over and over makes ratings spin in circles. We
// reduce K_match when a player's recent opponents lack variety. Factor is the min
// across participants (single scalar → zero-sum preserved).
const DIVERSITY_WINDOW = 20; // recent matches considered
const DIVERSITY_TARGET = 8;  // distinct opponents for full weight
const DIVERSITY_FLOOR = 0.5; // never drop below half weight
function diversityFactor(recentOpps: string[]) {
  if (recentOpps.length < 5) return 1; // too little history to judge — don't penalise
  const distinct = new Set(recentOpps).size;
  return Math.min(1, Math.max(DIVERSITY_FLOOR, distinct / DIVERSITY_TARGET));
}

// ─── Fuzzy level labels — #2 ───────────────────────────────────────────────────
// Internal score stays exact; humans see "3.5-high" / "3.5–4.0".
function ustaLabel(usta: number) {
  // NTRP number is the CENTRE of its sub-band, not the floor:
  //   X.X-low ≈ X.X − 0.10,  X.X-mid = X.X,  X.X-high ≈ X.X + 0.10.
  // Round to nearest 0.5, then carve ±0.25 around it into thirds.
  const base = Math.round(usta * 2) / 2;
  const delta = usta - base;
  if (delta < -1 / 12) return `${base.toFixed(1)}-low`;
  if (delta > 1 / 12) return `${base.toFixed(1)}-high`;
  return `${base.toFixed(1)}`;
}

// ─── Types & helpers ─────────────────────────────────────────────────────────

type SetScore = { a: number; b: number };
type Player = { id: string; name: string; usta: number; confidence?: Confidence; remeasureAtN?: number };
type Match = { id: string; teamA: string[]; teamB: string[]; sets: SetScore[]; status?: MatchStatus };

function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
}
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const scoreLabel = (sets: SetScore[]) => sets.map(s => `${s.a}-${s.b}`).join(", ");

// ─── Replay engine ───────────────────────────────────────────────────────────
// Single source of truth — used by every tab. Zero-sum preserved because match K
// is a single scalar (min of all players' K_eff), and team deltas are symmetric.

type ReplayStep = {
  match: Match;
  before: Record<string, number>; // elo of every participant BEFORE the match
  nBefore: Record<string, number>;
  kEffBefore: Record<string, number>;
  kMatch: number;
  kRaw: number;       // min(kEff) before diversity scaling
  counted: boolean;   // false → disputed/no-agreement, excluded from skill
  divFactor: number;  // diversity multiplier applied
  sa: number; ea: number;
  eloA: number; eloB: number;
  deltaPerA: number; deltaPerB: number; // per-player delta within each team
};

function replay(players: Player[], matches: Match[], baseK: number, H: number) {
  const elo: Record<string, number> = {};
  const n: Record<string, number> = {};
  const recentOpps: Record<string, string[]> = {}; // last DIVERSITY_WINDOW opponent ids
  const pmap = new Map(players.map(p => [p.id, p]));
  players.forEach(p => { elo[p.id] = toElo(p.usta); n[p.id] = 0; recentOpps[p.id] = []; });

  const pushOpps = (id: string, opps: string[]) => {
    const arr = (recentOpps[id] ??= []);
    arr.push(...opps);
    if (arr.length > DIVERSITY_WINDOW) arr.splice(0, arr.length - DIVERSITY_WINDOW);
  };

  const history: ReplayStep[] = matches.map(m => {
    const eloA = avg(m.teamA.map(id => elo[id] ?? 0));
    const eloB = avg(m.teamB.map(id => elo[id] ?? 0));
    const totals = totalGames(m.sets);
    const sa = sGradient(totals.a, totals.b, eloA, eloB);
    const ea = expectedScore(eloA, eloB);

    const ids = [...m.teamA, ...m.teamB];
    const kEffBefore: Record<string, number> = {};
    const before: Record<string, number> = {};
    const nBefore: Record<string, number> = {};
    ids.forEach(id => {
      before[id] = elo[id];
      nBefore[id] = n[id] ?? 0;
      // L1: confidence + re-measure seed effective experience on the K-decay curve.
      kEffBefore[id] = effK(baseK, effExp(pmap.get(id), n[id] ?? 0, H), H);
    });

    const counted = statusCounts(m.status);
    const kRaw = Math.min(...ids.map(id => kEffBefore[id]));
    const divFactor = counted ? Math.min(...ids.map(id => diversityFactor(recentOpps[id] ?? []))) : 1;
    const kMatch = counted ? kRaw * divFactor : 0; // single scalar → zero-sum preserved
    const teamDelta = kMatch * (sa - ea);
    const deltaPerA = teamDelta / m.teamA.length;
    const deltaPerB = -teamDelta / m.teamB.length;

    // Disputed/no-agreement matches don't touch skill at all: no delta, no
    // experience, and they don't count toward opponent-diversity history.
    if (counted) {
      m.teamA.forEach(id => { elo[id] += deltaPerA; n[id]++; });
      m.teamB.forEach(id => { elo[id] += deltaPerB; n[id]++; });
      m.teamA.forEach(id => pushOpps(id, m.teamB));
      m.teamB.forEach(id => pushOpps(id, m.teamA));
    }

    return { match: m, before, nBefore, kEffBefore, kMatch, kRaw, counted, divFactor, sa, ea, eloA, eloB, deltaPerA, deltaPerB };
  });

  return { elo, n, history };
}

// ─── Shared UI ───────────────────────────────────────────────────────────────

const MONO = "var(--font-mono), monospace";

function DeltaBar({ delta, max }: { delta: number; max: number }) {
  const pct = Math.min(Math.abs(delta) / Math.max(max, 0.001), 1) * 100;
  const pos = delta >= 0;
  return (
    <div className="flex items-center gap-2 mt-2">
      <div className="flex-1 h-[3px] rounded-full" style={{ background: "#1e1e1e" }}>
        <div className="h-full rounded-full transition-all duration-200"
          style={{ width: `${pct}%`, background: pos ? "#CCFF00" : "#ff4444" }} />
      </div>
      <span className="text-xs tabular-nums w-14 text-right"
        style={{ fontFamily: MONO, color: pos ? "#CCFF00" : "#ff4444" }}>
        {pos ? "+" : ""}{delta.toFixed(2)}
      </span>
    </div>
  );
}

function SetInputs({ sets, onUpdate, onAdd, onRemove, labelA, labelB }: {
  sets: SetScore[];
  onUpdate: (i: number, p: "a" | "b", v: number) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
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

function NameUstaInputs({ name, usta, onName, onUsta, locked, placeholder }: {
  name: string; usta: number;
  onName: (v: string) => void; onUsta: (v: number) => void;
  locked?: boolean; placeholder?: string;
}) {
  return (
    <div className="flex gap-2">
      <input type="text" value={name} onChange={e => onName(e.target.value)}
        placeholder={placeholder}
        className="flex-1 rounded px-2 py-1 text-sm outline-none"
        style={{ background: "#0d0d0d", border: "1px solid #2a2a2a", color: "#e0e0e0" }}
        onFocus={e => (e.currentTarget.style.borderColor = "#CCFF00")}
        onBlur={e => (e.currentTarget.style.borderColor = "#2a2a2a")} />
      {locked ? (
        <span className="w-20 rounded px-2 py-1 text-sm text-center tabular-nums"
          style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", color: "#444", fontFamily: MONO }}>
          {usta.toFixed(1)}
        </span>
      ) : (
        <input type="number" value={usta} onChange={e => onUsta(Number(e.target.value))}
          min={USTA_MIN} max={USTA_MAX} step={USTA_STEP}
          className="w-20 rounded px-2 py-1 text-sm text-center outline-none"
          style={{ background: "#0d0d0d", border: "1px solid #2a2a2a", color: "#CCFF00", fontFamily: MONO }}
          onFocus={e => (e.currentTarget.style.borderColor = "#CCFF00")}
          onBlur={e => (e.currentTarget.style.borderColor = "#2a2a2a")} />
      )}
    </div>
  );
}

// Two-option signup toggle: Sure / Quiz. Locked once history exists (starting
// confidence is part of the starting rating).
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

// Small "calibrating ±x" pill driven by the L3 uncertainty band.
function CalibBadge({ uUsta }: { uUsta: number }) {
  const calibrating = uUsta > RD_FLOOR + 0.05;
  if (!calibrating) return null;
  return (
    <span className="text-[8px] px-1.5 py-0.5 rounded"
      style={{ background: "#2a2410", color: "#ffaa00", border: "1px solid #5a4a1a", fontFamily: MONO }}>
      calibrating ±{uUsta.toFixed(2)}
    </span>
  );
}

function StatusSelect({ value, onChange }: { value: MatchStatus; onChange: (v: MatchStatus) => void }) {
  const disputed = value === "disputed";
  return (
    <div className="flex items-center gap-2">
      <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>status</span>
      <select value={value} onChange={e => onChange(e.target.value as MatchStatus)}
        className="flex-1 rounded px-2 py-1 text-[10px] outline-none"
        style={{ background: "#0d0d0d", border: `1px solid ${disputed ? "#5a1a1a" : "#1e1e1e"}`,
          color: disputed ? "#ff6666" : "#e0e0e0", fontFamily: MONO }}>
        {STATUS_ORDER.map(s => (
          <option key={s} value={s}>{STATUS_LABEL[s]}</option>
        ))}
      </select>
    </div>
  );
}

// ─── Singles Tab ─────────────────────────────────────────────────────────────

function SinglesTab({ baseK, H }: { baseK: number; H: number }) {
  const [players, setPlayers] = useState<Player[]>([
    { id: "a", name: "Player A", usta: 3.5, confidence: "quiz" },
    { id: "b", name: "Player B", usta: 3.5, confidence: "sure" },
  ]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [draftSets, setDraftSets] = useState<SetScore[]>([{ a: 6, b: 4 }]);
  const [draftStatus, setDraftStatus] = useState<MatchStatus>("confirmed");

  const locked = matches.length > 0;

  const { elo, n, history } = useMemo(
    () => replay(players, matches, baseK, H),
    [players, matches, baseK, H]
  );

  // Preview what the NEXT match would do with current inputs
  const preview = useMemo(() => {
    const pa = players[0], pb = players[1];
    const ra = elo[pa.id] ?? toElo(pa.usta);
    const rb = elo[pb.id] ?? toElo(pb.usta);
    const totals = totalGames(draftSets);
    const sa = sGradient(totals.a, totals.b, ra, rb);
    const ea = expectedScore(ra, rb);
    const ke = [
      effK(baseK, effExp(pa, n[pa.id] ?? 0, H), H),
      effK(baseK, effExp(pb, n[pb.id] ?? 0, H), H),
    ];
    const counted = statusCounts(draftStatus);
    const kMatch = counted ? Math.min(...ke) : 0;
    const teamDelta = kMatch * (sa - ea);
    // L3 uncertainty bands → drive the #8 outcome range
    const uA = uncertaintyUsta(pa, n[pa.id] ?? 0, H);
    const uB = uncertaintyUsta(pb, n[pb.id] ?? 0, H);
    // "If you win / if you lose" using representative decisive scores (12-6 / 6-12)
    const dWin = kMatch * (sGradient(12, 6, ra, rb) - ea) / 100;
    const dLoss = kMatch * (sGradient(6, 12, ra, rb) - ea) / 100;
    return {
      ra, rb, sa, ea, kMatch, kEffA: ke[0], kEffB: ke[1], counted,
      gw: gradientWeight(ra, rb),
      deltaA: teamDelta, deltaB: -teamDelta,
      afterA: toUsta(ra + teamDelta), afterB: toUsta(rb - teamDelta),
      uA, uB, dWin, dLoss,
      totals,
    };
  }, [players, draftSets, draftStatus, elo, n, baseK, H]);

  function logMatch() {
    setMatches(prev => [...prev, {
      id: crypto.randomUUID(),
      teamA: [players[0].id], teamB: [players[1].id],
      sets: draftSets, status: draftStatus,
    }]);
    setDraftSets([{ a: 6, b: 4 }]);
  }

  function clearHistory() { setMatches([]); }

  const updatePlayer = (i: number, patch: Partial<Player>) =>
    setPlayers(prev => prev.map((p, idx) => idx === i ? { ...p, ...patch } : p));

  const aWins = preview.sa > 0.5;
  const maxDelta = baseK / 100;

  return (
    <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">

      {/* Left: players + score input */}
      <div className="space-y-4">
        <SectionCard title="Players" right={locked && (
          <span className="text-[9px] px-2 py-0.5 rounded"
            style={{ color: "#555", background: "#1a1a1a", border: "1px solid #222", fontFamily: MONO }}>
            starting ratings locked
          </span>
        )}>
          {players.map((p, i) => {
            const isWinner = i === 0 ? aWins : !aWins;
            const curElo = elo[p.id] ?? toElo(p.usta);
            const afterElo = i === 0 ? curElo + preview.deltaA : curElo + preview.deltaB;
            const delta = (afterElo - curElo) / 100;
            const kEff = i === 0 ? preview.kEffA : preview.kEffB;
            const uUsta = i === 0 ? preview.uA : preview.uB;
            return (
              <div key={p.id} className="rounded p-3 mb-3 last:mb-0"
                style={{ background: "#0d0d0d", border: `1px solid ${isWinner ? "#CCFF00" : "#222"}` }}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[10px] tracking-[0.12em] uppercase"
                    style={{ color: "#555", fontFamily: MONO }}>Player {i === 0 ? "A" : "B"}</span>
                  <div className="flex items-center gap-2">
                    <CalibBadge uUsta={uUsta} />
                    <span className="text-[10px]" style={{ color: "#444", fontFamily: MONO }}>
                      n={n[p.id] ?? 0} · K<sub>eff</sub>≈{kEff.toFixed(1)}
                    </span>
                    {isWinner && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold"
                        style={{ background: "#CCFF00", color: "#000", fontFamily: MONO }}>WIN</span>
                    )}
                  </div>
                </div>
                <NameUstaInputs
                  name={p.name} usta={p.usta}
                  onName={v => updatePlayer(i, { name: v })}
                  onUsta={v => updatePlayer(i, { usta: v })}
                  locked={locked}
                />
                <div className="mt-2">
                  <ConfidenceToggle value={p.confidence ?? "quiz"}
                    onChange={v => updatePlayer(i, { confidence: v })} locked={locked} />
                </div>
                <div className="mt-3 flex items-baseline gap-2">
                  <span className="text-[11px]" style={{ color: "#555", fontFamily: MONO }}>{toUsta(curElo).toFixed(2)}</span>
                  <span style={{ color: "#333" }}>→</span>
                  <span className="text-xl font-bold tabular-nums" style={{ fontFamily: MONO, color: "#e0e0e0" }}>
                    {toUsta(afterElo).toFixed(2)}
                  </span>
                  <span className="text-[10px]" style={{ color: "#666", fontFamily: MONO }}>
                    ({ustaLabel(toUsta(afterElo))})
                  </span>
                </div>
                <DeltaBar delta={delta} max={maxDelta} />
              </div>
            );
          })}
        </SectionCard>

        {/* #8 — what happens before you play (Player A's perspective) */}
        <SectionCard title="Before You Play — Player A">
          {(() => {
            const winPct = preview.ea * 100;
            // widen the swing into a range when A is still calibrating
            const spread = 0.35 * calibFraction(preview.uA);
            const band = (d: number) =>
              spread < 0.02
                ? `${d >= 0 ? "+" : ""}${d.toFixed(2)}`
                : `${d >= 0 ? "+" : ""}${(d * (1 - spread)).toFixed(2)} to ${d >= 0 ? "+" : ""}${(d * (1 + spread)).toFixed(2)}`;
            return (
              <div className="space-y-3" style={{ fontFamily: MONO }}>
                <div>
                  <div className="flex justify-between text-[11px] mb-1">
                    <span style={{ color: "#444" }}>win probability</span>
                    <span style={{ color: "#CCFF00" }}>{winPct.toFixed(0)}%</span>
                  </div>
                  <div className="h-[6px] rounded-full" style={{ background: "#1e1e1e" }}>
                    <div className="h-full rounded-full" style={{ width: `${winPct}%`, background: "#CCFF00" }} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded p-2 text-center" style={{ background: "#0d0d0d", border: "1px solid #1c2a14" }}>
                    <div className="text-[9px]" style={{ color: "#444" }}>if you win</div>
                    <div className="text-sm" style={{ color: "#CCFF00" }}>{band(preview.dWin)}</div>
                  </div>
                  <div className="rounded p-2 text-center" style={{ background: "#0d0d0d", border: "1px solid #2a1414" }}>
                    <div className="text-[9px]" style={{ color: "#444" }}>if you lose</div>
                    <div className="text-sm" style={{ color: "#ff4444" }}>{band(preview.dLoss)}</div>
                  </div>
                </div>
                {spread >= 0.02 && (
                  <p className="text-[9px]" style={{ color: "#ffaa00" }}>
                    range is wide — Player A is still calibrating (±{preview.uA.toFixed(2)} levels)
                  </p>
                )}
              </div>
            );
          })()}
        </SectionCard>

        <SectionCard title="Score">
          <SetInputs
            sets={draftSets}
            onUpdate={(i, p, v) => setDraftSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s))}
            onAdd={() => setDraftSets(prev => [...prev, { a: 6, b: 3 }])}
            onRemove={i => setDraftSets(prev => prev.filter((_, idx) => idx !== i))}
            labelA={players[0].name} labelB={players[1].name}
          />

          <div className="mt-3">
            <StatusSelect value={draftStatus} onChange={setDraftStatus} />
          </div>

          <div className="mt-3 rounded p-3 text-[11px] space-y-1" style={{ background: "#0a0a0a", border: "1px solid #1a1a1a", fontFamily: MONO }}>
            <div className="flex justify-between"><span style={{ color: "#444" }}>gap</span>
              <span style={{ color: "#e0e0e0" }}>{(Math.abs(preview.ra - preview.rb) / 100).toFixed(2)} levels</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>blend w</span>
              <span style={{ color: preview.gw === 0 ? "#CCFF00" : preview.gw === 1 ? "#ff8800" : "#e0e0e0" }}>
                {preview.gw.toFixed(2)}
                <span style={{ color: "#555" }}> ({preview.gw === 0 ? "full NP" : preview.gw === 1 ? "full UTR" : `${((1 - preview.gw) * 100).toFixed(0)}% NP`})</span>
              </span></div>
            <div className="flex justify-between pt-1" style={{ borderTop: "1px solid #1a1a1a" }}>
              <span style={{ color: "#444" }}>S(A)</span>
              <span style={{ color: "#CCFF00" }}>{preview.sa.toFixed(3)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>E(A)</span>
              <span style={{ color: "#e0e0e0" }}>{preview.ea.toFixed(3)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>counts toward skill</span>
              <span style={{ color: preview.counted ? "#CCFF00" : "#ff6666" }}>{preview.counted ? "yes" : "no — disputed"}</span></div>
            <div className="flex justify-between pt-1" style={{ borderTop: "1px solid #1a1a1a" }}>
              <span style={{ color: "#444" }}>K<sub>match</sub> = min(K<sub>eff</sub>)</span>
              <span style={{ color: "#CCFF00" }}>{preview.kMatch.toFixed(1)}</span></div>
          </div>

          <button onClick={logMatch}
            className="w-full py-2 rounded text-xs font-semibold mt-3"
            style={{ fontFamily: MONO, background: "#CCFF00", color: "#000" }}>
            Log Match
          </button>
        </SectionCard>
      </div>

      {/* Right: history */}
      <div className="space-y-4">
        <SectionCard title={`Match History (${matches.length})`} right={matches.length > 0 && (
          <button onClick={clearHistory} className="text-[9px] px-2 py-0.5 rounded"
            style={{ fontFamily: MONO, background: "#1a1a1a", color: "#555", border: "1px solid #2a2a2a" }}>
            clear all
          </button>
        )}>
          {history.length === 0 ? (
            <p className="text-[11px] text-center py-6" style={{ color: "#333", fontFamily: MONO }}>
              no matches yet
            </p>
          ) : (
            <div className="space-y-2">
              {[...history].reverse().map((h, ri) => {
                const idx = history.length - 1 - ri;
                const pA = players.find(p => p.id === h.match.teamA[0])!;
                const pB = players.find(p => p.id === h.match.teamB[0])!;
                const dA = h.deltaPerA / 100, dB = h.deltaPerB / 100;
                const bA = toUsta(h.before[pA.id]), bB = toUsta(h.before[pB.id]);
                return (
                  <div key={h.match.id} className="rounded p-3"
                    style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: MONO }}>
                    <div className="flex items-center justify-between mb-2 text-[10px]">
                      <span style={{ color: "#444" }}>#{idx + 1}</span>
                      <span style={{ color: "#555" }}>{scoreLabel(h.match.sets)}</span>
                      <span style={{ color: "#666" }}>K={h.kMatch.toFixed(1)}</span>
                    </div>
                    {[
                      { p: pA, before: bA, d: dA },
                      { p: pB, before: bB, d: dB },
                    ].map(({ p, before, d }) => (
                      <div key={p.id} className="flex items-center gap-2 py-0.5 text-[11px]">
                        <span className="flex-1" style={{ color: "#e0e0e0" }}>{p.name}</span>
                        <span style={{ color: "#555" }}>{before.toFixed(2)}</span>
                        <span style={{ color: "#333" }}>→</span>
                        <span style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>{(before + d).toFixed(2)}</span>
                        <span className="w-14 text-right" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                          {d >= 0 ? "+" : ""}{d.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
    </div>
  );
}

// ─── Doubles Tab ─────────────────────────────────────────────────────────────

function DoublesTab({ baseK, H }: { baseK: number; H: number }) {
  const [players, setPlayers] = useState<Player[]>([
    { id: "a1", name: "A1", usta: 3.5, confidence: "sure" },
    { id: "a2", name: "A2", usta: 3.5, confidence: "sure" },
    { id: "b1", name: "B1", usta: 3.5, confidence: "sure" },
    { id: "b2", name: "B2", usta: 3.5, confidence: "sure" },
  ]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [draftSets, setDraftSets] = useState<SetScore[]>([{ a: 6, b: 4 }]);
  const [draftStatus, setDraftStatus] = useState<MatchStatus>("confirmed");

  const locked = matches.length > 0;

  const { elo, n, history } = useMemo(
    () => replay(players, matches, baseK, H),
    [players, matches, baseK, H]
  );

  const [a1, a2, b1, b2] = players;

  const preview = useMemo(() => {
    const ids = players.map(p => p.id);
    const elos = ids.map(id => elo[id] ?? toElo(players.find(p => p.id === id)!.usta));
    const ns = ids.map(id => n[id] ?? 0);
    const keffs = players.map((p, i) => effK(baseK, effExp(p, ns[i], H), H));
    const uncs = players.map((p, i) => uncertaintyUsta(p, ns[i], H));
    const eloA = (elos[0] + elos[1]) / 2;
    const eloB = (elos[2] + elos[3]) / 2;
    const totals = totalGames(draftSets);
    const sa = sGradient(totals.a, totals.b, eloA, eloB);
    const ea = expectedScore(eloA, eloB);
    const counted = statusCounts(draftStatus);
    const kMatch = counted ? Math.min(...keffs) : 0;
    const teamDelta = kMatch * (sa - ea);
    return {
      elos, keffs, uncs, eloA, eloB, sa, ea, kMatch, counted,
      gw: gradientWeight(eloA, eloB),
      deltaPerA: teamDelta / 2, deltaPerB: -teamDelta / 2,
    };
  }, [players, draftSets, draftStatus, elo, n, baseK, H]);

  function logMatch() {
    setMatches(prev => [...prev, {
      id: crypto.randomUUID(),
      teamA: [a1.id, a2.id], teamB: [b1.id, b2.id],
      sets: draftSets, status: draftStatus,
    }]);
    setDraftSets([{ a: 6, b: 4 }]);
  }

  const updatePlayer = (i: number, patch: Partial<Player>) =>
    setPlayers(prev => prev.map((p, idx) => idx === i ? { ...p, ...patch } : p));

  const aWins = preview.sa > 0.5;
  const maxDelta = baseK / 100 / 2;

  const renderTeam = (teamIdx: 0 | 1, isWinner: boolean) => {
    const indices = teamIdx === 0 ? [0, 1] : [2, 3];
    const label = teamIdx === 0 ? "Team A" : "Team B";
    const teamAvg = teamIdx === 0 ? preview.eloA : preview.eloB;
    const perDelta = teamIdx === 0 ? preview.deltaPerA : preview.deltaPerB;
    return (
      <div className="rounded p-4 space-y-3"
        style={{ background: "#0d0d0d", border: `1px solid ${isWinner ? "#CCFF00" : "#222"}` }}>
        <div className="flex items-center justify-between">
          <span className="text-[10px] tracking-[0.12em] uppercase" style={{ color: "#555", fontFamily: MONO }}>{label}</span>
          <div className="flex items-center gap-2">
            <span className="text-[10px]" style={{ color: "#444", fontFamily: MONO }}>
              avg {(teamAvg / 100).toFixed(2)}
            </span>
            {isWinner && (
              <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold"
                style={{ background: "#CCFF00", color: "#000", fontFamily: MONO }}>WIN</span>
            )}
          </div>
        </div>
        {indices.map(i => {
          const p = players[i];
          const curElo = preview.elos[i];
          const afterElo = curElo + perDelta;
          const d = (afterElo - curElo) / 100;
          return (
            <div key={p.id} className="rounded p-3" style={{ background: "#111", border: "1px solid #1a1a1a" }}>
              <NameUstaInputs
                name={p.name} usta={p.usta}
                onName={v => updatePlayer(i, { name: v })}
                onUsta={v => updatePlayer(i, { usta: v })}
                locked={locked}
              />
              <div className="mt-2">
                <ConfidenceToggle value={p.confidence ?? "quiz"}
                  onChange={v => updatePlayer(i, { confidence: v })} locked={locked} />
              </div>
              <div className="mt-2 flex items-center gap-2 text-[11px]" style={{ fontFamily: MONO }}>
                <span style={{ color: "#444" }}>{(curElo / 100).toFixed(2)}</span>
                <span style={{ color: "#333" }}>→</span>
                <span style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>{(afterElo / 100).toFixed(2)}</span>
                <CalibBadge uUsta={preview.uncs[i]} />
                <span className="ml-auto" style={{ color: "#555" }}>
                  n={n[p.id] ?? 0} · K<sub>eff</sub>≈{preview.keffs[i].toFixed(1)}
                </span>
              </div>
              <DeltaBar delta={d} max={maxDelta} />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-4">

      <div className="space-y-4">
        <SectionCard title="Doubles Match" right={locked && (
          <span className="text-[9px] px-2 py-0.5 rounded"
            style={{ color: "#555", background: "#1a1a1a", border: "1px solid #222", fontFamily: MONO }}>
            starting ratings locked
          </span>
        )}>
          <div className="space-y-3">
            {renderTeam(0, aWins)}
            <div className="text-center text-[10px]" style={{ color: "#333", fontFamily: MONO }}>vs</div>
            {renderTeam(1, !aWins)}
          </div>
        </SectionCard>

        <SectionCard title="Score">
          <SetInputs
            sets={draftSets}
            onUpdate={(i, p, v) => setDraftSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s))}
            onAdd={() => setDraftSets(prev => [...prev, { a: 6, b: 3 }])}
            onRemove={i => setDraftSets(prev => prev.filter((_, idx) => idx !== i))}
            labelA="Team A" labelB="Team B"
          />

          <div className="mt-3">
            <StatusSelect value={draftStatus} onChange={setDraftStatus} />
          </div>

          <div className="mt-3 rounded p-3 text-[11px] space-y-1" style={{ background: "#0a0a0a", border: "1px solid #1a1a1a", fontFamily: MONO }}>
            <div className="flex justify-between"><span style={{ color: "#444" }}>gap (avg)</span>
              <span style={{ color: "#e0e0e0" }}>{(Math.abs(preview.eloA - preview.eloB) / 100).toFixed(2)} levels</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>blend w</span>
              <span style={{ color: "#e0e0e0" }}>{preview.gw.toFixed(2)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>S(A)</span>
              <span style={{ color: "#CCFF00" }}>{preview.sa.toFixed(3)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>E(A)</span>
              <span style={{ color: "#e0e0e0" }}>{preview.ea.toFixed(3)}</span></div>
            <div className="flex justify-between"><span style={{ color: "#444" }}>counts toward skill</span>
              <span style={{ color: preview.counted ? "#CCFF00" : "#ff6666" }}>{preview.counted ? "yes" : "no — disputed"}</span></div>
            <div className="flex justify-between pt-1" style={{ borderTop: "1px solid #1a1a1a" }}>
              <span style={{ color: "#444" }}>K<sub>match</sub> = min(K<sub>eff</sub>)</span>
              <span style={{ color: "#CCFF00" }}>{preview.kMatch.toFixed(1)}</span></div>
          </div>

          <button onClick={logMatch} className="w-full py-2 rounded text-xs font-semibold mt-3"
            style={{ fontFamily: MONO, background: "#CCFF00", color: "#000" }}>
            Log Match
          </button>
        </SectionCard>
      </div>

      <SectionCard title={`Match History (${matches.length})`} right={matches.length > 0 && (
        <button onClick={() => setMatches([])} className="text-[9px] px-2 py-0.5 rounded"
          style={{ fontFamily: MONO, background: "#1a1a1a", color: "#555", border: "1px solid #2a2a2a" }}>
          clear all
        </button>
      )}>
        {history.length === 0 ? (
          <p className="text-[11px] text-center py-6" style={{ color: "#333", fontFamily: MONO }}>no matches yet</p>
        ) : (
          <div className="space-y-2">
            {[...history].reverse().map((h, ri) => {
              const idx = history.length - 1 - ri;
              const teamA = h.match.teamA.map(id => players.find(p => p.id === id)!);
              const teamB = h.match.teamB.map(id => players.find(p => p.id === id)!);
              const dA = h.deltaPerA / 100, dB = h.deltaPerB / 100;
              return (
                <div key={h.match.id} className="rounded p-3"
                  style={{ background: "#0d0d0d", border: "1px solid #1a1a1a", fontFamily: MONO }}>
                  <div className="flex items-center justify-between mb-2 text-[10px]">
                    <span style={{ color: "#444" }}>#{idx + 1}</span>
                    <span style={{ color: "#555" }}>{scoreLabel(h.match.sets)}</span>
                    <span style={{ color: "#666" }}>K={h.kMatch.toFixed(1)}</span>
                  </div>
                  {[{ team: teamA, d: dA, label: "A" }, { team: teamB, d: dB, label: "B" }].map(({ team, d, label }) => (
                    <div key={label} className="mb-1">
                      <div className="text-[9px]" style={{ color: d >= 0 ? "#CCFF00" : "#555" }}>
                        TEAM {label} {d >= 0 ? "· WIN" : "· LOSS"}
                      </div>
                      {team.map(p => {
                        const before = toUsta(h.before[p.id]);
                        return (
                          <div key={p.id} className="flex items-center gap-2 py-0.5 text-[11px]">
                            <span className="flex-1" style={{ color: "#e0e0e0" }}>{p.name}</span>
                            <span style={{ color: "#555" }}>{before.toFixed(2)}</span>
                            <span style={{ color: "#333" }}>→</span>
                            <span style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>{(before + d).toFixed(2)}</span>
                            <span className="w-14 text-right" style={{ color: d >= 0 ? "#CCFF00" : "#ff4444" }}>
                              {d >= 0 ? "+" : ""}{d.toFixed(2)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

// ─── Multi-match Tab ─────────────────────────────────────────────────────────

// One set whose margin reflects the winner's dominance: ~5 loser games when the
// players are even (dominance 0), down to a bagel when one crushes (dominance 1).
function biasedSet(aWonSet: boolean, dominance: number): SetScore {
  const mean = (1 - dominance) * 4.5;
  let lg = Math.round(mean + (Math.random() - 0.5) * 3);
  lg = Math.min(5, Math.max(0, lg));
  let wg = lg === 5 ? 7 : 6;          // 7-5 instead of 6-5
  if (Math.random() < 0.07) { wg = 7; lg = 6; } // occasional tiebreak set
  return aWonSet ? { a: wg, b: lg } : { a: lg, b: wg };
}

// Realistic match generator: the higher-rated player wins most of the time. The
// underdog still wins at their Elo win-probability (so upsets happen, more often
// when the gap is small), and the score margin tracks the rating gap.
function biasedMatchSets(ra: number, rb: number): SetScore[] {
  const pA = expectedScore(ra, rb);          // A's win probability from the gap
  const aWins = Math.random() < pA;          // upsets occur at the underdog's rate
  const favoriteWon = (pA >= 0.5) === aWins;
  const gap = Math.abs(pA - 0.5) * 2;        // 0 (even) .. 1 (huge mismatch)
  // Favourite winning → margin scales with the gap. An upset → usually grindy/close.
  const dominance = favoriteWon
    ? Math.min(1, gap * (0.7 + Math.random() * 0.5))
    : Math.random() * 0.25;
  // Closer matches are likelier to go three sets.
  const threeSet = Math.random() < 0.05 + 0.45 * (1 - dominance);
  if (threeSet) {
    const dropFirst = Math.random() < 0.5;
    return dropFirst
      ? [biasedSet(!aWins, dominance), biasedSet(aWins, dominance), biasedSet(aWins, dominance)]
      : [biasedSet(aWins, dominance), biasedSet(!aWins, dominance), biasedSet(aWins, dominance)];
  }
  return [biasedSet(aWins, dominance), biasedSet(aWins, dominance)];
}

function parseImport(text: string, existing: Player[]): { matches: Match[]; newPlayers: Player[]; errors: string[] } {
  const lines = text.trim().split("\n").map(l => l.trim()).filter(Boolean);
  const players = [...existing];
  const matches: Match[] = [];
  const errors: string[] = [];

  const findOrCreate = (name: string): Player => {
    const found = players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (found) return found;
    // Auto-added players are unknown → "quiz" (volatile until they log matches).
    const np: Player = { id: `imp_${crypto.randomUUID().slice(0, 8)}`, name, usta: 3.5, confidence: "quiz" };
    players.push(np);
    return np;
  };

  lines.forEach((line, li) => {
    if (/^(player|name|pa|pb)/i.test(line)) return;
    const parts = line.split(",").map(s => s.trim());
    if (parts.length < 4) { errors.push(`Line ${li + 1}: need at least 4 columns`); return; }
    const [nameA, nameB, ...nums] = parts;
    const ns = nums.map(Number);
    if (ns.some(isNaN) || ns.length < 2 || ns.length % 2 !== 0) {
      errors.push(`Line ${li + 1}: scores must be even-count numbers`); return;
    }
    const sets: SetScore[] = [];
    for (let i = 0; i < ns.length; i += 2) sets.push({ a: ns[i], b: ns[i + 1] });
    const pA = findOrCreate(nameA), pB = findOrCreate(nameB);
    matches.push({ id: crypto.randomUUID(), teamA: [pA.id], teamB: [pB.id], sets });
  });

  const newPlayers = players.filter(p => !existing.find(e => e.id === p.id));
  return { matches, newPlayers, errors };
}

// 20 players spread across USTA 2.5–5.0, ~a third on the volatile "quiz" lane.
const MULTI_INIT: Player[] = Array.from({ length: 20 }, (_, i) => ({
  id: `m${i + 1}`,
  name: `Player ${i + 1}`,
  usta: 2.5 + (i % 6) * 0.5,
  confidence: (i % 3 === 0 ? "quiz" : "sure") as Confidence,
}));

const PLAYER_COLORS = [
  "#CCFF00", "#00d4ff", "#ff6ec7", "#ffaa00", "#9d7bff",
  "#7bff9d", "#ff7b7b", "#7bffff", "#ffd47b", "#c77bff",
];

function ConvergenceChart({
  players, timeline, nByPlayer, provN,
}: {
  players: Player[];
  timeline: Record<string, number[]>;
  nByPlayer: Record<string, number>;
  provN: number;
}) {
  const W = 600, Hpx = 220, padL = 36, padR = 8, padT = 8, padB = 18;
  const matchCount = Math.max(0, ...players.map(p => (timeline[p.id]?.length ?? 1) - 1));
  if (matchCount === 0) return null;

  let minE = Infinity, maxE = -Infinity;
  players.forEach(p => {
    (timeline[p.id] ?? []).forEach(v => {
      if (v < minE) minE = v;
      if (v > maxE) maxE = v;
    });
  });
  const span = Math.max(maxE - minE, 20);
  minE -= span * 0.08; maxE += span * 0.08;

  const xAt = (i: number) => padL + (i / Math.max(matchCount, 1)) * (W - padL - padR);
  const yAt = (e: number) => padT + (1 - (e - minE) / (maxE - minE)) * (Hpx - padT - padB);

  // Per-player lines: split into "provisional" segment (first n_match where cumulative
  // matches < provN) and "established" segment.
  const lines = players.map((p, idx) => {
    const series = timeline[p.id] ?? [];
    const color = PLAYER_COLORS[idx % PLAYER_COLORS.length];

    // Determine at which timeline index this player crosses provN matches played.
    // The match index of their k-th appearance equals their cumulative-match count in
    // the global match sequence; we track per-player count by walking forward.
    let played = 0;
    let provCutIdx = series.length - 1; // default: never escapes provisional
    // We don't have per-step player participation here cheaply; approximate using
    // the rule "a step where the rating actually changes from previous = participated".
    for (let i = 1; i < series.length; i++) {
      if (series[i] !== series[i - 1]) {
        played++;
        if (played === provN) { provCutIdx = i; break; }
      }
    }
    if (played < provN) provCutIdx = series.length - 1;

    const path = (from: number, to: number) =>
      series.slice(from, to + 1)
        .map((v, k) => `${k === 0 ? "M" : "L"} ${xAt(from + k).toFixed(1)} ${yAt(v).toFixed(1)}`)
        .join(" ");

    const stillProv = (nByPlayer[p.id] ?? 0) < provN;
    return {
      id: p.id, name: p.name, color, stillProv,
      provPath: provCutIdx > 0 ? path(0, provCutIdx) : "",
      estPath: provCutIdx < series.length - 1 ? path(provCutIdx, series.length - 1) : "",
      finalY: yAt(series[series.length - 1]),
      finalX: xAt(series.length - 1),
    };
  });

  // Y gridlines at each integer USTA level (every 100 Elo)
  const minU = Math.floor(minE / 100);
  const maxU = Math.ceil(maxE / 100);
  const gridUstas = [];
  for (let u = minU; u <= maxU; u += 1) gridUstas.push(u);

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${Hpx}`} style={{ width: "100%", height: "auto", display: "block" }}>
        {gridUstas.map(u => {
          const y = yAt(u * 100);
          if (y < padT || y > Hpx - padB) return null;
          return (
            <g key={u}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#1a1a1a" strokeWidth={1} />
              <text x={padL - 6} y={y + 3} textAnchor="end" fontSize={9}
                fill="#444" fontFamily="var(--font-mono), monospace">{u.toFixed(1)}</text>
            </g>
          );
        })}
        <line x1={padL} y1={Hpx - padB} x2={W - padR} y2={Hpx - padB} stroke="#222" strokeWidth={1} />
        <text x={padL} y={Hpx - 4} fontSize={9} fill="#333" fontFamily="var(--font-mono), monospace">match 0</text>
        <text x={W - padR} y={Hpx - 4} textAnchor="end" fontSize={9} fill="#333"
          fontFamily="var(--font-mono), monospace">{matchCount}</text>

        {lines.map(l => (
          <g key={l.id}>
            {l.provPath && (
              <path d={l.provPath} fill="none" stroke={l.color} strokeWidth={1.5}
                strokeDasharray="3 2" opacity={0.55} />
            )}
            {l.estPath && (
              <path d={l.estPath} fill="none" stroke={l.color} strokeWidth={1.75} />
            )}
            <circle cx={l.finalX} cy={l.finalY} r={2.5} fill={l.color} />
            <text x={l.finalX + 5} y={l.finalY + 3} fontSize={9} fill={l.color}
              fontFamily="var(--font-mono), monospace">{l.name}</text>
          </g>
        ))}
      </svg>
      <div className="flex items-center gap-4 mt-2 text-[9px]"
        style={{ color: "#555", fontFamily: "var(--font-mono), monospace" }}>
        <span><span style={{ color: "#888" }}>━━</span> established</span>
        <span><span style={{ color: "#888" }}>┄┄</span> provisional (n &lt; {provN})</span>
      </div>
    </div>
  );
}

function MultiMatchTab({ baseK, H }: { baseK: number; H: number }) {
  const [players, setPlayers] = useState<Player[]>(MULTI_INIT);
  const [matches, setMatches] = useState<Match[]>([]);

  const [fPA, setFPA] = useState(MULTI_INIT[0].id);
  const [fPB, setFPB] = useState(MULTI_INIT[1].id);
  const [fSets, setFSets] = useState<SetScore[]>([{ a: 6, b: 4 }]);
  const [fStatus, setFStatus] = useState<MatchStatus>("confirmed");

  const [newName, setNewName] = useState("");
  const [newUsta, setNewUsta] = useState(3.5);

  const [importText, setImportText] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [showImport, setShowImport] = useState(false);

  const [genCount, setGenCount] = useState(20);
  const [provN, setProvN] = useState(10); // trustworthy/veteran threshold — matches H

  const { elo, n, history } = useMemo(
    () => replay(players, matches, baseK, H),
    [players, matches, baseK, H]
  );

  const sorted = useMemo(
    () => [...players].sort((a, b) => (elo[b.id] ?? 0) - (elo[a.id] ?? 0)),
    [players, elo]
  );

  // #7 — recent-opponent diversity per player (mirrors the engine's window logic).
  const diversity = useMemo(() => {
    const recent: Record<string, string[]> = {};
    players.forEach(p => { recent[p.id] = []; });
    const push = (id: string, opps: string[]) => {
      const a = (recent[id] ??= []);
      a.push(...opps);
      if (a.length > DIVERSITY_WINDOW) a.splice(0, a.length - DIVERSITY_WINDOW);
    };
    matches.forEach(m => {
      m.teamA.forEach(id => push(id, m.teamB));
      m.teamB.forEach(id => push(id, m.teamA));
    });
    const out: Record<string, { distinct: number; factor: number }> = {};
    players.forEach(p => {
      const r = recent[p.id] ?? [];
      out[p.id] = { distinct: new Set(r).size, factor: diversityFactor(r) };
    });
    return out;
  }, [players, matches]);

  // Per-player rating trajectory: timeline[id][i] = rating after i-th match
  // (index 0 = starting rating). Players who didn't play in match i carry forward.
  const timeline = useMemo(() => {
    const tl: Record<string, number[]> = {};
    const cur: Record<string, number> = {};
    players.forEach(p => {
      const start = toElo(p.usta);
      tl[p.id] = [start];
      cur[p.id] = start;
    });
    history.forEach(h => {
      h.match.teamA.forEach(id => { cur[id] = (cur[id] ?? 0) + h.deltaPerA; });
      h.match.teamB.forEach(id => { cur[id] = (cur[id] ?? 0) + h.deltaPerB; });
      players.forEach(p => { tl[p.id].push(cur[p.id]); });
    });
    return tl;
  }, [players, history]);

  function addMatch() {
    if (fPA === fPB) return;
    setMatches(prev => [...prev, { id: crypto.randomUUID(), teamA: [fPA], teamB: [fPB], sets: fSets, status: fStatus }]);
    setFSets([{ a: 6, b: 4 }]);
  }

  function addPlayer() {
    if (!newName.trim()) return;
    setPlayers(prev => [...prev, { id: `p_${crypto.randomUUID().slice(0, 8)}`, name: newName.trim(), usta: newUsta, confidence: "quiz" }]);
    setNewName("");
  }

  function removePlayer(id: string) {
    setPlayers(prev => prev.filter(p => p.id !== id));
    setMatches(prev => prev.filter(m => !m.teamA.includes(id) && !m.teamB.includes(id)));
  }

  // #4 — re-check: rewind the player's K-decay clock to "now" and drop them back
  // into the volatile "quiz" lane. No punishment — the rating just re-measures.
  function reMeasure(id: string) {
    const at = n[id] ?? 0;
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, confidence: "quiz", remeasureAtN: at } : p));
  }

  function generateRandom() {
    if (players.length < 2) return;
    // Running rating estimate so outcomes stay realistic across the batch (a player
    // who keeps winning gets harder to beat as we go). Real ratings come from replay;
    // this is only to bias winner selection and margins.
    const est: Record<string, number> = {};
    players.forEach(p => { est[p.id] = elo[p.id] ?? toElo(p.usta); });
    const newM: Match[] = [];
    for (let i = 0; i < genCount; i++) {
      const ai = Math.floor(Math.random() * players.length);
      let bi = Math.floor(Math.random() * (players.length - 1));
      if (bi >= ai) bi++;
      const A = players[ai].id, B = players[bi].id;
      const sets = biasedMatchSets(est[A], est[B]);
      newM.push({ id: crypto.randomUUID(), teamA: [A], teamB: [B], sets });
      // nudge the estimate toward the result (rough symmetric K) for the next pick
      const t = totalGames(sets);
      const sa = t.a > t.b ? 1 : t.a < t.b ? 0 : 0.5;
      const ea = expectedScore(est[A], est[B]);
      est[A] += 16 * (sa - ea);
      est[B] -= 16 * (sa - ea);
    }
    setMatches(prev => [...prev, ...newM]);
  }

  function runImport() {
    const { matches: newM, newPlayers, errors } = parseImport(importText, players);
    setImportErrors(errors);
    if (newPlayers.length) setPlayers(prev => [...prev, ...newPlayers]);
    if (newM.length) setMatches(prev => [...prev, ...newM]);
    if (!errors.length) { setImportText(""); setShowImport(false); }
  }

  return (
    <div className="p-5 flex flex-col lg:flex-row gap-5">

      {/* Left column: controls */}
      <div className="space-y-4" style={{ flex: "0 0 320px" }}>

        <SectionCard title={`Players (${players.length})`}>
          <div className="space-y-2 mb-3 max-h-64 overflow-y-auto">
            {players.map(p => (
              <div key={p.id} className="space-y-1" style={{ fontFamily: MONO }}>
                <div className="flex items-center gap-2 text-[11px]">
                  <input type="text" value={p.name}
                    onChange={e => setPlayers(prev => prev.map(pl => pl.id === p.id ? { ...pl, name: e.target.value } : pl))}
                    className="flex-1 rounded px-2 py-1 text-xs outline-none"
                    style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }}
                    onFocus={e => (e.currentTarget.style.borderColor = "#CCFF00")}
                    onBlur={e => (e.currentTarget.style.borderColor = "#1e1e1e")} />
                  <input type="number" value={p.usta} min={USTA_MIN} max={USTA_MAX} step={USTA_STEP}
                    onChange={e => setPlayers(prev => prev.map(pl => pl.id === p.id ? { ...pl, usta: Number(e.target.value) } : pl))}
                    disabled={matches.length > 0}
                    className="rounded px-1 py-1 text-xs text-center outline-none"
                    style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
                  <button onClick={() => removePlayer(p.id)} style={{ color: "#3a3a3a", fontSize: 11 }}>×</button>
                </div>
                <ConfidenceToggle value={p.confidence ?? "quiz"} locked={matches.length > 0}
                  onChange={v => setPlayers(prev => prev.map(pl => pl.id === p.id ? { ...pl, confidence: v, remeasureAtN: undefined } : pl))} />
              </div>
            ))}
          </div>
          <div className="flex gap-1">
            <input type="text" value={newName} onChange={e => setNewName(e.target.value)}
              placeholder="name" onKeyDown={e => e.key === "Enter" && addPlayer()}
              className="flex-1 rounded px-2 py-1 text-xs outline-none"
              style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }} />
            <input type="number" value={newUsta} min={USTA_MIN} max={USTA_MAX} step={USTA_STEP}
              onChange={e => setNewUsta(Number(e.target.value))}
              className="rounded px-1 py-1 text-xs text-center outline-none"
              style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
            <button onClick={addPlayer} disabled={!newName.trim()}
              className="rounded px-2 py-1 text-[10px]"
              style={{ background: newName.trim() ? "#CCFF00" : "#1a1a1a", color: newName.trim() ? "#000" : "#333", fontFamily: MONO }}>
              +
            </button>
          </div>
        </SectionCard>

        <SectionCard title="Add Match">
          <div className="grid grid-cols-[1fr_auto_1fr] gap-2 items-center mb-3">
            <select value={fPA} onChange={e => setFPA(e.target.value)}
              className="w-full rounded px-2 py-1.5 text-xs outline-none"
              style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", fontFamily: MONO }}>
              {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <span className="text-[10px] text-center" style={{ color: "#333" }}>vs</span>
            <select value={fPB} onChange={e => setFPB(e.target.value)}
              className="w-full rounded px-2 py-1.5 text-xs outline-none"
              style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", fontFamily: MONO }}>
              {players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <SetInputs
            sets={fSets}
            onUpdate={(i, p, v) => setFSets(prev => prev.map((s, idx) => idx === i ? { ...s, [p]: v } : s))}
            onAdd={() => setFSets(prev => [...prev, { a: 6, b: 3 }])}
            onRemove={i => setFSets(prev => prev.filter((_, idx) => idx !== i))}
            labelA={players.find(p => p.id === fPA)?.name ?? "A"}
            labelB={players.find(p => p.id === fPB)?.name ?? "B"}
          />
          <div className="mt-3">
            <StatusSelect value={fStatus} onChange={setFStatus} />
          </div>
          <button onClick={addMatch} disabled={fPA === fPB}
            className="w-full mt-3 py-2 rounded text-xs font-semibold"
            style={{ fontFamily: MONO, background: fPA !== fPB ? "#CCFF00" : "#1a1a1a", color: fPA !== fPB ? "#000" : "#333" }}>
            Add Match
          </button>
        </SectionCard>

        <SectionCard title="Bulk">
          <div className="flex items-center gap-2 mb-2">
            <button onClick={generateRandom} className="flex-1 py-1.5 rounded text-[10px] font-semibold"
              style={{ fontFamily: MONO, background: "#CCFF00", color: "#000" }}>
              Generate random
            </button>
            <input type="number" value={genCount} min={1} max={500}
              onChange={e => setGenCount(Math.max(1, Number(e.target.value)))}
              className="rounded px-2 py-1 text-xs text-center outline-none"
              style={{ width: 52, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
            <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>matches</span>
          </div>

          <button onClick={() => setShowImport(v => !v)}
            className="w-full py-1.5 rounded text-[10px]"
            style={{ fontFamily: MONO, background: "#161616", color: "#666", border: "1px solid #222" }}>
            {showImport ? "hide CSV import" : "import CSV"}
          </button>

          {showImport && (
            <div className="space-y-2 mt-2">
              <p className="text-[9px] leading-relaxed" style={{ color: "#333", fontFamily: MONO }}>
                One match per line:<br />
                <span style={{ color: "#555" }}>PlayerA,PlayerB,s1a,s1b,s2a,s2b</span>
              </p>
              <textarea value={importText} onChange={e => setImportText(e.target.value)}
                rows={5} placeholder={"Alice,Bob,6,4,6,3"}
                className="w-full rounded p-2 text-[10px] outline-none resize-y"
                style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#c0c0c0", fontFamily: MONO }} />
              {importErrors.map((e, i) => (
                <p key={i} className="text-[9px]" style={{ color: "#ff4444", fontFamily: MONO }}>{e}</p>
              ))}
              <button onClick={runImport} disabled={!importText.trim()}
                className="w-full py-1.5 rounded text-[10px] font-semibold"
                style={{ fontFamily: MONO, background: importText.trim() ? "#CCFF00" : "#1a1a1a", color: importText.trim() ? "#000" : "#333" }}>
                Import
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 mt-2">
            <span className="text-[9px]" style={{ color: "#444", fontFamily: MONO }}>provisional &lt;</span>
            <input type="range" min={0} max={20} step={1} value={provN}
              onChange={e => setProvN(Number(e.target.value))} style={{ flex: 1 }} />
            <span className="text-[10px] tabular-nums w-6 text-right"
              style={{ color: "#ffaa00", fontFamily: MONO }}>{provN}</span>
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

      {/* Right column: standings + log */}
      <div className="flex-1 space-y-4">

        <SectionCard title={`Standings — ${matches.length} match${matches.length !== 1 ? "es" : ""}`}>
          {(() => { const COLS = "1.5rem 1fr 4.5rem 3rem 4.25rem 3rem 2rem 2.75rem 2.5rem 2rem"; return (<>
          <div className="grid gap-2 text-[9px] pb-2"
            style={{ gridTemplateColumns: COLS, color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
            <span>#</span><span>player</span>
            <span>label</span>
            <span className="text-right">start</span>
            <span className="text-right">rating</span><span className="text-right">Δ</span>
            <span className="text-right">n</span><span className="text-right">K<sub>eff</sub></span>
            <span className="text-right" title="recent-opponent diversity factor">div</span>
            <span />
          </div>
          {sorted.map((p, i) => {
            const cur = toUsta(elo[p.id] ?? toElo(p.usta));
            const d = cur - p.usta;
            const nn = n[p.id] ?? 0;
            const ke = effK(baseK, effExp(p, nn, H), H);
            const uUsta = uncertaintyUsta(p, nn, H);
            const calibrating = uUsta > RD_FLOOR + 0.05;
            const div = diversity[p.id] ?? { distinct: 0, factor: 1 };
            return (
              <div key={p.id} className="grid gap-2 items-center py-1 text-[11px]"
                style={{ gridTemplateColumns: COLS,
                  fontFamily: MONO, borderBottom: "1px solid #141414", opacity: calibrating ? 0.9 : 1 }}>
                <span style={{ color: i === 0 ? "#CCFF00" : "#444" }}>{i + 1}</span>
                <span className="truncate" style={{ color: "#e0e0e0" }}>
                  {p.name}
                  {p.remeasureAtN !== undefined && (
                    <span className="ml-1 text-[8px]" style={{ color: "#ff8800" }} title="re-measuring">↻</span>
                  )}
                </span>
                <span className="text-[8px] text-center px-1 rounded truncate"
                  style={{
                    color: calibrating ? "#000" : "#2a2a2a",
                    background: calibrating ? "#ffaa00" : "transparent",
                    border: calibrating ? "none" : "1px solid #1a1a1a",
                    fontFamily: MONO,
                  }}
                  title={calibrating ? `calibrating ±${uUsta.toFixed(2)}` : "calibrated"}>
                  {calibrating ? `±${uUsta.toFixed(2)}` : ustaLabel(cur)}
                </span>
                <span className="text-right tabular-nums" style={{ color: "#444" }}>{p.usta.toFixed(1)}</span>
                <span className="text-right tabular-nums font-semibold" style={{ color: "#e0e0e0" }}>{cur.toFixed(2)}</span>
                <span className="text-right tabular-nums"
                  style={{ color: d > 0 ? "#CCFF00" : d < 0 ? "#ff4444" : "#444" }}>
                  {d > 0 ? "+" : ""}{d.toFixed(2)}
                </span>
                <span className="text-right tabular-nums" style={{ color: "#555" }}>{nn}</span>
                <span className="text-right tabular-nums" style={{ color: "#666" }}>{ke.toFixed(1)}</span>
                <span className="text-right tabular-nums"
                  style={{ color: div.factor < 1 ? "#ff8800" : "#444" }}
                  title={`${div.distinct} distinct opponents in last ${DIVERSITY_WINDOW}`}>
                  {div.factor.toFixed(2)}
                </span>
                <button onClick={() => reMeasure(p.id)} title="re-measure (#4): rewind K-decay, drop to quiz lane"
                  className="text-center rounded text-[10px]"
                  style={{ color: "#666", background: "#161616", border: "1px solid #222", fontFamily: MONO }}>
                  ↻
                </button>
              </div>
            );
          })}
          </>); })()}
          <p className="text-[8px] mt-2" style={{ color: "#333", fontFamily: MONO }}>
            label = fuzzy level / calibrating band · div = opponent-diversity K factor · ↻ = re-measure
          </p>
        </SectionCard>

        {matches.length > 0 && (
          <SectionCard title={`Convergence — rating over ${matches.length} match${matches.length !== 1 ? "es" : ""}`}>
            <ConvergenceChart
              players={players}
              timeline={timeline}
              nByPlayer={n}
              provN={provN}
            />
          </SectionCard>
        )}

        {matches.length > 0 && (
          <SectionCard title="Match Log (last 30)">
            <div className="space-y-0.5">
              {[...history].slice(-30).reverse().map((h, i) => {
                const pA = players.find(p => p.id === h.match.teamA[0]);
                const pB = players.find(p => p.id === h.match.teamB[0]);
                const totals = totalGames(h.match.sets);
                const aWon = totals.a > totals.b;
                return (
                  <div key={h.match.id} className="flex items-center gap-2 py-0.5 text-[10px]"
                    style={{ fontFamily: MONO, borderBottom: "1px solid #121212" }}>
                    <span className="tabular-nums text-[8px] w-6 text-right shrink-0" style={{ color: "#2e2e2e" }}>
                      {history.length - i}
                    </span>
                    <span style={{ color: aWon ? "#c0c0c0" : "#444", textDecoration: h.counted ? "none" : "line-through" }}>{pA?.name ?? h.match.teamA[0]}</span>
                    <span style={{ color: "#252525" }}>vs</span>
                    <span style={{ color: !aWon ? "#c0c0c0" : "#444", textDecoration: h.counted ? "none" : "line-through" }}>{pB?.name ?? h.match.teamB[0]}</span>
                    <span className="shrink-0" style={{ color: "#444" }}>{scoreLabel(h.match.sets)}</span>
                    {!h.counted && (
                      <span className="shrink-0 text-[8px]" style={{ color: "#ff6666" }} title="disputed — no agreement">disputed</span>
                    )}
                    {h.counted && h.match.status === "auto" && (
                      <span className="shrink-0 text-[8px]" style={{ color: "#666" }} title="auto-confirmed after 24h">auto·24h</span>
                    )}
                    {h.counted && h.divFactor < 1 && (
                      <span className="shrink-0 text-[8px]" style={{ color: "#ff8800" }} title="low opponent diversity">div×{h.divFactor.toFixed(2)}</span>
                    )}
                    <span className="ml-auto shrink-0" style={{ color: "#555" }}>
                      {h.counted ? `K=${h.kMatch.toFixed(1)}` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        )}
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function EloDashboard() {
  const [tab, setTab] = useState<"singles" | "doubles" | "multi">("singles");
  // K and H are set by the app (remote config), not the user — see APP_BASE_K / APP_H.
  const baseK = APP_BASE_K;
  const H = APP_H;

  const TABS = [
    { id: "singles" as const, label: "Singles" },
    { id: "doubles" as const, label: "Doubles" },
    { id: "multi" as const,   label: "Multi-match" },
  ];

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>

      {/* Header */}
      <header className="flex flex-wrap items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#CCFF00", fontFamily: MONO }}>
          ELO DASHBOARD
        </h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <span className="text-[10px] tracking-[0.15em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          gradient · K/(1+n/H)
        </span>

        <div className="flex items-center gap-4 ml-auto">
          <Link href="/non-zero" className="text-[10px] tracking-[0.15em] uppercase px-2 py-1 rounded"
            style={{ color: "#ff8800", background: "#1a1206", border: "1px solid #2a1f10", fontFamily: MONO }}>
            non-zero →
          </Link>
          <Link href="/combined" className="text-[10px] tracking-[0.15em] uppercase px-2 py-1 rounded"
            style={{ color: "#00d4ff", background: "#06161a", border: "1px solid #102a2f", fontFamily: MONO }}>
            combined →
          </Link>
          <span className="text-[9px] tracking-[0.15em] uppercase" style={{ color: "#333", fontFamily: MONO }}>
            app config
          </span>
          <span className="text-xs px-2 py-1 rounded tabular-nums"
            style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>
            K {baseK}
          </span>
          <span className="text-xs px-2 py-1 rounded tabular-nums"
            style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>
            H {H}
          </span>
        </div>
      </header>

      {/* Tab bar */}
      <div className="flex gap-0 px-5" style={{ borderBottom: "1px solid #1a1a1a" }}>
        {TABS.map(({ id, label }) => (
          <button key={id} onClick={() => setTab(id)}
            className="px-4 py-3 text-xs font-medium transition-colors"
            style={{
              fontFamily: MONO,
              color: tab === id ? "#CCFF00" : "#444",
              borderBottom: `2px solid ${tab === id ? "#CCFF00" : "transparent"}`,
              background: "transparent",
              marginBottom: "-1px",
            }}>
            {label}
          </button>
        ))}
      </div>

      {tab === "singles" && <SinglesTab baseK={baseK} H={H} />}
      {tab === "doubles" && <DoublesTab baseK={baseK} H={H} />}
      {tab === "multi" && <MultiMatchTab baseK={baseK} H={H} />}
    </main>
  );
}
