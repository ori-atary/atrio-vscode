// Reads a real ATRIO checkout with the panel's own readers and fails if the formats no longer parse.
// Usage: node tools/check-atrio.js <path to an ATRIO checkout>   (run `npm run compile-tests` first)
'use strict';
const path = require('path');
const fs = require('fs');
const root = path.resolve(process.argv[2] || '../atrio');
const out = path.join(__dirname, '..', 'out', 'src', 'data');
const { buildSnapshot } = require(path.join(out, 'snapshot.js'));
const { inFlight } = require(path.join(out, 'board.js'));

(async () => {
  const fail = [];
  if (!fs.existsSync(path.join(root, 'board', 'BACKLOG.md'))) fail.push('no board/BACKLOG.md in ' + root);
  const none = path.join(require('os').tmpdir(), 'atrio-check-none');
  const s = await buildSnapshot({
    root, trusted: true, readTranscripts: false, activityHours: 72, backlogTop: 4, now: Date.now(),
    machine: { claudeDir: none, gaugeDir: path.join(none, 'roleopt-state'), projectsDir: path.join(none, 'projects') },
  });
  if (s.warnings.length) fail.push('warnings: ' + s.warnings.join(' | '));
  if (!s.briefs.length) fail.push('no briefs parsed from board/');
  if (!s.roles.length) fail.push('no roles read');
  const flying = s.briefs.filter(inFlight);
  console.log('Standard version:', s.project.version || '(not found)');
  console.log('roles:', s.roles.map((r) => r.seat + '=' + r.activity).join(', '));
  console.log('briefs:', s.briefs.length, 'in flight:', flying.map((b) => b.id + ' (' + b.lanes.length + ' lanes)').join(', ') || 'none');
  console.log('needs:', s.needs.length, 'activity items:', s.activity.length);
  if (fail.length) { console.error('FAIL\n- ' + fail.join('\n- ')); process.exit(1); }
  console.log('OK');
})().catch((e) => { console.error(e); process.exit(1); });
