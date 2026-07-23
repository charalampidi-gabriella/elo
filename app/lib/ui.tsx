// Shared presentational bits so every page looks like the same instrument.
export const MONO = "var(--font-mono), monospace";

export const PLAYER_COLORS = [
  "#CCFF00", "#00d4ff", "#ff6ec7", "#ffaa00", "#9d7bff", "#7bff9d", "#ff7b7b",
  "#7bffff", "#ffd47b", "#c77bff", "#ff8800", "#66e0a3", "#e066a3", "#a3a3ff",
  "#ffd166", "#06d6a0", "#ef476f", "#118ab2", "#f78c6b", "#c0c0c0",
];

export function SectionCard({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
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

// Evidence weighting is the knob both pages share: whether a part-played session
// counts less than a finished one, and how many games a finished one is worth.
export function EvidenceControls({ on, setOn, gamesPerSet, setGamesPerSet }: {
  on: boolean; setOn: (v: boolean) => void;
  gamesPerSet: number; setGamesPerSet: (v: number) => void;
}) {
  return (
    <div className="rounded p-2" style={{ background: "#0a0a0a", border: `1px solid ${on ? "#1d3320" : "#1a1a1a"}` }}>
      <div className="flex items-center gap-2">
        <button onClick={() => setOn(!on)}
          className="rounded px-2 py-0.5 text-[9px] tracking-[0.1em] uppercase"
          style={{
            fontFamily: MONO,
            background: on ? "#0d2a14" : "#0d0d0d",
            color: on ? "#66e0a3" : "#444",
            border: `1px solid ${on ? "#1d5c33" : "#1e1e1e"}`,
          }}>
          {on ? "weighting on" : "weighting off"}
        </button>
        <label className="ml-auto flex items-center gap-1 text-[8px] tracking-[0.1em] uppercase" style={{ color: "#444", fontFamily: MONO }}>
          games / set
          <input type="number" value={gamesPerSet} min={4} max={24} step={1} disabled={!on}
            onChange={e => setGamesPerSet(Math.max(4, Math.min(24, Number(e.target.value) || 4)))}
            className="rounded px-1 py-0.5 text-[10px] text-center outline-none"
            style={{ width: 36, background: "#0d0d0d", border: "1px solid #1e1e1e", color: on ? "#66e0a3" : "#333", fontFamily: MONO }} />
        </label>
      </div>
      <p className="text-[8px] mt-1.5 leading-relaxed" style={{ color: "#333", fontFamily: MONO }}>
        {on
          ? "a completed set = a full match. an unfinished session (4-2) counts games / this number, and banks the same fraction of experience."
          : "off: a 4-2 hitaround moves a rating as much as a full match."}
      </p>
    </div>
  );
}

// Header nav — the workbench is two pages now, so every page carries the same switcher.
const PAGES = [
  { href: "/", label: "combined" },
  { href: "/match", label: "single match" },
];

export function PageNav({ current }: { current: string }) {
  return (
    <div className="flex gap-1">
      {PAGES.map(p => {
        const active = p.href === current;
        return (
          <a key={p.href} href={p.href}
            className="rounded px-2 py-0.5 text-[9px] tracking-[0.1em] uppercase"
            style={{
              fontFamily: MONO,
              background: active ? "#06283a" : "#0d0d0d",
              color: active ? "#00d4ff" : "#444",
              border: `1px solid ${active ? "#0e4d6b" : "#1e1e1e"}`,
            }}>
            {p.label}
          </a>
        );
      })}
    </div>
  );
}
