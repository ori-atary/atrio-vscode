// What the CEO last looked at, kept in the workspace's own storage by project folder, never in the project. No `vscode`
// import. The views' presses are data, so each field is checked here.

import { Ask, everyAsk } from '../data/asks';
import { droppedOf, Looked, lookAt, lookAtDropped, Memory, Remembered, remember } from '../data/since';
import { isRecord } from '../data/fsutil';
import { Snapshot } from '../data/types';
import { Store } from './answerDesk';

export const LAST_LOOK_KEY = 'atrio.lastLook';
const MAX_PRESSES = 500;
const MAX_PRINT = 1000;
const ID = /^CEO-[1-9]\d{0,8}$/;

const isId = (x: unknown): x is string => typeof x === 'string' && ID.test(x);
const isSeenAsk = (x: unknown): x is { id: string; rev: number; print: string } =>
  isRecord(x) && isId(x.id) && Number.isInteger(x.rev) && (x.rev as number) > 0 && typeof x.print === 'string' && x.print.length <= MAX_PRINT;
const isList = (x: unknown): x is unknown[] => Array.isArray(x) && x.length <= MAX_PRESSES;

const isNumber = (x: unknown) => x === undefined || (Number.isInteger(x) && (x as number) > 0);
const isFlag = (x: unknown) => x === undefined || x === true;
const isEntry = (e: unknown): e is Remembered =>
  isRecord(e) && isNumber(e.rev) && isNumber(e.shown) && (e.print === undefined || typeof e.print === 'string') && isFlag(e.closed) && isFlag(e.ended);

/** The asks of a reading of their files; any other reading changes nothing. */
const read = (s: Snapshot | undefined) => (s?.ok && s.asksRead === 'files' ? everyAsk(s.asks) : undefined);

export class LastLook {
  private readonly listeners = new Set<() => void>();
  /** The dropped ones he opened, kept while VS Code runs so that they stay in sight. */
  private readonly told = new Set<string>();

  constructor(
    private readonly root: string,
    private readonly state: Store,
  ) {}

  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  /** Undefined until the panel has met the project. */
  memory(): Memory | undefined {
    // Whatever the storage holds is checked here, once: a damaged entry is left out.
    const kept = this.all()[this.root];
    return isRecord(kept) ? Object.fromEntries(Object.entries(kept).filter((e): e is [string, Remembered] => ID.test(e[0]) && isEntry(e[1]))) : undefined;
  }

  looked(): Looked | undefined {
    const memory = this.memory();
    return memory && { memory, told: this.told };
  }

  private all(): Record<string, unknown> {
    const all = this.state.get<unknown>(LAST_LOOK_KEY);
    return isRecord(all) ? all : {};
  }

  /** Read, changed and written without a wait between, so that no other press is lost. True where it changed. */
  private async change(edit: (was: Memory | undefined) => Memory | undefined): Promise<boolean> {
    const was = this.memory();
    const now = edit(was);
    if (!now || JSON.stringify(now) === JSON.stringify(was)) {
      return false;
    }
    await this.state.update(LAST_LOOK_KEY, { ...this.all(), [this.root]: now });
    return true;
  }

  /** A press on a view of this reading: nothing where no mark was made from it. */
  private async press(s: Snapshot | undefined, edit: (was: Memory, asks: Ask[]) => Memory): Promise<void> {
    const asks = read(s);
    if (asks && (await this.change((was) => was && edit(was, asks)))) {
      for (const l of [...this.listeners]) {
        l();
      }
    }
  }

  /** A new snapshot, before any view draws it: so no listener is told. */
  async see(s: Snapshot): Promise<void> {
    const asks = read(s);
    if (asks) {
      // One open or settled again is no longer dropped.
      for (const a of asks) {
        if (a.state === 'open' || a.state === 'answered') {
          this.told.delete(a.id);
        }
      }
      await this.change((was) => remember(was, asks));
    }
  }

  async sawAsk(s: Snapshot | undefined, m: unknown): Promise<void> {
    await this.sawAll(s, { asks: [m] });
  }

  async sawAll(s: Snapshot | undefined, m: { asks?: unknown }): Promise<void> {
    const list = m.asks;
    if (isList(list)) {
      await this.press(s, (was, asks) => list.filter(isSeenAsk).reduce((memory, a) => lookAt(memory, asks, a.id, a.rev, a.print) ?? memory, was));
    }
  }

  async sawDropped(s: Snapshot | undefined, m: { ids?: unknown }): Promise<void> {
    const list = m.ids;
    if (isList(list)) {
      await this.press(s, (was, asks) => {
        const ids = list.filter(isId);
        for (const d of droppedOf(was, asks)) {
          if (ids.includes(d.id)) {
            this.told.add(d.id);
          }
        }
        return lookAtDropped(was, asks, ids);
      });
    }
  }
}
