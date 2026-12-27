// The sidebar: Needs you, Organisation, In flight, Backlog. Drawn again from each data message; nothing is kept
// but which details the CEO opened.
'use strict';

const app = document.getElementById('app');
const ui = vscodeApi.getState() || { open: {} };
let data = null;

window.addEventListener('message', (e) => {
  const m = e.data;
  if (m && m.type === 'data') {
    data = m.data;
    sawSent.clear();
    render();
  }
});
post({ type: 'ready' });

const store = { ui, save: () => vscodeApi.setState(ui), render: () => render() };

function render() {
  if (!data) {
    return;
  }
  // Each data message redraws the view; keep the CEO's place in a text box they are typing in.
  const act = document.activeElement;
  const keep = act && act.dataset && act.dataset.key ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd, top: act.scrollTop } : null;
  const was = liveRegion.textContent;
  clearSentAnswers(data, ui, store.save);
  clearCommittedDrafts(data, ui, store.save);
  announceSince(data, was);
  draw(data);
  if (keep) {
    restoreFocus(app, keep);
  }
  focusAnswer(app, ui, store.save);
  focusDesk(app, ui, store.save, keep);
}

/** The sidebar shows the first few of each list; the rest are one click away in the full tab. */
const TOP = 4;

/** A section's title with its count: "4 of 11" opens the full tab, where the list is whole. */
function sectionHead(title, shown, total, tab, hot) {
  const n = Math.min(shown, total);
  const label = total > n ? n + ' of ' + total : String(total);
  return h('h2', {}, title,
    h('button', { class: 'count link-count' + (hot || ''), title: tab === 'ceo' ? 'Open the CEO page' : 'Open the board', 'aria-label': label + ' ' + title.toLowerCase() + '. ' + (tab === 'ceo' ? 'Open the CEO page' : 'Open the board'), onclick: () => post({ type: 'openTab', tab }) }, label),
    total > n ? h('button', { class: 'link small more', onclick: () => post({ type: 'openTab', tab }) }, tab === 'ceo' ? 'all on the CEO page' : 'all on the board') : null);
}

/** A group's title in Needs you with its count; "4 of 11" and a link to the CEO page when the sidebar shows a part. */
function groupHead(title, shown, total) {
  return h('h3', { class: 'group' }, title,
    h('button', { class: 'count link-count', title: 'Open the CEO page', 'aria-label': (total > shown ? shown + ' of ' + total : total) + ' ' + title.toLowerCase() + '. Open the CEO page', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, total > shown ? shown + ' of ' + total : String(total)),
    total > shown ? h('button', { class: 'link small more', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, 'all on the CEO page') : null);
}

// Organisation: at rest a role is two lines and its bar, then its live agents. A warning takes the sentence's place.

/** A sidebar shows this many of a role's agents; the rest are on the role's page. */
const AGENTS_SHOWN = 4;
/** An agent with no write for this long is said to be quiet: a fact, not a judgement. */
const QUIET_MS = 10 * 60000;
/** One quiet for longer than this has no row in the sidebar. */
const ROW_QUIET_MS = 60 * 60000;

/** "4 min", "2 h 6 min", "3 d". */
function shortSpan(ms) {
  return ms < 60000 ? '<1 min' : ms >= 48 * 3600000 ? Math.floor(ms / 86400000) + ' d' : spanText(ms);
}

/** 558550 -> "559k", as the gauge's readings are written. */
function shortLine(n) {
  return n >= 1000000 ? Number((n / 1000000).toFixed(2)) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n);
}

/** How many of a role's live agents are at work: a quiet one is shown, and not counted. */
function atWorkOf(r) {
  return r.subAgentsAtWork ?? busySubs(r.subAgents || []).length;
}

/** One short word for the first line. The counts by kind are on its hover; each agent's kind is on its row. */
function shortWord(r, seated, now) {
  const n = atWorkOf(r);
  if (n && (r.activity === 'supervising' || r.activity === 'draining')) {
    return r.activity + ' ' + n;
  }
  // The line under the bar says it already; and with no seat file at all, the note above the roles does.
  if ((r.past && (r.activity === 'past the short-step line' || r.activity === 'at the hand-over line')) || (!seated && r.activity === 'no seat')) {
    return '';
  }
  // A sub-project's card may word it further ("no window found", "last seen 3h ago").
  const word = activityWord(r);
  return word === 'idle' && r.lastActivity && now - r.lastActivity >= 60000 ? word + ' ' + shortSpan(now - r.lastActivity) : word;
}

/** The reading against its hand-over line: "212k / 330k", or "42% / 60%" on the earlier gauge. */
function readingPart(r, word) {
  const said = pctText(r);
  if (!said || said === word) {
    return null;
  }
  let used = said;
  let line = null;
  if (!r.sub && r.pct !== null && r.pct !== undefined) {
    if (r.form === 'v2.7') {
      const mark = (r.marks || []).find((m) => m.kind === 'line' && m.tokens);
      if (mark) {
        used = said.replace(/ tokens$/, '');
        line = shortLine(mark.tokens);
      }
    } else {
      line = r.lineAt + '%';
    }
  }
  return h('span', { class: 'pct ' + pctClass(r), title: r.session && !r.sub ? gaugeTitle(r) : null }, used, line ? h('span', { class: 'of' }, ' / ' + line) : null);
}

/** The dot, the name, the word and the reading. A sub-project's window is matched by inference, and is marked so. */
function firstLine(r, seated, now) {
  const word = shortWord(r, seated, now);
  return h('div', { class: 'row first' },
    h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: activityWord(r) }),
    h('button', { class: 'link grow ellipsis', 'data-key': 'role-' + r.seat, title: 'Open the ' + r.label + ' page', onclick: () => post({ type: 'openTab', tab: 'role:' + r.seat }) }, r.label),
    r.sub && r.sub.windowFound ? h('span', { class: 'tag src', title: r.sub.why }, 'inferred') : null,
    word ? h('span', { class: 'word muted', title: activityWord(r) }, word) : null,
    readingPart(r, word));
}

