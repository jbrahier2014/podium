// College Football Playoff bracket and win chances.
//
// Built from ESPN's postseason "CFP" week, which lists all 11 playoff games (with
// "TBD" where a team isn't decided yet), so nothing here is typed in by hand.
//
// The 12-team format (2024 on): seeds 1-4 get byes; seeds 5-8 host 12-9 in the first
// round; the quarterfinals are 1 v 8/9, 2 v 7/10, 3 v 6/11 and 4 v 5/12; the 1/4 side
// meets in one semifinal and the 2/3 side in the other. ESPN doesn't list seeds, so
// they come from the committee ranks on the games: the four bye teams in rank order
// are 1-4, the first-round hosts in rank order are 5-8, and each visitor is 17 minus
// its host's seed.
//
// Win chances: the Predictor ratings (the same model as the Ratings screen's matchup
// predictor), with home field for first-round campus games and neutral sites after.
// A live game uses ESPN's live win probability when there is one. Odds of reaching
// each round are worked out exactly over every way the bracket can go.

import { getScoreboard } from './index.js';
import { etDay } from '../util/time.js';

export const ROUNDS = ['r1', 'qf', 'sf', 'final'];
export const ROUND_NAME = { r1: 'First round', qf: 'Quarterfinal', sf: 'Semifinal', final: 'National championship' };
export const ROUND_TAB = { r1: '1st round', qf: 'Quarters', sf: 'Semis', final: 'Final' };

const roundOf = (note = '') => (/first round/i.test(note) ? 'r1' : /quarterfinal/i.test(note) ? 'qf'
  : /semifinal/i.test(note) ? 'sf' : /national championship/i.test(note) ? 'final' : null);
// "College Football Playoff Quarterfinal at the Vrbo Fiesta Bowl" -> "Fiesta Bowl"
const bowlOf = (note = '') => { const m = note.match(/(\w+) Bowl\b/); return m ? `${m[1]} Bowl` : null; };
// ESPN fills undecided spots with a "TBD" team (negative id)
export const isReal = (s) => !!s?.team && Number(s.team.id) > 0;
const rankOf = (s) => s?.team?.rank ?? 99;

/** The season's playoff games from ESPN (empty before the bracket is set). */
export async function getCfpGames({ force = false } = {}) {
  const pick = (r) => r.games.filter((g) => roundOf(g.note));
  let r = await getScoreboard('cfb', { seasonType: 3, week: 999, force });
  let games = pick(r);
  if (!games.length) { r = await getScoreboard('cfb', { seasonType: 3, week: 1, force }); games = pick(r); }
  return { games, year: r.year, savedAt: r.savedAt, stale: r.stale };
}

/**
 * The bracket: { teams: Map id -> team (with seed, record), seeds: [null, team1..team12],
 *   matches: { id -> match }, byRound: { r1: [...], qf, sf, final } (each round in date order) }
 * A match: { id, round, game (ESPN game or null), bowl, slots: [slot, slot], winner (team id) }
 * A slot: { seed } (a team) or { from: match } (that match's winner).
 * Returns null until the 12-team bracket is set.
 */
export function buildBracket(games) {
  const by = (r) => games.filter((g) => roundOf(g.note) === r).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const r1 = by('r1'); const qf = by('qf'); const sf = by('sf'); const fin = by('final')[0] || null;
  if (r1.length !== 4 || qf.length !== 4 || !r1.every((g) => isReal(g.home) && isReal(g.away))) return null;

  const teams = new Map();
  const seeds = [null];
  const add = (s, seed) => { const t = { ...s.team, seed, record: s.record }; teams.set(t.id, t); seeds[seed] = t; };
  [...r1].sort((a, b) => rankOf(a.home) - rankOf(b.home)).forEach((g, i) => { add(g.home, 5 + i); add(g.away, 12 - i); });
  const r1Ids = new Set(teams.keys());
  const byes = qf.map((g) => ({ g, s: [g.home, g.away].find((s) => isReal(s) && !r1Ids.has(s.team.id)) })).filter((x) => x.s);
  if (byes.length !== 4) return null;
  byes.sort((a, b) => rankOf(a.s) - rankOf(b.s)).forEach((x, i) => add(x.s, 1 + i));
  // Records as of each team's latest game
  for (const g of [...r1, ...qf, ...sf, ...(fin ? [fin] : [])]) {
    for (const s of [g.home, g.away]) if (isReal(s) && s.record && teams.has(s.team.id)) teams.get(s.team.id).record = s.record;
  }

  const matches = {};
  const mk = (id, round, game, slots) => (matches[id] = { id, round, game, bowl: game ? bowlOf(game.note) : null, slots, winner: null });
  const r1m = {};
  for (const g of r1) { const host = teams.get(g.home.team.id).seed; r1m[host] = mk(`r1-${host}`, 'r1', g, [{ seed: host }, { seed: 17 - host }]); }
  const qfm = {};
  byes.forEach((x, i) => { const b = 1 + i; qfm[b] = mk(`qf-${b}`, 'qf', x.g, [{ seed: b }, { from: r1m[9 - b] }]); });
  // Semifinals: ESPN's game for each side is the one a team from that side is in; until
  // one is, which bowl hosts which side isn't known
  const sideIds = (bs) => new Set(bs.flatMap((b) => [b, 9 - b, 8 + b]).map((s) => seeds[s].id));
  const sides = { a: sideIds([1, 4]), b: sideIds([2, 3]) };
  const find = (ids) => sf.find((g) => [g.home, g.away].some((s) => isReal(s) && ids.has(s.team.id))) || null;
  let ga = find(sides.a); let gb = find(sides.b);
  if (sf.length === 2) { if (ga && !gb) gb = sf.find((g) => g !== ga); else if (gb && !ga) ga = sf.find((g) => g !== gb); }
  const sfa = mk('sf-a', 'sf', ga, [{ from: qfm[1] }, { from: qfm[4] }]);
  const sfb = mk('sf-b', 'sf', gb, [{ from: qfm[2] }, { from: qfm[3] }]);
  sfa.options = sfb.options = ga ? null : sf; // the two semifinal games, while unassigned
  mk('final', 'final', fin, [{ from: sfa }, { from: sfb }]);

  const bracket = { teams, seeds, matches, byRound: {} };
  // Winners: from finished games, or (as a backstop) from a later game ESPN has filled in
  for (const m of Object.values(matches)) m.winner = winnerOf(bracket, m);
  for (const m of Object.values(matches)) {
    for (const sl of m.slots) if (sl.from && !sl.from.winner && m.game) {
      const ids = slotTeams(bracket, sl);
      const there = [m.game.home, m.game.away].find((s) => isReal(s) && ids.includes(s.team.id));
      if (there) sl.from.winner = there.team.id;
    }
  }
  const when = (m) => (m.game ? Date.parse(m.game.start) : Infinity);
  for (const r of ROUNDS) bracket.byRound[r] = Object.values(matches).filter((m) => m.round === r).sort((a, b) => when(a) - when(b));
  return bracket;
}

