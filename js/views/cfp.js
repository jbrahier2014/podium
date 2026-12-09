// College Football Playoff: the bracket round by round (swipe or tap the tabs), with
// each game's win chances, your teams' path in violet, a card per team you follow
// that's in the field, and everyone's chance to win it all. Tap a team for its path.
//   #/cfp
// Built from ESPN's playoff games (js/data/cfp.js), so it fills in as results come in.

import { h, clear, icon, ICONS, openSheet } from '../util/dom.js';
import { settings } from '../store/settings.js';
import { getRatings } from '../data/index.js';
import { getCfpGames, buildBracket, bracketOdds, slotTeams, slotTeam, matchFor, eliminated, isReal, ROUNDS, ROUND_NAME, ROUND_TAB } from '../data/cfp.js';
import { predictMatchup } from './ratings.js';
import { crest, badge, tabs, emptyState } from '../ui/components.js';
import { footText } from '../ui/format.js';
import { livePoller } from '../util/poller.js';
import { pctLabel } from '../util/prob.js';
import { etDay, etTime } from '../util/time.js';

const short = (t) => t.short || t.name;
// "Jan 1" (no weekday) where space is tight
const monthDay = (d) => etDay(d).replace(/^\w+, /, '');
const featuredIds = () => new Set(settings.get().featured.filter((t) => t.league === 'cfb').map((t) => String(t.id)));

export default {
  async render(ctx) {
    ctx.setTitle('Playoff');
    const sub = h('p', { class: 'page-sub' }, 'Bracket and title chances');
    const body = h('div', {}, h('div', { class: 'card' }, h('div', { class: 'skeleton', style: { height: '360px' } })));
    ctx.el.append(h('h1', { class: 'page-title' }, 'College Football Playoff'), sub, body);

    let games; let ratings;
    try {
      [games, ratings] = await Promise.all([getCfpGames(), getRatings('cfb').catch(() => null)]);
    } catch (err) {
      clear(body); body.append(h('div', { class: 'notice strong' }, `Couldn’t load the playoff games: ${err.message}`));
      return;
    }
    if (!ctx.isCurrent()) return;

    // Win chances from the Predictor ratings (neutral site unless a campus game)
    const rated = new Map((ratings?.teams || []).map((t) => [String(t.id), t]));
    const pWin = (a, b, host) => predictMatchup('cfb', ratings, rated.get(a) || { v: {} }, rated.get(b) || { v: {} }, host === a ? 'a' : host === b ? 'b' : 'n').prob;

    let round = null; // the round showing (kept across live refreshes)
    const draw = () => {
      const br = buildBracket(games.games);
      clear(body);
      if (!br) {
        body.append(h('div', { class: 'card' }, emptyState({ iconName: 'bracket', title: 'No bracket yet', text: 'The 12-team field is set on Selection Day in early December.' })));
        return;
      }
      const odds = ratings ? bracketOdds(br, pWin) : null;
      const env = { br, odds, mine: featuredIds() };
      const fin = br.byRound.final[0];
      sub.textContent = fin.winner ? `${short(br.teams.get(fin.winner))} won the national championship`
        : fin.game ? `${games.year ?? ''} season · Title game ${etDay(fin.game.start)}${fin.game.venue ? ` · ${fin.game.venue}` : ''}`.trim() : 'Bracket and title chances';
      if (!round) round = ROUNDS.find((r) => br.byRound[r].some((m) => !m.winner)) || 'final';

      // Your teams in the field
      for (const id of env.mine) if (br.teams.has(id)) body.append(myTeamCard(env, br.teams.get(id)));
      body.append(...roundsView(env, round, (r) => { round = r; }));
      if (odds) body.append(h('div', { class: 'group-label' }, 'Title chances'), titleList(env));
      body.append(h('p', { class: 'footnote' }, ratings
        ? `Win chances come from Podium’s Predictor ratings (as of ${ratings.asOf}), with home field for first-round campus games and neutral sites after. Live games use ESPN’s live win probability. Tap a team for its path.`
        : 'Win chances aren’t available right now (the ratings didn’t load). Tap a team for its path.'));
    };
    draw();

    const poller = livePoller({
      initial: games,
      isLive: (r) => r.games.some((g) => g.status.state === 'in'
        || (g.status.state === 'pre' && Date.parse(g.start) <= Date.now() + 120_000 && Date.parse(g.start) > Date.now() - 6 * 3600_000)),
      intervalMs: () => settings.get().refreshSeconds * 1000,
      tick: async () => {
        const r = await getCfpGames({ force: true });
        if (ctx.isCurrent()) { const y = scrollY; games = r; draw(); scrollTo(0, y); }
        return r;
      },
    });
    ctx.onCleanup(() => poller.stop());
  },
};

