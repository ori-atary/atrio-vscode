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
    render();
  }
});
post({ type: 'ready' });

const store = { ui, save: () => vscodeApi.setState(ui), render: () => render() };

function toggle(key) {
  ui.open[key] = !ui.open[key];
  vscodeApi.setState(ui);
  render();
}

function render() {
  if (!data) {
    return;
  }
  // Each data message redraws the view; keep the CEO's place in a text box they are typing in.
  const act = document.activeElement;
  const keep = act && (act.tagName === 'TEXTAREA' || act.tagName === 'BUTTON') && act.dataset.key ? { key: act.dataset.key, a: act.selectionStart, b: act.selectionEnd } : null;
  clearSentAnswers(data, ui, store.save);
  draw(data);
  if (keep) {
    const again = app.querySelector('[data-key="' + keep.key + '"]');
    if (again) {
      again.focus();
      if (again.setSelectionRange) {
        again.setSelectionRange(keep.a, keep.b);
      }
    }
  }
  focusAnswer(app, ui, store.save);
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

/** "1 worker running", "list", and the list when open: the same for a role and a sub-project's Team Lead. */
function subsPart(r) {
  const subs = subAgentLine(r);
  const open = !!ui.open['role:' + r.seat];
  return [
    subs ? h('div', { class: 'small subs-line' },
      h('button', { class: 'link', title: 'Open the ' + r.label + '\'s sub-agents', 'aria-label': subs + '. Open the ' + r.label + '\'s sub-agents', onclick: () => openSubAgents(r) }, subs),
      ' ',
      h('button', { class: 'link muted', 'aria-expanded': String(open), 'aria-label': (open ? 'Hide' : 'Show') + ' the list of sub-agents here', onclick: () => toggle('role:' + r.seat) }, open ? 'hide list' : 'list')) : null,
    open ? subAgentList(r) : null,
  ];
}

/** What it is doing: the activity, which opens its sub-agents while it waits on them. */
function activityPart(r) {
  return subAgentLine(r) && /^(supervising|draining)/.test(activityWord(r))
    ? h('button', { class: 'link sub-open', title: 'Open the ' + r.label + '\'s sub-agents', 'aria-label': activityWord(r) + '. Open the ' + r.label + '\'s sub-agents', onclick: () => openSubAgents(r) }, activityWord(r))
    : h('span', { class: 'muted' }, activityWord(r));
}

/** A sub-project's Team Lead: no gauge bar and no steps. */
function leadEntry(r) {
  return h('div', { class: 'role sublead', title: r.label + ': ' + activityWord(r) + (r.status ? '. ' + r.status : '') + (r.model ? '\nModel: ' + r.model : '') },
    h('div', { class: 'row' },
      h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: activityWord(r) }),
      h('button', { class: 'link grow ellipsis', title: 'Open the ' + r.label + ' page', onclick: () => post({ type: 'openTab', tab: 'role:' + r.seat }) }, r.label),
      pctSpan(r)),
    h('div', { class: 'small' }, activityPart(r), r.status ? ' \u00b7 ' : null, h('span', { class: 'wrap' }, r.status || ''), ' ', leadSource(r)),
    r.sub.doubt && r.sub.doubt !== r.status ? h('div', { class: 'small muted wrap' }, r.sub.doubt) : null,
    h('div', { class: 'small muted' }, leadWindow(r), r.sub.windowFound ? ' \u00b7 ' : null, srcLink(r.sub.rowSrc, 'its row on the board')),
    subsPart(r));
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
  if (c.noList) {
    needs.appendChild(h('p', { class: 'muted small' }, c.noList + '.'));
  } else if (!c.headline) {
    needs.appendChild(h('p', { class: 'muted small' }, c.other ? 'No decision waits on the board\'s list.' : NOTHING_WAITING));
  }
  const groups = [['Decisions', c.decisions, d.needs.filter((n) => n.listed)], [NAMED_ELSEWHERE, c.other, d.needs.filter((n) => !n.listed)]]
    .map(([title, total, all]) => ({ title, total, top: all.slice(0, TOP) }));
  // One decision open at a time: opening one folds the others, so the list never fills the sidebar.
  const ids = groups.flatMap((g) => g.top.map((n) => n.id));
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

  // Organisation: a line per role. The compact-roleopt set shows by itself when a role nears its line or a step of
  // the set is done; otherwise one link opens it. With no seat file on this machine, the roles are only read, so no buttons.
  const org = h('section', {}, h('h2', {}, 'Organisation'));
  const seated = d.roles.some((r) => r.session);
  if (!seated) {
    org.appendChild(h('p', { class: 'muted small' }, 'No seat file on this machine names a window, so the roles are only read here.'));
  }
  // With more than one Team Lead they are grouped under their count; the CTO and the Architect show once, above.
  const leads = d.teamLeads || [];
  const teamCount = d.roles.filter((r) => r.kind === 'tl').length + leads.length;
  let headed = teamCount < 2;
  for (const r of d.roles.concat(leads)) {
    if (!headed && r.kind === 'tl') {
      org.appendChild(h('h3', { class: 'group' }, 'Team Leads (' + teamCount + ')'));
      headed = true;
    }
    if (r.sub) {
      org.appendChild(leadEntry(r));
      continue;
    }
    const near = !!r.session && (r.alarm || r.handedOff || (r.pct !== null && r.pct !== undefined && r.pct >= r.soonAt) || r.compact.steps.some((s) => s.state === 'done'));
    const showBtns = near || !!ui.open['btns:' + r.seat];
    // The model goes in the hover: it is how the role runs, not what it is doing.
    org.appendChild(h('div', { class: 'role' + (seated ? '' : ' compact'), title: r.label + ': ' + activityWord(r) + (r.status ? '. ' + r.status : '') + (r.gaugeNote ? '\nGauge: ' + r.gaugeNote : '') + (r.model ? '\nModel: ' + r.model : '') },
      h('div', { class: 'row' },
        h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: activityWord(r) }),
        h('button', { class: 'link grow ellipsis', title: 'Open the ' + r.label + ' page', onclick: () => post({ type: 'openTab', tab: 'role:' + r.seat }) }, r.label),
        seated ? pctSpan(r) : h('span', { class: 'muted small' }, activityWord(r))),
      r.session ? gaugeBar(r) : null,
      pastLine(r),
      r.session ? h('div', { class: 'small' },
        // "supervising 2 workers, 1 reviewer" opens the role's tab on its Sub-agents section.
        activityPart(r), r.status ? ' \u00b7 ' : null,
        h('span', { class: 'wrap' }, r.status || '')) : null,
      // A role with no window has no status line, so why it has none is said on a line of its own.
      r.noWindow ? h('div', { class: 'small muted wrap' }, r.noWindow) : null,
      r.fault ? h('div', { class: 'note', style: { color: 'var(--bad)' } }, 'Gauge: ' + r.fault) : null,
      subsPart(r),
      !r.session ? null : showBtns ? compactSet(r, true) : null,
      r.session && !near ? h('div', { class: 'small' }, h('button', { class: 'link', 'data-key': 'set-' + r.seat, 'aria-expanded': String(showBtns), onclick: () => toggle('btns:' + r.seat) }, showBtns ? 'Hide compact-roleopt' : 'compact-roleopt')) : null));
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

