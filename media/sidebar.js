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

function toggle(key) {
  ui.open[key] = !ui.open[key];
  vscodeApi.setState(ui);
  render();
}

function render() {
  if (!data) {
    return;
  }
  const d = data;
  clear(app);
  app.appendChild(h('div', { class: 'head' },
    h('span', { class: 'title grow ellipsis', title: d.project.name }, (d.project.version ? 'ATRIO v' + d.project.version : 'ATRIO standard')),
    btn('Map', () => post({ type: 'openTab', tab: 'map' }), 'mini', 'Open the activity map'),
    btn('Timeline', () => post({ type: 'openTab', tab: 'timeline' }), 'mini', 'Open the five-day timeline'),
    btn('\u21bb', () => post({ type: 'refresh' }), 'mini icon', 'Read the records again')));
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

  // Needs you
  const needs = h('section', {}, h('h2', {}, 'Needs you', h('span', { class: 'count' + (d.needs.length ? ' hot' : '') }, String(d.needs.length))));
  if (!d.needs.length) {
    needs.appendChild(h('p', { class: 'muted small' }, 'No record shows anything waiting on you.'));
  }
  for (const n of d.needs.slice(0, 6)) {
    const open = !!ui.open['need:' + n.id];
    needs.appendChild(h('div', { class: 'card ask' },
      h('div', { class: 'wrap' }, n.question),
      n.inferred ? h('div', { class: 'note' }, 'Read from the CTO\'s state file, not a recorded decision; it may be out of date.') : null,
      open && n.detail ? h('div', { class: 'note wrap' }, n.detail) : null,
      h('div', { class: 'btns' },
        btn('Answer the ' + roleName(n.askRole), () => post({ type: 'answer', needId: n.id }), 'primary mini', 'Your own words, delivered to that window; you see them before they go.'),
        n.detail ? btn(open ? 'Less' : 'More', () => toggle('need:' + n.id), 'mini') : null,
        srcLink(n.src))));
  }
  if (d.needs.length > 6) {
    needs.appendChild(h('button', { class: 'link small', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, 'and ' + (d.needs.length - 6) + ' more on the CEO page'));
  }
  app.appendChild(needs);

  // Organisation
  const org = h('section', {}, h('h2', {}, 'Organisation'));
  for (const r of d.roles) {
    const subs = subAgentLine(r);
    const open = !!ui.open['role:' + r.seat];
    org.appendChild(h('div', { class: 'role', title: r.label + ': ' + r.activity + (r.status ? '. ' + r.status : '') },
      h('div', { class: 'row' },
        h('span', { class: 'dot ' + (ACTIVITY_CLASS[r.activity] || ''), title: r.activity }),
        h('button', { class: 'link grow ellipsis', title: 'Open the ' + r.label + ' page', onclick: () => post({ type: 'openTab', tab: 'role:' + r.seat }) }, r.label),
        h('span', { class: 'pct ' + pctClass(r) }, pctText(r))),
      r.session ? gaugeBar(r) : null,
      h('div', { class: 'small' },
        h('span', { class: 'muted' }, r.activity), ' \u00b7 ',
        h('span', { class: 'wrap' }, r.status || ''),
        r.model ? h('span', { class: 'muted' }, ' \u00b7 ' + r.model) : null),
      r.fault ? h('div', { class: 'note', style: { color: 'var(--bad)' } }, 'Gauge: ' + r.fault) : null,
      subs ? h('div', { class: 'small' }, h('button', { class: 'link', onclick: () => toggle('role:' + r.seat) }, subs)) : null,
      open ? subAgentList(r) : null,
      roleButtons(r, d.settings, true)));
  }
  app.appendChild(org);

  if (d.steps.length) {
    const st = h('section', {}, h('h2', {}, 'Your recent steps'));
    st.appendChild(h('ul', { class: 'plain small steps' }, d.steps.slice(0, 4).map(stepLine)));
    app.appendChild(st);
  }

  // In flight
  const fl = h('section', {}, h('h2', {}, 'In flight', h('span', { class: 'count' }, String(d.inFlight.length + d.inFlightMore))));
  if (!d.inFlight.length) {
    fl.appendChild(h('p', { class: 'muted small' }, 'No brief is open.'));
  }
  for (const b of d.inFlight) {
    fl.appendChild(h('div', { class: 'item', title: b.title, onclick: () => post({ type: 'open', src: b.src }) },
      h('div', { class: 'grow' },
        h('div', { class: 'ellipsis' }, h('span', { class: 'id' }, b.id.replace(/^[a-z]+-/, '')), ' \u00b7 ', b.title),
        h('div', { class: 'small muted ellipsis', title: b.state }, b.state),
        b.lanes && b.lanes.length ? h('div', { class: 'small ellipsis', title: b.lanes.map((l) => l.name + ': ' + l.state).join('\n') },
          b.lanes.map((l) => l.name + (l.state ? ': ' + l.state : '')).join(' \u00b7 ')) : null)));
  }
  if (d.inFlightMore) {
    fl.appendChild(h('p', { class: 'muted small' }, 'and ' + d.inFlightMore + ' older, still open on the board'));
  }
  app.appendChild(fl);

  // Backlog
  const bl = h('section', {}, h('h2', {}, 'Backlog', d.backlogTotal ? h('span', { class: 'muted' }, d.backlog.length < d.backlogTotal ? 'top ' + d.backlog.length + ' of ' + d.backlogTotal : String(d.backlogTotal)) : null));
  if (!d.backlogTotal) {
    bl.appendChild(h('p', { class: 'muted' }, 'No open item on the backlog.'));
  }
  for (const b of d.backlog) {
    bl.appendChild(h('div', { class: 'item', title: b.title, onclick: () => post({ type: 'open', src: b.src }) },
      h('span', { class: 'lvl ' + b.level }, b.level || '?'),
      h('span', { class: 'id' }, b.num),
      h('span', { class: 'grow ellipsis' }, b.title),
      h('span', { class: 'size' }, b.size)));
  }
  if (d.backlogAccepted) {
    bl.appendChild(h('p', { class: 'muted small' }, d.backlogAccepted === 1 ? '1 accepted item stays on the backlog with its measured cost; it is not listed here.' : d.backlogAccepted + ' accepted items stay on the backlog with their measured cost; they are not listed here.'));
  }
  app.appendChild(bl);

  // Footer
  const foot = h('div', { class: 'foot' });
  if (d.guard) {
    foot.appendChild(h('div', {}, d.guard.hookInSettings ? 'Role guard: hook set in ' + d.guard.src.file + (d.guard.interpreterSet ? '' : ' (ATRIO_PY not set locally)') : 'Role guard: no hook in the project settings'));
  }
  foot.appendChild(h('div', {}, h('button', { class: 'link', onclick: () => post({ type: 'openTab', tab: 'ceo' }) }, 'CEO page'), d.ceoPage ? null : h('span', {}, ' (none on record)')));
  for (const w of d.warnings) {
    foot.appendChild(h('div', { style: { color: 'var(--warn)' } }, w));
  }
  foot.appendChild(h('div', {}, 'Read at ' + clock(d.builtAt)));
  app.appendChild(foot);
}

function roleName(kind) {
  return { cto: 'CTO', architect: 'Architect', tl: 'Team Lead' }[kind] || kind;
}
