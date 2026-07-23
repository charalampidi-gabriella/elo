// ─── Rating engine (shared by every page) ───────────────────────────────────────
// The algorithm lives here and ONLY here: the combined workbench replays a whole
// generated log through it, the single-match page runs exactly one match through it.
// Anything that recomputes rating movement must call into this module — never
// reimplement the math in a page, or the two views will silently disagree.

// Internal Elo scale: Elo = USTA × ELO_PER_USTA. The win-prob divisor and gradient
// span are derived from it so a scale change preserves calibration (see KORTA_INTEGRATION.md).
export const ELO_PER_USTA = 400;
export const toElo = (u: number) => u * ELO_PER_USTA;
export const toUsta = (e: number) => Math.round(e) / ELO_PER_USTA;

// Internal expectation used by BOTH rating algorithms (the standard Elo curve).
// 4×EPU divisor ⇒ a 2-level USTA gap ≈ 76% win prob.
export function expectedScore(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / (4 * ELO_PER_USTA)));
}

// Steeper "real-world" win probability used ONLY to generate match outcomes.
// 0.3×EPU → a half-level gap (½·EPU Elo) ≈ 98% win, a full level ≈ ~100%.
const GEN_DIV = 0.3 * ELO_PER_USTA;
export function trueWinProb(ra: number, rb: number) {
  return 1 / (1 + Math.pow(10, (rb - ra) / GEN_DIV));
}

export const GRADIENT_SPAN = ELO_PER_USTA; // 1.0-level gap → pure UTR: a full level up must win decisively or lose points
export function gradientWeight(ra: number, rb: number) {
  return Math.min(Math.max(Math.abs(ra - rb) / GRADIENT_SPAN, 0), 1);
}

// The gradient score, broken into the parts it blends. sGradient() returns only `s`;
// this is the same computation with the intermediate terms exposed so a UI can show
// the working without re-deriving (and possibly mis-deriving) it.
export type SBreakdown = { s: number; utrS: number; np: number; win: number; w: number };
export function sComponents(sets: SetScore[], ra: number, rb: number): SBreakdown {
  const g = totalGames(sets);
  const total = g.a + g.b;
  if (total === 0) return { s: 0.5, utrS: 0.5, np: 0.5, win: 0.5, w: gradientWeight(ra, rb) };
  const utrS = g.a / total;                          // margin (UTR-style) — always games
  const win = winTerm(sets);                         // NP "win" — the MATCH result
  const np = 0.5 * win + 0.5 * utrS;
  const w = gradientWeight(ra, rb);                  // win term fades to 0 as the gap → 1 level
  return { s: (1 - w) * np + w * utrS, utrS, np, win, w };
}
export function sGradient(sets: SetScore[], ra: number, rb: number) {
  return sComponents(sets, ra, rb).s;
}

export const APP_BASE_K = 32;
export const APP_H = 10; // K half-life in matches — step halves by 10 matches; also the trustworthy/veteran threshold
// K is in Elo units; scale it with the Elo scale so per-match USTA movement is unchanged.
export const K_SCALE = ELO_PER_USTA / 100; // 100 = the scale the K slider (10–40) was calibrated on
export const effK = (baseK: number, n: number, H: number) => K_SCALE * baseK / (1 + n / H);

// Every player is "sure" (proof-based signup) but gets a CALIBRATION head-start: a
// newcomer moves faster than the plain K-decay would allow, and the boost fades with
// experience — gone by ~2H matches, once real match evidence has accumulated.
// This is the old confidence boost flipped in sign: −H/2 effective experience at the
// very start (≈2× K), easing to 0 by 2H matches.
export function effExp(p: { exp?: number } | undefined, n: number, H: number) {
  const matches = (p?.exp ?? 0) + n;
  const fade = Math.max(0, 1 - matches / (2 * H));
  const calib = (H / 2) * fade; // bigger movement in the beginning
  return matches - calib;
}