// ---------------------------------------------------------------- your team
function myTeamCard(env, t) {
  const { br, odds } = env;
  const out = eliminated(br, t.id);
  const champ = br.byRound.final[0].winner === t.id;
  const next = !out && !champ ? ROUNDS.map((r) => matchFor(br, t.id, r)).find((m) => m && !m.winner && m.slots.some((sl) => slotTeam(br, sl)?.id === t.id)) : null;
  let line;
  if (champ) line = 'National champions';
  else if (out) line = `Out: lost to ${short(out.by)} in the ${out.match.bowl || ROUND_NAME[out.match.round].toLowerCase()}`;
  else if (next) {
    const g = next.game;
    const where = next.bowl || ROUND_NAME[next.round];
    if (g?.status.state === 'in') {
      const me = g.home.team.id === t.id ? g.home : g.away; const them = me === g.home ? g.away : g.home;
      line = `Live: ${where} · ${me.score ?? 0}–${them.score ?? 0} vs ${them.team.abbr} · ${g.status.detail}`;
    } else line = `Next: ${where}${g ? ` · ${etDay(g.start)}` : ''} vs ${oppText(env, next, t.id)}`;
  }
  const big = champ ? 'Champs' : out ? 'Out' : odds ? pctLabel(odds.title(t.id)) : '–';
  return h('button', { class: 'card cfp-mine', type: 'button', onclick: () => openPath(env, t) },
    crest(t),
    h('span', { class: 'cm-text' },
      h('span', { class: 'cm-name' }, short(t)),
      h('span', { class: 'cm-sub' }, `${t.seed} seed${t.record ? ` · ${t.record}` : ''}`),
      line ? h('span', { class: 'cm-line' }, line) : null),
    h('span', { class: 'cm-odds' }, h('span', { class: `cm-pct${out ? ' out' : ''}` }, big), !out && !champ && odds ? h('span', { class: 'cm-k' }, 'to win it all') : null));
}

// The other side of a team's match, in words: "Iowa", "Tennessee or Iowa", "Fiesta Bowl winner"
function oppText(env, m, id) {
  const { br } = env;
  const sl = m.slots.find((s) => !slotTeams(br, s).includes(id));
  return slotName(br, sl);
}
function slotName(br, sl) {
  const t = slotTeam(br, sl);
  if (t) return short(t);
  const f = sl.from;
  if (f.round === 'r1') return f.slots.map((s) => short(slotTeam(br, s))).join(' or ');
  return f.bowl ? `${f.bowl} winner` : `${ROUND_NAME[f.round]} winner`;
}