function winnerOf(br, m) {
  const g = m.game;
  if (!g || g.status.state !== 'post' || !g.status.completed || !isReal(g.home) || !isReal(g.away)) return null;
  const w = g.home.winner ? g.home : g.away.winner ? g.away : g.home.score > g.away.score ? g.home : g.away.score > g.home.score ? g.away : null;
  return w && br.teams.has(w.team.id) ? w.team.id : null;
}

/** Every team that could fill a slot (ids). */
export function slotTeams(br, slot) {
  if (slot.seed) return [br.seeds[slot.seed].id];
  return slot.from.slots.flatMap((s) => slotTeams(br, s));
}

/** The team in a slot once it's decided (or null). */
export function slotTeam(br, slot) {
  if (slot.seed) return br.seeds[slot.seed];
  return slot.from.winner ? br.teams.get(slot.from.winner) : null;
}

/**
 * Win chances over the whole bracket.
 *   pWin(aId, bId, hostId) -> chance team a beats team b (hostId: the home team, or null)
 * Returns {
 *   win(m):        Map teamId -> chance that team wins match m (from where things stand)
 *   slot(sl):      Map teamId -> chance that team fills the slot
 *   reach(id, r):  chance the team plays in round r
 *   title(id):     chance the team wins it all
 *   alive(id):     still in it
 * }
 */
export function bracketOdds(br, pWin) {
  const memo = new Map();
  const slot = (sl) => (sl.seed ? new Map([[br.seeds[sl.seed].id, 1]]) : win(sl.from));
  function win(m) {
    if (memo.has(m.id)) return memo.get(m.id);
    const out = new Map();
    if (m.winner) out.set(m.winner, 1);
    else {
      const A = slot(m.slots[0]); const B = slot(m.slots[1]);
      const g = m.game;
      const host = g && !g.neutral && isReal(g.home) ? g.home.team.id : null;
      const liveWp = g?.status.state === 'in' && g.winProbHome != null && isReal(g.home) && isReal(g.away) ? g.winProbHome / (g.winProbHome > 1 ? 100 : 1) : null;
      for (const [a, pa] of A) {
        for (const [b, pb] of B) {
          let p = pWin(a, b, host);
          if (liveWp != null && [g.home.team.id, g.away.team.id].includes(a) && [g.home.team.id, g.away.team.id].includes(b)) {
            p = g.home.team.id === a ? liveWp : 1 - liveWp;
          }
          out.set(a, (out.get(a) || 0) + pa * pb * p);
          out.set(b, (out.get(b) || 0) + pa * pb * (1 - p));
        }
      }
    }
    memo.set(m.id, out);
    return out;
  }
  const reach = (id, r) => {
    let p = 0;
    for (const m of br.byRound[r]) for (const sl of m.slots) p += slot(sl).get(id) || 0;
    return p;
  };
  const final = br.byRound.final[0];
  const title = (id) => win(final).get(id) || 0;
  const alive = (id) => title(id) > 0 || (final.winner === id);
  return { win, slot, reach, title, alive };
}

/** The match a team plays (or would play) in a round, if any. */
export function matchFor(br, id, round) {
  return br.byRound[round].find((m) => m.slots.some((sl) => slotTeams(br, sl).includes(id))) || null;
}

/** Where a team went out: { match, by } or null if it's still alive (or won it all). */
export function eliminated(br, id) {
  for (const r of ROUNDS) {
    const m = matchFor(br, id, r);
    if (!m || !m.winner) continue;
    const inIt = m.slots.some((sl) => slotTeam(br, sl)?.id === id);
    if (inIt && m.winner !== id) return { match: m, by: br.teams.get(m.winner) };
  }
  return null;
}

/** A few words for the Scores tile: "Starts Dec 18", "Live now", "Next: Jan 1", "Georgia won" (null if no bracket). */
export async function cfpStatus() {
  const { games } = await getCfpGames();
  const br = buildBracket(games);
  if (!br) return null;
  const fin = br.byRound.final[0];
  if (fin.winner) return `${br.teams.get(fin.winner).short} won`;
  if (games.some((g) => g.status.state === 'in' && isReal(g.home) && isReal(g.away))) return 'Live now';
  const next = ROUNDS.flatMap((r) => br.byRound[r]).find((m) => !m.winner && m.game);
  if (!next) return null;
  const day = etDay(next.game.start).replace(/^\w+, /, '');
  return br.byRound.r1.some((m) => m.winner) ? `Next: ${day}` : `Starts ${day}`;
}
