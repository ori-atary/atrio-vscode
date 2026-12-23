// What the page of one request is drawn from, and what ties a sub-agent to a request. Built only for the page that is
// open. A request is tied to a lane only by the lane's own "Serves" line. A worker is tied to a lane by its id on a
// state line; a lane known only from its title or the Board is said to be inferred.
// Both pages read the same lanes files, so that what one says the other says too.

import * as path from 'path';
import { Ask } from '../data/asks';
import { isWaiting } from '../actions/answerDesk';
import { briefOrder, inFlight } from '../data/board';
import { readText } from '../data/fsutil';
import { plain } from '../data/markdown';
import { LaneServing, MAX_LANES, RequestRecord, declaredLanes, lanesServing, requestView } from '../data/requests';
import { BriefView, RoleView, Snapshot, Source } from '../data/types';
import { subAgentCards, withLanes } from './viewModel';

export interface RequestWorker {
  /** The page of this sub-agent; absent where it is not listed now. */
  tab?: string;
  /** The first eight characters of its id, for one with no page. */
  short?: string;
  kind?: string;
  title?: string;
  /** What it does now, or how it ended. */
  phase?: string;
  step?: string;
  ended?: string;
  /** Its lane is known only from its title or the Board: no state line names its id. */
  inferred?: boolean;
}

export interface RequestPage {
  tab: string;
  number: string;
  /** Absent with no file of its own. */
  record?: Omit<RequestRecord, 'number' | 'briefs'>;
  /** What the backlog says, where there is no file. */
  row?: { title: string; said?: string; level?: string; size?: string; stage?: string; src: Source };
  /** What the page could not read whole. */
  notes?: string[];
  private: boolean;
  briefs: { id: string; title?: string; state?: string; src: Source }[];
  lanes: { brief: string; name: string; state?: string; src: Source; workers: RequestWorker[] }[];
  asks: { id: string; question: string; state: string; open: boolean; blocks?: boolean; closed?: string; src: Source }[];
}

export interface RequestContext {
  snapshot: Snapshot;
  root: string;
  readTranscripts: boolean;
  trusted: boolean;
}

export const REQUEST_NUMBER = /^[1-9]\d{0,6}$/;
const BRIEF_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{8}-\d+$/;
/** How many lanes files one page reads, and how much of each. */
const MAX_BRIEFS = 12;
const MAX_LANES_BYTES = 256 * 1024;
const MAX_INFERRED = 3;
const MAX_ROW = 4000;

function lanesFile(snapshot: Snapshot, brief: string): string {
  const file = (snapshot.briefs ?? []).find((b) => b.id === brief)?.src.file;
  return `${file ? path.posix.dirname(file) : 'board/briefs'}/${brief}/lanes.md`;
}

/**
 * The briefs whose lanes files a page reads, the same for a request and for a sub-agent: the page's own first, then
 * those of the sub-agents at work, those in flight, and the newest not yet accepted.
 */
function laneBriefs(ctx: RequestContext, own: (string | undefined)[]): string[] {
  const briefs = ctx.snapshot.briefs ?? [];
  const open = briefs.filter((b) => !b.accepted).sort(briefOrder).reverse();
  const all = [...own, ...listed(ctx).filter((a) => !a.ended).map((a) => a.brief), ...open.filter(inFlight).map((b) => b.id), ...open.map((b) => b.id)];
  return [...new Set(all.filter((b): b is string => !!b && BRIEF_ID.test(b)))].slice(0, MAX_BRIEFS);
}

async function readLanes(ctx: RequestContext, ids: string[]): Promise<{ lanes: LaneServing[]; notes: string[] }> {
  const notes: string[] = [];
  const read = await Promise.all(
    ids.map(async (id) => {
      const text = await readText(path.join(ctx.root, ...lanesFile(ctx.snapshot, id).split('/')), MAX_LANES_BYTES);
      if (text === null) {
        return [];
      }
      if (declaredLanes(text).length > MAX_LANES) {
        notes.push(`The lanes file of ${id} names more than ${MAX_LANES} lanes; only the first ${MAX_LANES} are read.`);
      }
      return lanesServing(text, id);
    }),
  );
  return { lanes: read.flat(), notes };
}

/** A whole word, as written: a lane's name in a sub-agent's title. */
const inTitle = (title: string, name: string) =>
  name.length >= 2 && !/^\d+$/.test(name) && new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(title);

/** The one lane of those read that a sub-agent is on by its title or the Board; none where two fit. */
function laneOf(a: { lane?: string; brief?: string; title?: string }, lanes: LaneServing[]): LaneServing | undefined {
  const pool = a.brief ? lanes.filter((l) => l.brief === a.brief) : lanes;
  const fit = pool.filter((l) => (a.lane ? l.name.toLowerCase() === a.lane.toLowerCase() : inTitle(a.title ?? '', l.name)));
  return fit.length === 1 ? fit[0] : undefined;
}