// ---------------------------------------------------------------- rounds
function roundsView(env, current, onRound) {
  const { br } = env;
  const panels = ROUNDS.map((r) => h('section', { class: 'cfp-panel', dataset: { round: r }, 'aria-label': ROUND_NAME[r] },
    h('div', { class: 'cfp-when' }, roundWhen(br, r)),
    ...br.byRound[r].map((m) => matchCard(env, m, (to) => go(to)))));
  const strip = h('div', { class: 'cfp-rounds' }, panels);
  const bar = tabs(ROUNDS.map((r) => ({ id: r, label: ROUND_TAB[r] })), current, (r) => go(r, true), { label: 'Round' });
  bar.classList.add('cfp-tabs');

  let idx = ROUNDS.indexOf(current);
  const fit = () => { const p = panels[idx]; if (p) strip.style.height = `${p.offsetHeight}px`; };
  const mark = (i) => {
    idx = i; onRound(ROUNDS[i]); fit();
    bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.id === ROUNDS[i])));
  };
  function go(r, smooth = true) {
    const i = ROUNDS.indexOf(r);
    strip.scrollTo({ left: i * strip.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
    mark(i);
  }
  // Swiping: settle on the nearest round
  let t;
  strip.addEventListener('scroll', () => {
    clearTimeout(t);
    t = setTimeout(() => { const i = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth)); if (i !== idx) mark(i); }, 90);
  }, { passive: true });
  // Start on the current round once laid out; keep the height in step with images loading
  requestAnimationFrame(() => { strip.scrollLeft = idx * strip.clientWidth; fit(); });
  if ('ResizeObserver' in window) { const ro = new ResizeObserver(() => fit()); panels.forEach((p) => ro.observe(p)); }
  return [bar, strip];
}

function roundWhen(br, r) {
  const gs = br.byRound[r].map((m) => m.game).filter(Boolean);
  const opts = br.byRound[r].find((m) => m.options)?.options;
  const days = [...new Set((opts || gs).map((g) => etDay(g.start)))];
  const span = days.length > 1 ? `${days[0]} – ${days[days.length - 1]}` : days[0] || '';
  const extra = r === 'r1' ? 'At the higher seed' : r === 'final' ? (gs[0]?.venue || '') : '';
  return [span, extra].filter(Boolean).join(' · ');
}

function matchCard(env, m, go) {
  const { br, odds, mine } = env;
  const g = m.game;
  const both = m.slots.every((sl) => slotTeam(br, sl));
  const state = g?.status.state || 'pre';
  const scored = both && g && state !== 'pre' && isReal(g.home) && isReal(g.away);
  const title = m.round === 'r1' ? 'First round' : m.round === 'final' ? 'Championship'
    : `${m.bowl || (m.options ? m.options.map((o) => o.note.match(/(\w+) Bowl\b/)?.[1]).filter(Boolean).join(' or ') + ' Bowl' : ROUND_NAME[m.round])}`;
  const when = !g ? (m.options ? m.options.map((o) => monthDay(o.start)).join(' or ') : 'TBD')
    : state === 'in' ? null : state === 'post' ? g.status.detail : `${etDay(g.start)} · ${g.status.detail === 'TBD' ? 'TBD' : etTime(g.start)}`;
  const status = state === 'in' ? badge(`Live · ${g.status.detail}`, 'live') : badge(when, state === 'post' ? 'strong' : '');
  const href = g && both && isReal(g.home) && isReal(g.away) ? `#/game/cfb/${g.id}` : null;
  const head = h(href ? 'a' : 'div', { class: 'bm-head', href },
    h('span', { class: 'bm-title' }, title), status, href ? icon(ICONS.chevron) : null);

  const winP = odds ? odds.win(m) : null;
  const row = (sl) => {
    const t = slotTeam(br, sl);
    const ids = slotTeams(br, sl);
    const p = winP ? ids.reduce((s, id) => s + (winP.get(id) || 0), 0) : null;
    const path = [...mine].some((id) => ids.includes(id) && (!odds || (odds.slot(sl).get(id) || 0) > 0));
    const seedTxt = t ? t.seed : sl.from.round === 'r1' ? sl.from.slots.map((s) => s.seed).join('/') : '';
    let right;
    if (scored) {
      const s = [g.home, g.away].find((x) => x.team.id === t.id);
      right = h('span', { class: 'bm-score' }, s?.score ?? '');
    } else right = h('span', { class: 'bm-pct' }, m.winner ? '' : p == null ? '' : pctLabel(p));
    const ball = scored && state === 'in' && g.situation?.possession === t.id && !(g.situation.kickoff && !g.situation.downDistance);
    const loser = m.winner && t && m.winner !== t.id;
    if (t) {
      return h('button', { class: `bm-row${path ? ' mine' : ''}${loser ? ' loser' : ''}`, type: 'button', onclick: () => openPath(env, t) },
        h('span', { class: 'bm-seed' }, seedTxt), crest(t, 'sm'),
        h('span', { class: 'bm-name' }, short(t), t.record ? h('span', { class: 'rec' }, t.record) : null, ball ? footballIcon() : null),
        right);
    }
    // Not decided yet: who could be here, and tap through to that game's round
    const could = odds ? [...odds.slot(sl)].filter(([, q]) => q > 0.005).sort((a, b) => b[1] - a[1]) : ids.map((id) => [id, null]);
    const line = could.slice(0, 3).map(([id, q]) => `${br.teams.get(id).abbr}${q == null ? '' : ` ${pctLabel(q)}`}`).join(' · ') + (could.length > 3 ? ' · …' : '');
    return h('button', { class: `bm-row tbd${path ? ' mine' : ''}`, type: 'button', onclick: () => go(sl.from.round) },
      h('span', { class: 'bm-seed' }, seedTxt), h('span', { class: 'crest sm tbd', 'aria-hidden': 'true' }),
      h('span', { class: 'bm-name' }, slotName(br, sl), h('span', { class: 'bm-could' }, line)),
      right);
  };
  const foot = state === 'in' && g ? footText(g) : g ? [g.venue, g.broadcast].filter(Boolean).join(' · ') : null;
  return h('div', { class: `card bm${state === 'in' ? ' live' : ''}` }, head, row(m.slots[0]), row(m.slots[1]), foot ? h('div', { class: 'bm-foot' }, foot) : null);
}