/** One sentence, cut to one line, the whole on hover. */
function saidLine(text, cls) {
  return text ? h('div', { class: 'small ellipsis said' + (cls ? ' ' + cls : ''), title: text }, text) : null;
}

/** One live agent: kind, lane or title, phase, running time. The row opens its page; the rest is on hover. */
function agentRow(r, a, now) {
  const quietFor = a.lastWrite && now - a.lastWrite >= QUIET_MS ? now - a.lastWrite : 0;
  const doing = quietFor ? 'quiet ' + shortSpan(quietFor) : a.phase || '';
  // With no phase, a dash keeps the column, and says why.
  const noPhase = doing ? '' : a.transcript ? 'no phase on record' : 'its transcript is not on this machine';
  const running = a.startedAt ? shortSpan(now - a.startedAt) : '';
  const say = kindSaid(a) + (a.lane ? ', lane ' + a.lane : '') + ': ' + a.title + ', ' + (doing || noPhase) + (running ? ', running ' + running : '');
  const step = a.step ? stepText(a.step) : '';
  return h('li', {},
    h('div', Object.assign({ class: 'agent', 'data-key': 'agent-' + r.seat + '-' + a.id, title: say + (step ? '\nLatest step: ' + step : '') + '\nOpens its page' },
      pressable(() => openAgent(r, a), 'Open the page of the ' + say)),
      h('span', { class: 'akind' }, a.kind),
      kindMark(a),
      h('span', { class: 'aname ellipsis' }, a.lane || a.title),
      h('span', { class: 'ameta' },
        h('span', { class: quietFor ? 'quiet' : 'phase', title: noPhase || null }, doing || '\u2013'),
        running ? h('span', { class: 'muted' }, running) : null)));
}

/** A role's live agents, shown without a click: the quiet ones first, so none that needs a look is in "and N more". */
function agentList(r, now) {
  const all = r.subAgents || [];
  if (!all.length) {
    return null;
  }
  const quietFirst = (a) => (a.lastWrite && now - a.lastWrite >= QUIET_MS ? 0 : 1);
  // Quiet for over an hour, one has no row here: it is likely gone, though no record says so. It is counted in the more.
  const long = (a) => !!a.lastWrite && now - a.lastWrite > ROW_QUIET_MS;
  const shown = all.filter((a) => !long(a)).sort((a, b) => quietFirst(a) - quietFirst(b)).slice(0, AGENTS_SHOWN);
  const more = (r.subAgentsTotal ?? all.length) - shown.length;
  const gone = all.filter(long).length;
  // Said so that the long-quiet ones are plainly among the more, not besides them.
  const which = gone < more ? gone + ' of them ' : more === 2 ? 'both ' : more > 2 ? 'all ' : '';
  const said = !gone ? 'and ' + more + ' more' : shown.length || more > gone ? 'and ' + more + ' more, ' + which + 'quiet over 1 h' : gone + ' quiet over 1 h';
  return h('ul', { class: 'agents small' },
    shown.map((a) => agentRow(r, a, now)),
    more ? h('li', {}, h('button', { class: 'link', 'data-key': 'more-' + r.seat, 'aria-label': said + '. Open the ' + r.label + '\'s page, which lists them', onclick: () => openSubAgents(r) }, said)) : null);
}

