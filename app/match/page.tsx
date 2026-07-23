"use client";

import { useMemo, useState } from "react";

// ─── SINGLE MATCH: one match, all the working shown ──────────────────────────────
// The combined page answers "where does a population land after N matches". This one
// answers "what exactly does THIS match do to THESE players, and why" — every
// intermediate term (E, the S blend, K_eff per player) is on screen. It calls the
// same app/lib/rating.ts engine as the replay, so the numbers cannot diverge.

import {
  ELO_PER_USTA, toElo, toUsta, APP_BASE_K, APP_H, GAMES_PER_SET,
  avg, totalGames, setsWon, expectedScore, trueWinProb, sComponents,
  effExp, effK, replay, ustaLabel, biasedMatchSets, matchEvidence, isCompletedSet,
  completedSets, winTerm,
  type Player, type Match, type SetScore,
} from "../lib/rating";
import { MONO, SectionCard, PageNav, EvidenceControls } from "../lib/ui";

type Entrant = { name: string; usta: number; exp: number };
type Format = "singles" | "doubles";

// Both entrants per side are always in state; singles just ignores the second, so
// flipping the format back and forth never loses what you typed.
const INIT_A: Entrant[] = [
  { name: "A1", usta: 4.0, exp: 0 },
  { name: "A2", usta: 4.0, exp: 25 },
];
const INIT_B: Entrant[] = [
  { name: "B1", usta: 3.5, exp: 30 },
  { name: "B2", usta: 4.0, exp: 5 },
];
// Defaults to the case this page exists to explain: two rec players hit for a bit and
// stopped at 4-2.
const INIT_SETS: SetScore[] = [{ a: 4, b: 2 }];

// Score presets for the sensitivity sweep — same opponents, different results.
// The short sessions at the end are the rec case: how much does 4-2 actually move you?
const SWEEP: { label: string; sets: SetScore[] }[] = [
  { label: "6-0, 6-0", sets: [{ a: 6, b: 0 }, { a: 6, b: 0 }] },
  { label: "6-2, 6-2", sets: [{ a: 6, b: 2 }, { a: 6, b: 2 }] },
  { label: "6-4, 6-4", sets: [{ a: 6, b: 4 }, { a: 6, b: 4 }] },
  // No tiebreaks: sets run on advantage, so 8-6 is the tight one, not 7-6.
  { label: "8-6, 8-6", sets: [{ a: 8, b: 6 }, { a: 8, b: 6 }] },
  { label: "6-4, 4-6, 6-4", sets: [{ a: 6, b: 4 }, { a: 4, b: 6 }, { a: 6, b: 4 }] },
  { label: "4-6, 6-4, 4-6", sets: [{ a: 4, b: 6 }, { a: 6, b: 4 }, { a: 4, b: 6 }] },
  { label: "6-8, 6-8", sets: [{ a: 6, b: 8 }, { a: 6, b: 8 }] },
  { label: "4-6, 4-6", sets: [{ a: 4, b: 6 }, { a: 4, b: 6 }] },
  { label: "2-6, 2-6", sets: [{ a: 2, b: 6 }, { a: 2, b: 6 }] },
  { label: "0-6, 0-6", sets: [{ a: 0, b: 6 }, { a: 0, b: 6 }] },
  { label: "6-4 (one set)", sets: [{ a: 6, b: 4 }] },
  { label: "4-2 (stopped)", sets: [{ a: 4, b: 2 }] },
  { label: "2-4 (stopped)", sets: [{ a: 2, b: 4 }] },
];

const num = (v: string, fallback = 0) => (v === "" ? fallback : Number(v));

function Stat({ label, value, hint, color = "#e0e0e0" }: {
  label: string; value: string; hint?: string; color?: string;
}) {
  return (
    <div className="rounded p-2" style={{ background: "#0a0a0a", border: "1px solid #1a1a1a" }}>
      <div className="text-[8px] tracking-[0.12em] uppercase" style={{ color: "#444", fontFamily: MONO }}>{label}</div>
      <div className="text-sm tabular-nums" style={{ color, fontFamily: MONO }}>{value}</div>
      {hint && <div className="text-[8px] mt-0.5" style={{ color: "#333", fontFamily: MONO }}>{hint}</div>}
    </div>
  );
}

