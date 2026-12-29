// Turning normalized games into Podium components and short, specific text.
// Voice rules applied here: lead with the result, numerals, en dash in scores,
// sentence case (badges are uppercased by CSS).

import { scoreCard } from './components.js';
import { LEAGUES } from '../leagues.js';
import { etDay, etTime, etISODate, relativeDayLabel } from '../util/time.js';

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Q3 4:12" (the badge adds "Live · "), "Final/OT", "Tomorrow · 4:25 PM" — the status badge text. */
export function statusText(g, { showDay = false } = {}) {
  if (g.status.state === 'in') return g.status.detail;
  if (g.status.state === 'post') return g.status.detail;
  if (!showDay || g.day === etISODate()) return g.status.detail;
  return `${relativeDayLabel(g.day)} · ${g.status.detail}`;
}

/** One line of context under the teams. */
export function footText(g) {
  if (g.league === 'chsl') return g.foot || null;
  const s = g.situation;
  if (g.league === 'mlb') {
    if (g.status.state === 'in' && s) {
      const outs = plural(s.outs, 'out');
      const bases = s.bases?.length ? `On ${s.bases.join(', ')}` : 'Bases empty';
      return `${outs} · ${bases}`;
    }
    if (g.status.state === 'pre' && (g.away.probable || g.home.probable)) {
      return `${g.away.probable || 'TBD'} vs ${g.home.probable || 'TBD'}`;
    }
    if (g.status.state === 'post' && g.decisions) {
      const d = g.decisions;
      return `W ${d.winner} · L ${d.loser}${d.save ? ` · S ${d.save}` : ''}`;
    }
    return null;
  }
  if (g.status.state === 'in' && s) {
    const poss = s.possession ? [g.home, g.away].find((x) => x.team.id === s.possession)?.team.abbr : null;
    // ESPN marks the kicking team as having the ball during a kickoff, so after a score
    // say "Kickoff" rather than "UTAH ball"; otherwise fill a missing down with the spot
    if (!s.downDistance && s.kickoff) return poss ? `${poss} kicking off` : 'Kickoff';
    const where = s.downDistance || (s.spot ? `at ${s.spot}` : null);
    const parts = [poss ? `${poss} ball` : null, where, s.redZone ? 'Red zone' : null].filter(Boolean);
    return parts.join(' · ') || null;
  }
  if (g.status.state === 'pre' && g.neutral && g.venue) return g.venue;
  return null;
}

// The team with the ball, in a live football game (none during a kickoff, when ESPN
// marks the kicking team)
const hasBall = (g, s) => g.status.state === 'in' && g.league !== 'mlb' && !!g.situation?.possession
  && String(g.situation.possession) === String(s.team.id) && !(g.situation.kickoff && !g.situation.downDistance);

const cardSide = (s, g) => ({
  ball: g ? hasBall(g, s) : false,
  name: s.team.short || s.team.name,
  abbr: s.team.abbr,
  color: s.team.color,
  logo: s.team.logo, plate: s.team.plate, logoBox: s.team.logoBox,
  score: s.score,
  record: s.record,
  rank: s.team.rank,
});

/**
 * A ScoreCard for a game.
 *   showLeague: prefix the overline with NFL / CFB / MLB (mixed lists)
 *   showDay:    include the day for upcoming games that aren't today
 */
/** The channel, short: "ABC, ESPN" (at most two; ESPN sometimes lists five). */
export function tvText(g) {
  const names = [...new Set(String(g.broadcast || '').split(',').map((x) => x.trim()).filter(Boolean))];
  return names.length ? names.slice(0, 2).join(', ') : null;
}

export function gameCard(g, { showLeague = false, showDay = false } = {}) {
  // The top line is the game's name (a bowl, a playoff round) when it has one; the
  // channel always goes in the bottom corner of upcoming and live games
  const context = [showLeague ? LEAGUES[g.league].name : null, g.note].filter(Boolean).join(' · ');
  const state = g.status.state === 'in' ? 'live' : g.status.state === 'post' ? 'final' : 'upcoming';
  return scoreCard({
    competition: context,
    status: state,
    clock: statusText(g, { showDay }),
    home: cardSide(g.home, g),
    away: cardSide(g.away, g),
    href: g.href !== undefined ? g.href : `#/game/${g.league}/${g.id}`,
    foot: footText(g),
    tv: state === 'final' ? null : tvText(g),
  });
}

/** "W 45–21 at Cardinals" from one team's point of view (null if not final). */
export function resultLine(g, teamId) {
  if (g.status.state !== 'post' || !g.status.completed) return null;
  const me = g.home.team.id === String(teamId) ? g.home : g.away;
  const opp = me === g.home ? g.away : g.home;
  const outcome = me.score > opp.score ? 'W' : me.score < opp.score ? 'L' : 'T';
  const where = g.neutral ? 'vs' : me === g.home ? 'vs' : 'at';
  return { outcome, text: `${me.score}–${opp.score} ${where} ${opp.team.short || opp.team.name}` };
}

/** "Today, 4:25 PM vs Packers" / "Sat, Oct 31, 12:00 PM at Navy". */
export function nextLine(g, teamId) {
  const me = g.home.team.id === String(teamId) ? g.home : g.away;
  const opp = me === g.home ? g.away : g.home;
  const where = g.neutral ? 'vs' : me === g.home ? 'vs' : 'at';
  const when = g.day === etISODate() ? 'Today' : etDay(g.start);
  const time = g.status.detail === 'TBD' ? 'TBD' : etTime(g.start);
  return `${when}, ${time} ${where} ${opp.team.short || opp.team.name}`;
}