/**
 * compact-roleopt on one line: how far it is, and the step that is open now. What it still lacks is on hover and said
 * to a screen reader. A locked step is not offered: its state is said instead. The whole set opens with a link.
 */
function compactLine(r) {
  const c = r.compact;
  const i = c.steps.findIndex((s) => s.state !== 'done');
  const st = c.steps[i];
  const locked = st.state === 'locked';
  const lacks = [locked ? st.why : st.say, st.note].filter(Boolean).join(' ');
  const lacksId = 'line-' + r.seat + '-lacks';
  const step = locked
    ? h('span', { class: 'muted', title: lacks }, st.say)
    : h('button', { class: 'btn mini step', 'data-key': 'step-' + r.seat + '-' + st.kind, title: lacks + '\n' + stepHint(r, st.kind), 'aria-describedby': lacksId, onclick: () => post({ type: 'step', kind: st.kind, seat: r.seat }) },
      STEP_NAMES[st.kind], st.kind === 'compact' ? h('span', { class: 'unproven' }, ' (not yet proven by hand)') : null);
  return h('div', { class: 'compact-line small', role: 'group', 'aria-label': 'compact-roleopt for the ' + r.label, title: c.last || null },
    h('span', { class: 'muted' }, 'compact-roleopt: step ' + (i + 1) + ' of ' + c.steps.length),
    step,
    h('span', { class: 'sr-only', id: lacksId }, lacks),
    st.confirm ? h('button', { class: 'link', 'data-key': 'step-' + r.seat + '-' + st.kind + '-confirm', title: (st.kind === 'save' ? 'Only if you know the file is pushed, or needs no push.' : 'Only if you saw the window take the notice.') + ' You are asked once more.', onclick: () => post({ type: st.kind === 'save' ? 'confirmPush' : 'confirmPrepare', seat: r.seat }) },
      st.kind === 'save' ? 'Confirm it yourself' : 'It answered: confirm') : null,
    setToggle(r, false),
    st.warn ? h('div', { class: 'step-warn' }, st.warn) : null);
}

/** Opens a role's whole compact-roleopt set here, or folds it back to its line. */
function setToggle(r, open) {
  const key = 'btns:' + r.seat;
  return h('button', { class: 'link small', 'data-key': 'set-' + r.seat, 'aria-expanded': String(open), 'aria-label': (open ? 'Show one line of' : 'Show all of') + ' the compact-roleopt steps for the ' + r.label,
    onclick: () => { ui.open[key] = !open; store.save(); render(); } }, open ? 'one line' : 'all steps');
}

/** A sub-project's Team Lead: no gauge bar and no steps. Its window and its board row are on hover and on its page. */
function leadEntry(r, seated, now) {
  const window = r.sub.windowFound ? '\n' + NO_GAUGE + '; window inferred. ' + r.sub.why : '';
  const row = r.sub.rowSrc ? '\nNamed on the board: ' + r.sub.rowSrc.file + (r.sub.rowSrc.line ? ':' + r.sub.rowSrc.line : '') : '';
  return h('div', { class: 'role sublead', title: r.label + ': ' + activityWord(r) + (r.status ? '. ' + r.status : '') + window + row + (r.model ? '\nModel: ' + r.model : '') },
    firstLine(r, seated, now),
    // A doubt about the window is the one line then; the status is on hover.
    r.sub.doubt ? saidLine(r.sub.doubt, 'warn') : saidLine(r.status),
    agentList(r, now));
}