export default function SingleMatchPage() {
  const baseK = APP_BASE_K, H = APP_H;
  const [format, setFormat] = useState<Format>("singles");
  const [sideA, setSideA] = useState<Entrant[]>(INIT_A);
  const [sideB, setSideB] = useState<Entrant[]>(INIT_B);
  const [sets, setSets] = useState<SetScore[]>(INIT_SETS);
  const [weighted, setWeighted] = useState(true);
  const [gamesPerSet, setGamesPerSet] = useState(GAMES_PER_SET);

  const size = format === "doubles" ? 2 : 1;
  const opts = useMemo(() => ({ weightByEvidence: weighted, gamesPerSet }), [weighted, gamesPerSet]);

  // One roster + one match, handed to the shared replay. `size` slices the entrants
  // so a doubles pair collapses to its first member in singles.
  const { players, match } = useMemo(() => {
    const mk = (e: Entrant, side: "a" | "b", i: number): Player => ({
      id: `${side}${i}`, name: e.name, usta: e.usta, exp: e.exp,
    });
    const pa = sideA.slice(0, size).map((e, i) => mk(e, "a", i));
    const pb = sideB.slice(0, size).map((e, i) => mk(e, "b", i));
    return {
      players: [...pa, ...pb],
      match: { id: "one", teamA: pa.map(p => p.id), teamB: pb.map(p => p.id), sets } as Match,
    };
  }, [sideA, sideB, size, sets]);

  const out = useMemo(() => replay(players, [match], baseK, H, opts), [players, match, baseK, H, opts]);

  // The working, recomputed from the same inputs the replay used.
  const ra = avg(match.teamA.map(id => toElo(players.find(p => p.id === id)!.usta)));
  const rb = avg(match.teamB.map(id => toElo(players.find(p => p.id === id)!.usta)));
  const br = sComponents(sets, ra, rb);
  const ea = expectedScore(ra, rb);
  const signal = br.s - ea;
  const g = totalGames(sets);
  // Sets that count toward the RESULT are the completed ones; the rest are just games.
  const sw = setsWon(completedSets(sets));
  const unfinished = sets.length - completedSets(sets).length;
  const genOdds = trueWinProb(ra, rb);
  const evidence = weighted ? matchEvidence(sets, gamesPerSet) : 1;
  const finished = sets.some(isCompletedSet);

  const rowsFor = (side: "a" | "b") =>
    players.filter(p => p.id.startsWith(side)).map(p => {
      const before = toElo(p.usta);
      const after = out.elo[p.id];
      const k = effK(baseK, effExp(p, 0, H), H) * evidence; // what the match actually used
      return { p, before, after, k, delta: (after - before) / ELO_PER_USTA };
    });
  const rowsA = rowsFor("a"), rowsB = rowsFor("b");
  const drift = [...rowsA, ...rowsB].reduce((s, r) => s + r.delta, 0);

  // Same players, every preset score — how much of the movement is the result vs the margin.
  const sweep = useMemo(() => SWEEP.map(c => {
    const o = replay(players, [{ ...match, sets: c.sets }], baseK, H, opts);
    const first = players[0];
    return { label: c.label, delta: (o.elo[first.id] - toElo(first.usta)) / ELO_PER_USTA };
  }), [players, match, baseK, H, opts]);
  const sweepMax = Math.max(0.01, ...sweep.map(s => Math.abs(s.delta)));

  const updateSide = (side: "a" | "b", i: number, patch: Partial<Entrant>) => {
    const set = side === "a" ? setSideA : setSideB;
    set(prev => prev.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  };
  const updateSet = (i: number, patch: Partial<SetScore>) =>
    setSets(prev => prev.map((s, k) => (k === i ? { ...s, ...patch } : s)));

  const omega = winTerm(sets);
  const winner = omega > 0.5 ? "A" : omega < 0.5 ? "B" : "—";

  return (
    <main className="min-h-screen" style={{ background: "#0d0d0d", color: "#e0e0e0" }}>
      <header className="flex flex-wrap items-center gap-4 px-6 py-4" style={{ borderBottom: "1px solid #181818" }}>
        <h1 className="text-xs font-bold tracking-[0.2em] uppercase" style={{ color: "#00d4ff", fontFamily: MONO }}>SINGLE MATCH</h1>
        <span style={{ color: "#2a2a2a" }}>—</span>
        <span className="text-[10px] tracking-[0.15em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          one match · full working
        </span>
        <div className="ml-auto flex items-center gap-3">
          <PageNav current="/match" />
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>K {baseK}</span>
          <span className="text-xs px-2 py-1 rounded tabular-nums" style={{ color: "#666", background: "#111", border: "1px solid #1e1e1e", fontFamily: MONO }}>H {H}</span>
        </div>
      </header>

      <div className="px-6 py-3 text-[11px] leading-relaxed" style={{ color: "#777", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
        One match, no history. Set the ratings, matches played and the score, and every term the
        algorithm uses is shown: <span style={{ color: "#e0e0e0" }}>new = old + K_eff × (S − E)</span>.
        Same engine as the combined replay.
      </div>

      <div className="p-5 flex flex-col lg:flex-row gap-5">
        {/* Left: the inputs */}
        <div className="space-y-4" style={{ flex: "0 0 340px" }}>
          <SectionCard title="Match" right={
            <div className="flex gap-1">
              {(["singles", "doubles"] as Format[]).map(f => {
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
            {([["a", sideA] as const, ["b", sideB] as const]).map(([side, entrants]) => (
              <div key={side} className="mb-3 last:mb-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-[9px] tracking-[0.15em] uppercase" style={{ color: side === "a" ? "#CCFF00" : "#ff6ec7", fontFamily: MONO }}>
                    side {side.toUpperCase()}
                  </span>
                  <span className="text-[9px] tabular-nums" style={{ color: "#444", fontFamily: MONO }}>
                    team {toUsta(side === "a" ? ra : rb).toFixed(2)}
                  </span>
                </div>
                {entrants.slice(0, size).map((e, i) => (
                  <div key={i} className="flex items-center gap-2 mb-1" style={{ fontFamily: MONO }}>
                    <input type="text" value={e.name} onChange={ev => updateSide(side, i, { name: ev.target.value })}
                      className="flex-1 rounded px-2 py-1 text-xs outline-none"
                      style={{ background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#e0e0e0", minWidth: 0 }} />
                    <label className="flex items-center gap-1 text-[8px]" style={{ color: "#444" }}>
                      ntrp
                      <input type="number" value={e.usta} min={1} max={7} step={0.1}
                        onChange={ev => updateSide(side, i, { usta: num(ev.target.value, 1) })}
                        className="rounded px-1 py-1 text-xs text-center outline-none"
                        style={{ width: 48, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
                    </label>
                    <label className="flex items-center gap-1 text-[8px]" style={{ color: "#444" }}>
                      played
                      <input type="number" value={e.exp} min={0} max={200} step={1}
                        onChange={ev => updateSide(side, i, { exp: Math.max(0, num(ev.target.value)) })}
                        className="rounded px-1 py-1 text-[10px] text-center outline-none"
                        style={{ width: 40, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff8800", fontFamily: MONO }} />
                    </label>
                  </div>
                ))}
              </div>
            ))}
          </SectionCard>

          <SectionCard title="Score" right={
            <span className="text-[9px] tabular-nums" style={{ color: "#444", fontFamily: MONO }}>
              sets {sw.a}-{sw.b}
              {unfinished > 0 && <span style={{ color: "#ffaa00" }}> +{unfinished} unfinished</span>}
              {" "}· games {g.a}-{g.b}
            </span>
          }>
            <div className="space-y-1">
              {sets.map((s, i) => (
                <div key={i} className="flex items-center gap-2" style={{ fontFamily: MONO }}>
                  <span className="text-[9px]" style={{ color: "#444", width: 34 }}>set {i + 1}</span>
                  <input type="number" value={s.a} min={0} max={99}
                    onChange={e => updateSet(i, { a: Math.max(0, num(e.target.value)) })}
                    className="rounded px-1 py-1 text-xs text-center outline-none"
                    style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#CCFF00", fontFamily: MONO }} />
                  <span style={{ color: "#333" }}>–</span>
                  <input type="number" value={s.b} min={0} max={99}
                    onChange={e => updateSet(i, { b: Math.max(0, num(e.target.value)) })}
                    className="rounded px-1 py-1 text-xs text-center outline-none"
                    style={{ width: 44, background: "#0d0d0d", border: "1px solid #1e1e1e", color: "#ff6ec7", fontFamily: MONO }} />
                  {sets.length > 1 && (
                    <button onClick={() => setSets(prev => prev.filter((_, k) => k !== i))}
                      className="ml-auto rounded px-2 py-0.5 text-[9px]"
                      style={{ fontFamily: MONO, background: "#141414", color: "#555", border: "1px solid #1e1e1e" }}>
                      drop
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-2 mt-2">
              {sets.length < 5 && (
                <button onClick={() => setSets(prev => [...prev, { a: 6, b: 4 }])}
                  className="flex-1 py-1 rounded text-[9px]"
                  style={{ fontFamily: MONO, background: "#141414", color: "#666", border: "1px solid #1e1e1e" }}>
                  + set
                </button>
              )}
              <button onClick={() => setSets(biasedMatchSets(ra, rb))}
                className="flex-1 py-1 rounded text-[9px] font-semibold"
                style={{ fontFamily: MONO, background: "#00d4ff", color: "#000" }}>
                roll realistic score
              </button>
            </div>
            <p className="text-[8px] mt-2 mb-2" style={{ color: "#333", fontFamily: MONO }}>
              roll uses the generator odds ({(genOdds * 100).toFixed(1)}% side A), not the algorithm&apos;s E.
            </p>
            <EvidenceControls on={weighted} setOn={setWeighted} gamesPerSet={gamesPerSet} setGamesPerSet={setGamesPerSet} />
          </SectionCard>
        </div>

        {/* Right: the working + the result */}
        <div className="flex-1 space-y-4">
          <SectionCard title="The working" right={
            <span className="text-[9px] tracking-[0.1em] uppercase" style={{ color: winner === "A" ? "#CCFF00" : winner === "B" ? "#ff6ec7" : "#444", fontFamily: MONO }}>
              {winner === "—" ? (unfinished > 0 ? "undecided" : "no winner") : `side ${winner} wins`}
            </span>
          }>
            <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))" }}>
              <Stat label="R_a — R_b" value={`${toUsta(ra).toFixed(2)} — ${toUsta(rb).toFixed(2)}`} hint={`${Math.round(ra - rb)} elo gap`} />
              <Stat label="E (expected)" value={ea.toFixed(3)} hint="algorithm curve" color="#00d4ff" />
              <Stat label="S (actual)" value={br.s.toFixed(3)} hint="gradient blend" color="#CCFF00" />
              <Stat label="S − E" value={`${signal >= 0 ? "+" : ""}${signal.toFixed(3)}`} hint={signal >= 0 ? "A over-performed" : "A under-performed"} color={signal >= 0 ? "#66e0a3" : "#ef476f"} />
              <Stat label="evidence" value={`${(evidence * 100).toFixed(0)}%`}
                hint={!weighted ? "weighting off" : finished ? `set completed · ${g.a + g.b} games` : `${g.a + g.b} of ${gamesPerSet} games`}
                color={evidence >= 1 ? "#66e0a3" : "#ffaa00"} />
            </div>
            <div className="grid gap-2 mt-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(96px, 1fr))" }}>
              <Stat label="games ratio (UTR)" value={br.utrS.toFixed(3)} hint={`${g.a}/${g.a + g.b} games`} />
              <Stat label="win term" value={br.win.toFixed(1)}
                hint={unfinished > 0 ? `completed sets ${sw.a}-${sw.b}` : "sets won"} />
              <Stat label="S_np" value={br.np.toFixed(3)} hint="0.5·win + 0.5·games" />
              <Stat label="w (blend)" value={br.w.toFixed(2)} hint={br.w >= 1 ? "pure UTR" : br.w <= 0 ? "pure NP" : `${(br.w * 100).toFixed(0)}% UTR`} color="#ff8800" />
            </div>
            <p className="text-[9px] mt-3 leading-relaxed" style={{ color: "#555", fontFamily: MONO }}>
              S = (1−w)·S_np + w·S_utr, w = |R_a−R_b| / {ELO_PER_USTA} capped at 1 — a full level apart and the
              match result stops counting, only the margin does.
            </p>
          </SectionCard>

          <SectionCard title="Result" right={
            <span className="text-[9px] tabular-nums" style={{ color: Math.abs(drift) < 0.005 ? "#555" : "#ff8800", fontFamily: MONO }}>
              Σ drift {drift >= 0 ? "+" : ""}{drift.toFixed(3)}
            </span>
          }>
            <div className="grid gap-2 text-[9px] pb-2"
              style={{ gridTemplateColumns: "1fr 3.5rem 3.5rem 4rem 4.5rem 4rem", color: "#333", fontFamily: MONO, borderBottom: "1px solid #1a1a1a" }}>
              <span>player</span><span className="text-right">played</span><span className="text-right">K_eff</span>
              <span className="text-right">before</span><span className="text-right">Δ</span><span className="text-right">after</span>
            </div>
            {[...rowsA, ...rowsB].map(r => {
              const sideA = r.p.id.startsWith("a");
              return (
                <div key={r.p.id} className="grid gap-2 items-center py-1.5 text-[11px]"
                  style={{ gridTemplateColumns: "1fr 3.5rem 3.5rem 4rem 4.5rem 4rem", fontFamily: MONO, borderBottom: "1px solid #141414" }}>
                  <span className="truncate" style={{ color: sideA ? "#CCFF00" : "#ff6ec7" }}>
                    {r.p.name}
                    <span className="text-[8px] ml-1" style={{ color: "#555" }}>{(r.p.exp ?? 0) >= H ? "vet" : "new"}</span>
                  </span>
                  <span className="text-right tabular-nums" style={{ color: "#555" }}>{r.p.exp ?? 0}</span>
                  <span className="text-right tabular-nums" style={{ color: "#ff8800" }}>{(r.k / ELO_PER_USTA).toFixed(3)}</span>
                  <span className="text-right tabular-nums" style={{ color: "#666" }}>{r.p.usta.toFixed(2)}</span>
                  <span className="text-right tabular-nums" style={{ color: r.delta >= 0 ? "#66e0a3" : "#ef476f" }}>
                    {r.delta >= 0 ? "+" : ""}{r.delta.toFixed(3)}
                  </span>
                  <span className="text-right tabular-nums" style={{ color: "#e0e0e0" }}>
                    {toUsta(r.after).toFixed(2)}
                    <span className="text-[8px] ml-1" style={{ color: "#555" }}>{ustaLabel(toUsta(r.after))}</span>
                  </span>
                </div>
              );
            })}
            <p className="text-[9px] mt-3 leading-relaxed" style={{ color: "#555", fontFamily: MONO }}>
              K_eff is shown in NTRP units (Elo K ÷ {ELO_PER_USTA}) — the most this player could move on a
              perfect 1.0 signal, after the {(evidence * 100).toFixed(0)}% evidence weight. Each side moves by its
              OWN K, so Σ ≠ 0 whenever the two differ.
              {evidence < 1 && <> Both sides also bank {evidence.toFixed(2)} of a match toward their experience, not 1.00.</>}
            </p>
          </SectionCard>

          <SectionCard title={`Same match, other scores — Δ for ${players[0]?.name ?? "A1"}`}>
            {sweep.map(s => {
              const active = s.label === sets.map(x => `${x.a}-${x.b}`).join(", ");
              const pct = (Math.abs(s.delta) / sweepMax) * 50;
              return (
                <div key={s.label} className="flex items-center gap-2 py-0.5 text-[10px]" style={{ fontFamily: MONO }}>
                  <span style={{ width: 96, color: active ? "#00d4ff" : "#666" }}>{s.label}</span>
                  <div className="flex-1 flex items-center" style={{ height: 10 }}>
                    <div className="flex justify-end" style={{ width: "50%" }}>
                      {s.delta < 0 && <div style={{ width: `${pct * 2}%`, height: 6, background: "#ef476f", opacity: active ? 1 : 0.55 }} />}
                    </div>
                    <div style={{ width: 1, height: 10, background: "#2a2a2a" }} />
                    <div style={{ width: "50%" }}>
                      {s.delta >= 0 && <div style={{ width: `${pct * 2}%`, height: 6, background: "#66e0a3", opacity: active ? 1 : 0.55 }} />}
                    </div>
                  </div>
                  <span className="text-right tabular-nums" style={{ width: 52, color: s.delta >= 0 ? "#66e0a3" : "#ef476f" }}>
                    {s.delta >= 0 ? "+" : ""}{s.delta.toFixed(3)}
                  </span>
                </div>
              );
            })}
            <p className="text-[9px] mt-3 leading-relaxed" style={{ color: "#555", fontFamily: MONO }}>
              Every row is the same two sides with a different result. Where the sign flips is the
              break-even score — the margin this player has to beat to gain rating.
            </p>
          </SectionCard>
        </div>
      </div>
    </main>
  );
}
