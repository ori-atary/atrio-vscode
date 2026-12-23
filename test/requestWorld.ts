// A project with requests, for the request page's tests: the sample project with made-up request files, asks and a
// lane file on top, and two more sub-agents in the Team Lead's window.

import * as fs from 'fs';
import * as path from 'path';
import { FIXTURES, SID, makeMachine, makeProject } from './helpers';

/** Named on lane E1's state line. */
export const WORKER = 'a1b2c3d4e5f60718a';
/** On lane E2 by its title only. */
export const TITLED = 'b2b2c3d4e5f60718b';
/** Recorded on lane Intake of a brief the backlog does not list as in flight; its title and prompt name neither. */
export const INTAKE = 'a5e0c8d21f947b36a';
/** A reviewer whose title names lane Labels. */
export const REVIEWER = 'd4d4d4d4d4d4d4d4d';
/** Recorded on lane E3, which serves nothing, whatever its title says. */
export const ELSEWHERE = 'c3c3c3c3c3c3c3c3c';

export function requestWorld(now: number): { workspace: string; machine: string } {
  const workspace = makeProject({ now });
  const machine = makeMachine({ now });
  fs.cpSync(path.join(FIXTURES, 'requestPage'), workspace, { recursive: true });
  const proj = path.join(machine, 'projects', 'sample-project');
  const subs = path.join(proj, SID.tl, 'subagents');
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const build = 'Build for brief demo-20261215-1.';
  const calls = [
    ['toolu_w2', WORKER, 'Lane E1: the export command', build, 'atrio-worker'],
    ['toolu_w3', TITLED, 'Lane E2: the docs page', build, 'atrio-worker'],
    ['toolu_w4', INTAKE, 'Count the rows, step 1', 'Do the first step.', 'atrio-worker'],
    ['toolu_w5', REVIEWER, 'Review the Labels step', 'Look at it.', 'atrio-reviewer'],
    ['toolu_w6', ELSEWHERE, 'Lane E2 cleanup', build, 'atrio-worker'],
  ];
  const file = path.join(proj, `${SID.tl}.jsonl`);
  const was = fs.statSync(file);
  for (const [call, agent, description, prompt, type] of calls) {
    fs.appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: at(12), message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'Agent', input: { description, prompt, subagent_type: type, run_in_background: true } }] } }) + '\n');
    fs.writeFileSync(path.join(subs, `agent-${agent}.meta.json`), JSON.stringify({ agentType: type, description, toolUseId: call, requestShape: 'background' }));
    fs.writeFileSync(path.join(subs, `agent-${agent}.jsonl`), JSON.stringify({ type: 'assistant', isSidechain: true, agentId: agent, timestamp: at(2), message: { role: 'assistant', model: 'model-a', content: [{ type: 'tool_use', id: 's1', name: 'Bash', input: { command: 'x', description: 'Run the export tests' } }] } }) + '\n');
    const t = new Date(now - 60_000);
    fs.utimesSync(path.join(subs, `agent-${agent}.jsonl`), t, t);
  }
  fs.utimesSync(file, was.atime, was.mtime);
  return { workspace, machine };
}