function draw(d) {
  clear(app);
  // No button row here: the view's own title bar has Map, Timeline, Board, Refresh and Help, and names the project.
  if (d.project.others) {
    app.appendChild(h('p', { class: 'muted small which' }, 'Showing ', h('b', {}, d.project.folder), ', one of ' + (d.project.others + 1) + ' ATRIO projects in this window. ',
      h('button', { class: 'link', onclick: () => post({ type: 'selectProject' }) }, 'Switch')));
  }

  if (!d.ok) {
    app.appendChild(h('div', { class: 'banner bad' }, 'The panel could not read the project: ', d.error || 'unknown error', '. ', h('button', { class: 'link', onclick: () => post({ type: 'refresh' }) }, 'Try again')));
    return;
  }
  if (!d.trusted) {
    app.appendChild(h('div', { class: 'banner' }, 'This folder is not trusted. The panel shows the board records only: no git history, no transcripts, no delivery to a terminal or a model.'));
  }

  // Needs you: the sidebar is the essence, the first few; the CEO page holds them all.
  // Each decision is one line (its feature and effect) until opened, so a long list stays calm to read.
  // Two groups, each counted: Decisions (with an answer box) and Your next steps (nothing asked yet, no box).
  const c = needsCounts(d);
  const needs = h('section', {}, h('h2', {}, 'Needs you',
    c.headline ? h('button', { class: 'count link-count headline' + (c.decisions ? ' hot' : ''), title: 'Open the CEO page', 'aria-label': c.headline + '. Open the CEO page', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, c.headline) : null));
  const desk = d.desk;
  if (desk) {
    if (!c.decisions && !c.other && !desk.strays.length) {
      needs.appendChild(h('p', { class: 'muted small' }, 'Nothing needs your answer.'));
    }
  } else if (c.noList) {
    needs.appendChild(h('p', { class: 'muted small' }, c.noList + '.'));
  } else if (!c.headline) {
    needs.appendChild(h('p', { class: 'muted small' }, c.other ? 'No decision waits on the board\'s list.' : NOTHING_WAITING));
  }
  const groups = [[desk ? 'Also asked, with no ID' : 'Decisions', c.listed, d.needs.filter((n) => n.listed)], [NAMED_ELSEWHERE, c.other, d.needs.filter((n) => !n.listed)]]
    .map(([title, total, all]) => ({ title, total, top: all.slice(0, TOP) }));
  // One decision open at a time: opening one folds the others, so the list never fills the sidebar.
  const asks = desk ? deskShown(d, ui, TOP) : [];
  const ids = groups.flatMap((g) => g.top.map((n) => n.id)).concat(asks.map((a) => 'ask:' + a.id));
  if (desk) {
    append(needs, deskMoved(d, store));
    deskSidebar(needs, d, asks, ids, store);
    if (!c.listed && c.other) {
      needs.appendChild(h('h3', { class: 'group' }, 'Also asked, with no ID'));
    }
  }
  for (const g of groups.filter((x) => x.total)) {
    needs.appendChild(groupHead(g.title, g.top.length, g.total));
    for (const n of g.top) {
      needs.appendChild(needCard(n, d, store, { fold: true, accordion: ids }));
    }
  }
  if (c.next) {
    needs.appendChild(groupHead('Your next steps', Math.min(TOP, d.ceoNext.length), c.next));
    needs.appendChild(nextStepsList(d.ceoNext.slice(0, TOP), 'small'));
  }
  app.appendChild(needs);

  // Organisation. With no seat file on this machine, the roles are only read, so no buttons.
  const leads = d.teamLeads || [];
  const atWork = d.roles.concat(leads).reduce((n, r) => n + atWorkOf(r), 0);
  const org = h('section', { class: 'org' }, h('h2', {}, 'Organisation', atWork ? h('span', { class: 'at-work' }, countOf(atWork, 'agent') + ' at work') : null));
  const seated = d.roles.some((r) => r.session);
  if (!seated) {
    org.appendChild(h('p', { class: 'muted small' }, 'No seat file on this machine names a window, so the roles are only read here.'));
  }
  // With more than one Team Lead they are grouped under their count; the CTO and the Architect show once, above.
  const teamCount = d.roles.filter((r) => r.kind === 'tl').length + leads.length;
  let headed = teamCount < 2;
  for (const r of d.roles.concat(leads)) {
    if (!headed && r.kind === 'tl') {
      org.appendChild(h('h3', { class: 'group' }, 'Team Leads (' + teamCount + ')'));
      headed = true;
    }
    if (r.sub) {
      org.appendChild(leadEntry(r, seated, d.builtAt));
      continue;
    }
    // compact-roleopt shows by itself, as one line, when a role nears its line or a step is done; the role's page has it always.
    const near = !!r.session && (r.alarm || r.handedOff || (r.pct !== null && r.pct !== undefined && r.pct >= r.soonAt) || r.compact.steps.some((s) => s.state === 'done'));
    // While a warning shows (a line passed, a gauge fault), it is the one sentence; the status is on hover.
    const said = r.noWindow || (r.session && !r.past && !r.fault ? r.status : '');
    // The model goes in the hover: it is how the role runs, not what it is doing.
    org.appendChild(h('div', { class: 'role' + (seated ? '' : ' compact'), title: r.label + ': ' + activityWord(r) + (r.status ? '. ' + r.status : '') + (r.gaugeNote ? '\nGauge: ' + r.gaugeNote : '') + (r.model ? '\nModel: ' + r.model : '') },
      firstLine(r, seated, d.builtAt),
      r.session ? gaugeBar(r) : null,
      pastLine(r),
      r.fault ? h('div', { class: 'note gauge-fault' }, 'Gauge: ' + r.fault) : null,
      saidLine(said),
      agentList(r, d.builtAt),
      !near ? null : ui.open['btns:' + r.seat] ? [compactSet(r, true), h('div', {}, setToggle(r, true))] : compactLine(r)));
  }
  // A row of the sub-projects' table that is no Team Lead of its own is not dropped without a word.
  for (const n of d.teamNotes || []) {
    org.appendChild(h('p', { class: 'muted small wrap' }, 'Sub-project "' + n.name + '": ' + n.why + ' ', srcLink(n.src, 'its row on the board')));
  }
  app.appendChild(org);

  if (d.steps.length) {
    const st = h('section', {}, h('h2', {}, 'Your recent steps'));
    st.appendChild(h('ul', { class: 'plain small steps' }, d.steps.slice(0, 4).map(stepLine)));
    app.appendChild(st);
  }

  // In flight
  const flying = d.inFlight.length + d.inFlightMore;
  const fl = h('section', {}, sectionHead('In flight', TOP, flying, 'board'));
  if (!d.inFlight.length) {
    fl.appendChild(h('p', { class: 'muted small' }, 'No brief is open.'));
  }
  for (const b of d.inFlight.slice(0, TOP)) {
    fl.appendChild(h('div', { class: 'item', title: b.title + (b.boardKey ? '\nOpens it on the Board' : ''), ...pressable(() => (b.boardKey ? post({ type: 'openTab', tab: 'board', focus: b.boardKey }) : post({ type: 'open', src: b.src })), b.id + ': ' + b.title) },
      h('div', { class: 'grow' },
        // The brief's title first, its id muted after; lane lines without worktree or machine paths.
        h('div', { class: 'ellipsis' }, b.title, ' ', h('span', { class: 'id muted', title: b.id }, shortId(b.id))),
        h('div', { class: 'small muted ellipsis', title: b.state }, noPaths(b.state)),
        b.lanes && b.lanes.length ? h('div', { class: 'small ellipsis lanes-line', title: b.lanes.map((l) => l.name + ': ' + l.state).join('\n') },
          b.lanes.map((l) => l.name + (l.state ? ': ' + noPaths(l.state) : '')).join(' \u00b7 ')) : null)));
  }
  app.appendChild(fl);

  // Backlog
  const bl = h('section', {}, sectionHead('Backlog', d.backlog.length, d.backlogTotal, 'board'));
  if (!d.backlogTotal) {
    bl.appendChild(h('p', { class: 'muted small' }, 'No open item on the backlog.'));
  }
  for (const b of d.backlog) {
    bl.appendChild(h('div', { class: 'item', title: b.title + (b.key ? '\nOpens it on the Board' : ''), ...pressable(() => (b.key ? post({ type: 'openTab', tab: 'board', focus: b.key }) : post({ type: 'open', src: b.src })), (b.level ? b.level + ', ' : '') + b.num + ': ' + b.title) },
      h('span', { class: 'lvl ' + b.level }, b.level || '?'),
      h('span', { class: 'id' }, b.num),
      h('span', { class: 'grow ellipsis' }, b.title),
      h('span', { class: 'size' }, b.size)));
  }
  app.appendChild(bl);

  // Footer
  const foot = h('div', { class: 'foot' });
  if (d.guard) {
    foot.appendChild(h('div', {}, guardDot(d.guard)));
  }
  foot.appendChild(h('div', {}, h('button', { class: 'link', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, 'CEO page'), d.ceoPage ? null : h('span', {}, ' (none on record)')));
  for (const w of d.warnings) {
    foot.appendChild(h('div', { class: 'wrap' }, w));
  }
  foot.appendChild(h('div', {}, (d.project.version ? 'ATRIO v' + d.project.version + ' \u00b7 ' : '') + 'Read at ' + clock(d.builtAt)));
  app.appendChild(foot);
}