export type SetScore = { a: number; b: number };
export type Player = { id: string; name: string; usta: number; exp?: number };
// Teams are arrays: 1 id each = singles, 2 ids each = doubles. The replay treats both
// uniformly — a team's rating is its members' average, and the team delta is split equally.
export type Match = { id: string; teamA: string[]; teamB: string[]; sets: SetScore[] };
export type Format = "singles" | "doubles" | "both";

export const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

export function totalGames(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({ a: acc.a + s.a, b: acc.b + s.b }), { a: 0, b: 0 });
}
// Raw count of sets each side leads/won, over whatever sets it is given. For the match
// RESULT use winTerm() — it filters to completed sets first.
export function setsWon(sets: SetScore[]) {
  return sets.reduce((acc, s) => ({
    a: acc.a + (s.a > s.b ? 1 : 0),
    b: acc.b + (s.b > s.a ? 1 : 0),
  }), { a: 0, b: 0 });
}
export const scoreLabel = (sets: SetScore[]) => sets.map(s => `${s.a}-${s.b}`).join(", ");
// The match result term (omega), and ONLY the match result. Decided by COMPLETED sets:
// an unfinished set is games played, not a set won. Without this filter a player who
// wins 6-3 and then trails 2-4 when they stop reads as having DRAWN (0-4 reads as an
// outright loss), while someone who walks off 3-1 up in a decider is credited with
// winning the match. Games from a partial set still count - through the margin term,
// which is where they belong.
export function winTerm(sets: SetScore[]) {
  const s = setsWon(completedSets(sets));
  return s.a > s.b ? 1 : s.a < s.b ? 0 : 0.5; // level completed sets => undecided
}
export function ustaLabel(usta: number) {
  // NTRP number is the centre of its sub-band (X.X-mid = X.X exactly).
  const base = Math.round(usta * 2) / 2;
  const delta = usta - base;
  if (delta < -1 / 12) return `${base.toFixed(1)}-low`;
  if (delta > 1 / 12) return `${base.toFixed(1)}-high`;
  return `${base.toFixed(1)}`;
}

// ─── Evidence weighting ─────────────────────────────────────────────────────────
// Rec players often just go out, hit for a while and stop at 4-2. That is a REAL
// result with less evidence behind it — not a broken match — so it counts, in
// proportion to how much was actually played.
//
// Korta rule: a COMPLETED SET is a full match. One-setters are how rec tennis is
// actually played, so 6-4 carries the same weight as 6-4 6-3 — no one is penalised
// for playing the shorter format. Only an UNFINISHED session is discounted, at
// games / GAMES_PER_SET.
//
// The same weight is applied to K (how far the rating moves) AND to n (how much
// experience the player banks). Both must use the same unit, or a player who only
// logs short sessions racks up match count without evidence and freezes early.
export const GAMES_PER_SET = 10; // 6-4 — the denominator for an unfinished session

// 6-0…6-4, 7-5, 8-6, 12-10 are finished; 5-4, 4-2, 6-5, 6-6 are somebody stopping early.
// NOTE: no tiebreak clause. Korta does not play tiebreaks, so sets run on advantage —
// which makes 7-6 an advantage set ABANDONED at 7-6, not a finished one. 7-5 still
// qualifies through the two-game margin.
export function isCompletedSet(s: SetScore) {
  const hi = Math.max(s.a, s.b), lo = Math.min(s.a, s.b);
  return hi >= 6 && hi - lo >= 2;
}
export const completedSets = (sets: SetScore[]) => sets.filter(isCompletedSet);
export function matchEvidence(sets: SetScore[], gamesPerSet = GAMES_PER_SET) {
  if (sets.some(isCompletedSet)) return 1; // any completed set ⇒ a full match
  const g = totalGames(sets);
  return Math.min(1, (g.a + g.b) / Math.max(1, gamesPerSet));
}

// ─── Non-zero replay over the match log ─────────────────────────────────────────
// Each player moves by their OWN K_eff, so a match's deltas don't cancel (Σ≠0):
// newbies and veterans converge at their own pace. Within a team the delta is split
// equally between partners, so singles is just the team-size-1 case.
export type ReplayOut = { elo: Record<string, number>; n: Record<string, number>; timeline: Record<string, number[]> };
// `n` is banked EVIDENCE, not a match count — fractional once weighting is on.
export type ReplayOpts = { weightByEvidence?: boolean; gamesPerSet?: number };