/** A backlog row's own words, whole, from its line: the cell under "Item". */
async function rowWords(ctx: RequestContext, src: Source, number: string): Promise<{ title: string; said?: string } | undefined> {
  const text = await readText(path.join(ctx.root, ...src.file.split('/')), 1024 * 1024);
  const rows = text?.split(/\r?\n/) ?? [];
  const at = (src.line ?? 0) - 1;
  const cells = (row: string) => row.split(/(?<!\\)\|/).map((c) => c.trim());
  let head = at;
  while (head > 0 && rows[head - 1]?.startsWith('|')) {
    head--;
  }
  const names = cells(rows[head] ?? '').map((c) => plain(c).toLowerCase());
  const column = names.findIndex((c) => c === 'item' || c === 'what');
  // The file may have changed since its line was read: another request's words are never shown.
  const num = plain(cells(rows[at] ?? '')[names.findIndex((c) => c === '#' || c === 'id' || c === 'item #')] ?? '', 20);
  if (num.replace(/^#/, '') !== number) {
    return undefined;
  }
  const raw = column < 0 ? '' : (cells(rows[at] ?? '')[column] ?? '').replace(/~~/g, '').replace(/\\\|/g, '|');
  if (!raw) {
    return undefined;
  }
  // The title is the bold part that opens the row, else its first sentence; the rest follows it, nothing left out.
  const bold = /^\*\*([^*]+)\*\*[\s:.]*/.exec(raw);
  const words = plain(bold ? raw.slice(bold[0].length) : raw, MAX_ROW);
  const first = bold ? undefined : /^([\s\S]+?[.!?])(?:\s+([\s\S]*))?$/.exec(words);
  const title = plain(bold ? bold[1] : first?.[1] ?? words, MAX_ROW).replace(/[:.]\s*$/, '');
  const said = bold ? words : first?.[2];
  return { title, ...(said ? { said } : {}) };
}

/** A worker's id as a lane file writes it, without a name before it. */
const bare = (id: string) => id.replace(/^(?:[A-Za-z]\w*-)*(?=[0-9a-f]{8,}$)/i, '').toLowerCase();

interface Listed {
  seat: string;
  id: string;
  agentId?: string;
  kind: string;
  title: string;
  lane?: string;
  brief?: string;
  phase?: string;
  step?: string;
  ended?: string;
}

/** The roles' sub-agents, live and ended today, each with its lane as the Board ties it. */
function listed(ctx: RequestContext): Listed[] {
  if (!ctx.trusted || !ctx.readTranscripts) {
    return [];
  }
  return ctx.snapshot.roles.flatMap((r: RoleView) => {
    const t = r.transcript;
    const tied = withLanes(subAgentCards(r), ctx.snapshot.board ?? []);
    return [
      ...tied.subAgents.map((a) => ({ seat: r.seat, id: a.id, agentId: t?.subAgents.find((x) => x.id === a.id)?.agentId, kind: a.kind, title: a.title, lane: a.lane, brief: a.brief, phase: a.phase, step: a.step?.text })),
      ...tied.endedToday.map((a) => ({ seat: r.seat, id: a.id, agentId: t?.endedToday?.find((x) => x.id === a.id)?.agentId, kind: a.kind, title: a.title, lane: a.lane, brief: (a as { brief?: string }).brief, ended: a.how })),
    ];
  });
}

/** The listed sub-agent a lane file's id names: the whole id, or a start of it that only one has. */
function named(all: Listed[], worker: string): Listed | undefined {
  const want = bare(worker);
  const exact = all.find((a) => a.agentId && bare(a.agentId) === want);
  const starts = all.filter((a) => a.agentId && bare(a.agentId).startsWith(want));
  return exact ?? (starts.length === 1 ? starts[0] : undefined);
}

const asWorker = (a: Listed, inferred?: boolean): RequestWorker => ({
  tab: `agent:${a.seat}:${a.id}`,
  kind: a.kind,
  title: a.title,
  phase: a.phase,
  step: a.step,
  ended: a.ended,
  ...(inferred ? { inferred } : {}),
});

export async function requestPage(ctx: RequestContext, number: string): Promise<RequestPage> {
  const s = ctx.snapshot;
  const record = s.requests?.find((r) => r.number === number);
  const card = s.board?.find((c) => c.key === 'row:' + number);
  const item = card ?? s.backlog.find((b) => b.num.replace(/^#/, '') === number);
  const page: RequestPage = { tab: `request:${number}`, number, private: !!record?.private, briefs: [], lanes: [], asks: [] };
  if (record) {
    const { number: _number, briefs: _briefs, ...rest } = record;
    page.record = rest;
  }
  // A private request shows its number and state, and that its words are private: nothing that could say them.
  if (page.private) {
    return page;
  }
  if (!record && item) {
    const words = await rowWords(ctx, item.src, number);
    page.row = { title: item.title, ...words, level: item.level, size: item.size, stage: card?.stage, src: item.src };
  }
  const own = [...(record?.briefs ?? []), card?.brief, ...(s.briefs ?? []).filter((b) => b.items?.includes(number)).map((b) => b.id)];
  const { lanes, notes } = await readLanes(ctx, laneBriefs(ctx, own));
  if (notes.length) {
    page.notes = notes;
  }
  const view = requestView(number, s.requests ?? [], lanes, s.asks?.asks ?? []);
  const all = listed(ctx);
  const brief = (id: string): BriefView | undefined => s.briefs.find((b) => b.id === id);
  const ids = [...new Set([...own.filter((b): b is string => !!b && BRIEF_ID.test(b)), ...view.briefs])].slice(0, MAX_BRIEFS);
  page.briefs = ids.map((id) => {
    const b = brief(id);
    return { id, title: b?.title, state: b ? (b.accepted ? 'accepted' : inFlight(b) ? 'in flight' : undefined) : undefined, src: b?.src ?? { file: `board/briefs/${id}.md` } };
  });
  // Recorded on any lane read, serving or not: such a sub-agent is not tied to another by its title.
  const recorded = recordedOn(all, lanes);
  const free = all.filter((a) => a.kind === 'worker' && !a.ended && !recorded.has(a)).map((a) => ({ a, lane: laneOf(a, lanes) }));
  page.lanes = view.lanes.map((l) => {
    const workers: RequestWorker[] = [];
    if (l.worker) {
      const now = named(all, l.worker);
      workers.push(now ? asWorker(now) : { short: bare(l.worker).slice(0, 8) });
    }
    // A reviewer or a helper on the lane does not work on the request: only workers, and a few.
    const here = free.filter((f) => f.lane?.brief === l.brief && f.lane.name === l.name);
    workers.push(...here.slice(0, MAX_INFERRED).map((f) => asWorker(f.a, true)));
    return { brief: l.brief, name: l.name, state: l.state?.text, src: { file: lanesFile(s, l.brief), ...(l.state ? { line: l.state.line } : {}) }, workers };
  });
  page.asks = view.asks.map((a: Ask) => ({ id: a.id, question: a.question, state: a.state, open: isWaiting(a), blocks: a.blocks, closed: a.closed, src: a.src }));
  return page;
}

const recordedOn = (all: Listed[], lanes: LaneServing[]) =>
  new Set(lanes.flatMap((l) => [l.worker, ...l.earlier].flatMap((w) => (w ? named(all, w) ?? [] : []))));

export interface AgentRequest {
  number: string;
  inferred: boolean;
  /** A reviewer reviews work on a request; only a worker works on it. */
  reviews?: boolean;
}

/**
 * The requests a sub-agent works on, as the records tie it: its id on a lane that says whom it serves; else, while it
 * is at work, the one lane its title or the Board puts it on, where that lane says so (inferred). Nothing where nothing
 * says it.
 */
export async function requestsOfAgent(
  ctx: RequestContext,
  agent: { agentId?: string; lane?: string; brief?: string; title?: string; kind?: string; ended?: boolean },
): Promise<AgentRequest[]> {
  if (!ctx.trusted || !ctx.readTranscripts) {
    return [];
  }
  const { lanes } = await readLanes(ctx, laneBriefs(ctx, [agent.brief]));
  const listedNow = listed(ctx);
  const known = listedNow.find((a) => !!agent.agentId && a.agentId === agent.agentId);
  const me: Listed = known ?? { seat: '', id: '', agentId: agent.agentId, kind: agent.kind ?? '', title: agent.title ?? '' };
  const all = known ? listedNow : [...listedNow, me];
  const served = (tied: LaneServing[]) => [...new Set(tied.flatMap((l) => l.serves))].filter((n) => REQUEST_NUMBER.test(n));
  // Recorded on a lane: a worker of that lane, whatever its title says.
  const mine = lanes.filter((l) => l.worker && named(all, l.worker) === me);
  if (mine.length || recordedOn(all, lanes).has(me)) {
    return served(mine).map((number) => ({ number, inferred: false }));
  }
  if (agent.ended || (agent.kind !== 'worker' && agent.kind !== 'reviewer')) {
    return [];
  }
  const lane = laneOf(agent, lanes);
  return served(lane ? [lane] : []).map((number) => ({ number, inferred: true, ...(agent.kind === 'reviewer' ? { reviews: true } : {}) }));
}
