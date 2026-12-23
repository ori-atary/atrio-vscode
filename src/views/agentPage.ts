// What the page of one sub-agent is drawn from. It is built only for the sub-agent whose page is open, from the
// snapshot's row and the sub-agent's own transcript. The view names a role and a sub-agent's id; the file is found
// here. No prompt, command, path or output is in it.

import * as path from 'path';
import { AgentActivity, readAgentActivity } from '../data/agentActivity';
import { noFullPaths, readCap } from '../data/subagents';
import { BoardCard, EndedSubAgent, Snapshot, SubAgent, SubAgentEnd, SubAgentKind, TranscriptView } from '../data/types';
import { AgentRequest, requestsOfAgent } from './requestPage';
import { EndedCard, SubAgentCard, subAgentCards, withLanes } from './viewModel';

export interface AgentPage {
  tab: string;
  seat: string;
  id: string;
  /** 'unknown': no role lists this sub-agent now. 'noTranscript': its role's transcript is not on this machine. */
  state: 'ok' | 'untrusted' | 'off' | 'noTranscript' | 'unknown';
  /** The role it works for, and whether that role is a sub-project's Team Lead. */
  role?: string;
  sibling?: boolean;
  agent?: Partial<SubAgentCard> & { kind: SubAgentKind; title: string; transcript: boolean };
  /** Set once it is over. 'unrecorded': no longer listed as running, and nothing says how it ended. */
  ended?: { how: SubAgentEnd | 'unrecorded'; at?: number };
  /** Absent when its own transcript is not on this machine or could not be read. */
  activity?: AgentActivity;
  /** The requests it works on; empty or absent where the records do not say. */
  requests?: AgentRequest[];
  now: number;
}

/** What is kept of a sub-agent once seen, so that a page open when it ends does not go empty. */
export interface Seen {
  card: NonNullable<AgentPage['agent']>;
  agentId?: string;
  agentType?: string;
  sessionId?: string;
  transcriptName?: string;
  /** How it ended, once a record said so: its row goes after midnight or behind twenty newer ones. */
  ended?: AgentPage['ended'];
}

const KEPT_SEEN = 20;

export interface AgentContext {
  snapshot: Snapshot;
  root: string;
  readTranscripts: boolean;
  trusted: boolean;
  seen: Map<string, Seen>;
  findTranscript(sessionId: string, name: string): Promise<string | undefined>;
  now?: number;
}

/**
 * Notes how each remembered sub-agent ended, at each snapshot: an open page may be hidden while its row says so and
 * then leaves the list. One listed as running again has not ended.
 */
export function noteEnds(snapshot: Snapshot, seen: Map<string, Seen>): void {
  for (const [key, had] of seen) {
    const [seat, id] = key.split(':');
    const t = (snapshot.roles.find((r) => r.seat === seat) ?? snapshot.subprojects?.find((p) => p.id === seat))?.transcript;
    const same = (x: { id: string; agentId?: string }) => x.id === id || (!!had.agentId && x.agentId === had.agentId);
    const over = t?.endedToday?.find(same);
    if (t?.subAgents.some(same)) {
      had.ended = undefined;
    } else if (over) {
      had.ended = { how: over.how, at: over.at };
    }
  }
}