export function replay(
  players: Player[], matches: Match[], baseK: number, H: number, opts: ReplayOpts = {},
): ReplayOut {
  const { weightByEvidence = true, gamesPerSet = GAMES_PER_SET } = opts;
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
    // How much of a match this was. Scaling both sides by the same factor leaves the
    // per-match Sa + Sb = 1 property untouched — it only changes the step size.
    const ev = weightByEvidence ? matchEvidence(m.sets, gamesPerSet) : 1;
    m.teamA.forEach(id => { elo[id] += kOf(id) * ev * signal / m.teamA.length; });
    m.teamB.forEach(id => { elo[id] -= kOf(id) * ev * signal / m.teamB.length; });
    [...m.teamA, ...m.teamB].forEach(id => { n[id] += ev; });
    players.forEach(p => timeline[p.id].push(elo[p.id]));
  });

  return { elo, n, timeline };
}

// ─── Biased match generation ────────────────────────────────────────────────────
export function biasedSet(aWonSet: boolean, dominance: number): SetScore {
  const mean = (1 - dominance) * 4.5;
  let lg = Math.round(mean + (Math.random() - 0.5) * 3);
  lg = Math.min(5, Math.max(0, lg));
  let wg = lg === 5 ? 7 : 6;
  if (Math.random() < 0.07) { wg = 7; lg = 6; }
  return aWonSet ? { a: wg, b: lg } : { a: lg, b: wg };
}
// Who wins and how one-sided it is — shared by every match length.
function outcomeOdds(ra: number, rb: number) {
  const pA = trueWinProb(ra, rb);
  const aWins = Math.random() < pA;
  const favoriteWon = (pA >= 0.5) === aWins;
  const gap = Math.abs(pA - 0.5) * 2;
  const dominance = favoriteWon
    ? Math.min(1, gap * (0.7 + Math.random() * 0.5))
    : Math.random() * 0.25;
  return { aWins, dominance };
}

// How much tennis got played. "rec" is the casual case this app has to support: two
// people hit for a while and stop at 4-2 — no completed set, so it carries partial weight.
export type MatchLength = "full" | "set" | "rec" | "mix";

export function biasedMatchSets(ra: number, rb: number, length: MatchLength = "full"): SetScore[] {
  const kind: Exclude<MatchLength, "mix"> = length !== "mix" ? length
    // A plausible rec-club mix: mostly one-setters, some full matches, some hitarounds.
    : Math.random() < 0.5 ? "set" : Math.random() < 0.55 ? "full" : "rec";
  if (kind === "rec") return biasedShortSession(ra, rb);

  const { aWins, dominance } = outcomeOdds(ra, rb);
  if (kind === "set") return [biasedSet(aWins, dominance)];

  const threeSet = Math.random() < 0.05 + 0.45 * (1 - dominance);
  if (threeSet) {
    const dropFirst = Math.random() < 0.5;
    return dropFirst
      ? [biasedSet(!aWins, dominance), biasedSet(aWins, dominance), biasedSet(aWins, dominance)]
      : [biasedSet(aWins, dominance), biasedSet(!aWins, dominance), biasedSet(aWins, dominance)];
  }
  return [biasedSet(aWins, dominance), biasedSet(aWins, dominance)];
}

// A few games and then they stopped: 4–8 games, never a completed set (winner capped
// at 5) so it always lands in the partial-evidence branch.
export function biasedShortSession(ra: number, rb: number): SetScore[] {
  const { aWins, dominance } = outcomeOdds(ra, rb);
  const total = 4 + Math.floor(Math.random() * 5); // 4–8 games played
  const loserShare = Math.round((total / 2) * (1 - dominance));
  const lg = Math.min(Math.floor((total - 1) / 2), Math.max(0, loserShare));
  const wg = Math.min(5, total - lg);
  const lo = Math.min(wg - 1, lg);
  return [aWins ? { a: wg, b: lo } : { a: lo, b: wg }];
}