function footballIcon() {
  const el = h('span', { class: 'sc-ball', role: 'img', 'aria-label': 'Has the ball' });
  el.innerHTML = '<svg viewBox="0 0 24 14" aria-hidden="true"><ellipse cx="12" cy="7" rx="11" ry="6.2" fill="currentColor"/>'
    + '<path d="M7.5 7h9M10 5.4v3.2M12 5.4v3.2M14 5.4v3.2" stroke="var(--surface)" stroke-width="1.3" stroke-linecap="round"/></svg>';
  return el;
}

// ---------------------------------------------------------------- title chances
function titleList(env) {
  const { br, odds, mine } = env;
  const fin = br.byRound.final[0];
  const lastRound = (id) => { const o = eliminated(br, id); return o ? ROUNDS.indexOf(o.match.round) : 9; };
  const rows = [...br.teams.values()].map((t) => ({ t, p: odds.title(t.id), out: eliminated(br, t.id) }))
    .sort((a, b) => (!!a.out - !!b.out) || (b.p - a.p) || (lastRound(b.t.id) - lastRound(a.t.id)) || (a.t.seed - b.t.seed));
  const top = Math.max(...rows.map((r) => r.p), 0.01);
  return h('div', { class: 'list cfp-odds' }, rows.map(({ t, p, out }) => h('button', {
    class: `co-row${mine.has(t.id) ? ' mine' : ''}${out ? ' out' : ''}`, type: 'button', onclick: () => openPath(env, t),
  },
  h('span', { class: 'bm-seed' }, t.seed), crest(t, 'sm'),
  h('span', { class: 'co-name' }, short(t)),
  h('span', { class: 'co-bar' }, out ? null : h('span', { style: { width: `${Math.max(2, (p / top) * 100)}%` } })),
  h('span', { class: 'co-pct' }, fin.winner === t.id ? 'Champs' : out ? `Out · ${out.match.round === 'r1' ? '1st rd' : out.match.round === 'qf' ? 'QF' : out.match.round === 'sf' ? 'SF' : 'Final'}` : pctLabel(p)))));
}