export async function agentPage(ctx: AgentContext, seat: string, id: string): Promise<AgentPage> {
  const s = ctx.snapshot;
  const page: AgentPage = { tab: `agent:${seat}:${id}`, seat, id, state: 'ok', now: ctx.now ?? Date.now() };
  const role = s.roles.find((r) => r.seat === seat);
  const lead = role ? undefined : s.subprojects?.find((p) => p.id === seat);
  page.role = role?.label ?? (lead ? `Team Lead \u00b7 ${lead.name}` : undefined);
  page.sibling = !!lead || undefined;
  if (!ctx.trusted) {
    return { ...page, state: 'untrusted' };
  }
  if (!ctx.readTranscripts) {
    return { ...page, state: 'off' };
  }
  if (!role && !lead) {
    return { ...page, state: 'unknown' };
  }
  const t: TranscriptView | undefined = (role ?? lead)?.transcript;
  const key = `${seat}:${id}`;
  const had = ctx.seen.get(key);
  // Once it has ended, a sub-agent with no call on record is known by its own id.
  const same = (x: { id: string; agentId?: string }) => x.id === id || (!!had?.agentId && x.agentId === had.agentId);
  const live: SubAgent | undefined = t?.subAgents.find(same);
  const over: EndedSubAgent | undefined = live ? undefined : t?.endedToday?.find(same);
  const found = live ?? over;
  if (!found && !had) {
    return { ...page, state: t && !t.found ? 'noTranscript' : 'unknown' };
  }
  // The role's session now is the sub-agent's only while it is listed there; a page kept past that keeps its own.
  const sessionId = found ? role?.sessionId ?? lead?.window.sessionId : had?.sessionId;
  let card: NonNullable<AgentPage['agent']>;
  if (found) {
    const cards = subAgentCards({ transcript: { subAgents: live ? [live] : [], endedToday: over ? [over] : [] } as unknown as TranscriptView });
    const board: BoardCard[] = role ? s.board ?? [] : [];
    const tied = withLanes(cards, board);
    const own: SubAgentCard | EndedCard = live ? tied.subAgents[0] : tied.endedToday[0];
    // What was read while it ran (its brief, its start, its model) is not on its ended row.
    // An ended row whose call is on no record has no title and no type: what was known while it ran is kept.
    const untitled = own.title === 'No title in the record' && had;
    card = { ...had?.card, ...defined(own), title: untitled ? had.card.title : noFullPaths(own.title), kind: untitled ? had.card.kind : (own.kind as SubAgentKind), transcript: own.transcript };
    // The phase is the row's now, or none: an earlier one is not kept.
    card.phase = live ? (own as SubAgentCard).phase : undefined;
  } else {
    card = had!.card;
  }
  const seen: Seen = {
    card,
    agentId: found?.agentId ?? had?.agentId,
    agentType: found?.agentType ?? had?.agentType,
    sessionId: sessionId ?? had?.sessionId,
    transcriptName: found?.transcriptName ?? had?.transcriptName,
  };
  ctx.seen.delete(key);
  ctx.seen.set(key, seen);
  while (ctx.seen.size > KEPT_SEEN) {
    ctx.seen.delete(ctx.seen.keys().next().value as string);
  }
  if (over) {
    page.ended = { how: over.how, at: over.at };
  } else if (!live) {
    page.ended = had?.ended ?? { how: 'unrecorded', at: card.lastWrite };
  }
  // One listed as running again has not ended.
  seen.ended = live || page.ended?.how === 'unrecorded' ? undefined : page.ended;
  const file = seen.sessionId && seen.transcriptName ? await ctx.findTranscript(seen.sessionId, seen.transcriptName) : undefined;
  const activity = file ? await readAgentActivity(file) : undefined;
  const agent = { ...card, agentType: card.agentType ?? seen.agentType, transcript: !!file };
  if (activity) {
    page.activity = activity;
    agent.brief = agent.brief ?? activity.brief;
    agent.briefFrom = agent.brief ? agent.briefFrom ?? 'prompt' : undefined;
    agent.model = activity.model ?? agent.model;
    agent.modelFrom = activity.model ? 'transcript' : agent.modelFrom;
    if (activity.tokens !== undefined && !(live && agent.context)) {
      // A sub-project's definitions are in its own repository, which is not read from here.
      const cap = lead ? {} : await readCap(path.resolve(ctx.root), agent.agentType);
      agent.context = { tokens: activity.tokens, at: activity.tokensAt, cap: cap.cap, capSrc: cap.src };
    }
  }
  page.agent = agent;
  // A sub-project's lanes are its own repository's: none of them serves a request of this one.
  if (!lead) {
    page.requests = await requestsOfAgent(ctx, { agentId: seen.agentId, lane: agent.lane, brief: agent.brief, title: agent.title, kind: agent.kind, ended: !!page.ended });
  }
  return page;
}

function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