// ---------------------------------------------------------------- a team's path
function openPath(env, t) {
  const { br, odds } = env;
  const { body } = openSheet('Path to the title');
  const out = eliminated(br, t.id);
  const champ = br.byRound.final[0].winner === t.id;
  body.append(h('div', { class: 'cp-head' }, crest(t, 'lg'),
    h('div', { class: 'cp-id' },
      h('div', { class: 'cp-name' }, short(t)),
      h('div', { class: 'cp-sub' }, `${t.seed} seed${t.record ? ` · ${t.record}` : ''}`)),
    h('div', { class: 'cp-big' }, h('div', { class: 'cp-pct' }, champ ? 'Champs' : out ? 'Out' : odds ? pctLabel(odds.title(t.id)) : '–'),
      !out && !champ && odds ? h('div', { class: 'cp-k' }, 'to win it all') : null)));

  const steps = h('ol', { class: 'cp-steps' });
  for (const r of ROUNDS) {
    const m = matchFor(br, t.id, r);
    if (r === 'r1' && !m) { steps.append(step('done', ROUND_NAME.r1, null, 'Bye')); continue; }
    if (!m) continue;
    const g = m.game;
    const label = [m.round === 'final' ? ROUND_NAME.final : ROUND_NAME[m.round], m.bowl,
      g ? monthDay(g.start) : m.options ? m.options.map((o) => monthDay(o.start)).join(' or ') : null].filter(Boolean).join(' · ');
    const here = m.slots.some((sl) => slotTeam(br, sl)?.id === t.id);
    const mySlot = m.slots.find((sl) => slotTeams(br, sl).includes(t.id));
    const other = m.slots.find((sl) => sl !== mySlot);
    const opp = slotTeam(br, other);
    if (m.winner && here) {
      const me = g && [g.home, g.away].find((s) => s.team.id === t.id); const them = me && (me === g.home ? g.away : g.home);
      const won = m.winner === t.id;
      steps.append(step(won ? 'won' : 'lost', label, null, me && isReal(them) ? `${won ? 'W' : 'L'} ${me.score}–${them.score} vs ${short(them.team)}` : won ? 'Won' : 'Lost'));
      if (m.winner !== t.id) break;
      continue;
    }
    if (out) break;
    if (g?.status.state === 'in' && here && opp) {
      const me = [g.home, g.away].find((s) => s.team.id === t.id); const them = me === g.home ? g.away : g.home;
      const p = odds ? (odds.win(m).get(t.id) || 0) : null;
      steps.append(step('live', label, p == null ? null : `${pctLabel(p)} to win`, `Live: ${me.score ?? 0}–${them.score ?? 0} vs ${short(them.team)} · ${g.status.detail}`));
      continue;
    }
    const reachP = odds ? odds.reach(t.id, r) : null;
    const winIf = odds && reachP ? (odds.win(m).get(t.id) || 0) / reachP : null;
    let vs;
    if (opp) vs = `vs ${short(opp)}`;
    else if (odds) {
      const could = [...odds.slot(other)].filter(([, q]) => q > 0.005).sort((a, b) => b[1] - a[1]);
      vs = `vs ${could.slice(0, 3).map(([id, q]) => `${short(br.teams.get(id))} ${pctLabel(q)}`).join(' · ')}${could.length > 3 ? ' · …' : ''}`;
    } else vs = `vs ${slotName(br, other)}`;
    const lines = [vs];
    if (!here && reachP != null) lines.unshift(`${pctLabel(reachP)} to get here`);
    steps.append(step(here ? 'next' : 'later', label, winIf == null ? null : `${pctLabel(winIf)} to win`, ...lines));
  }
  if (champ) steps.append(step('won', 'National champions', null, `${br.teams.get(t.id).short} won it all`));
  body.append(steps, h('p', { class: 'footnote cp-note' }, odds
    ? 'Opponent chances are each team’s chance to be there. “To win” assumes this team gets there.'
    : 'Win chances aren’t available right now.'));
}

function step(kind, label, side, ...lines) {
  return h('li', { class: `cp-step ${kind}` },
    h('span', { class: 'cp-dot', 'aria-hidden': 'true' }),
    h('div', { class: 'cp-body' },
      h('div', { class: 'cp-label' }, label),
      ...lines.filter(Boolean).map((l) => h('div', { class: 'cp-line' }, l))),
    side ? h('div', { class: 'cp-side' }, side) : null);
}
