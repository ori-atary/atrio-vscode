// Delivery: how a line the CEO chose reaches a role window. The panel acts only as the CEO could by typing, and
// it never presses Enter for him (docs/design-request.md, "Authority"). Three ways, each shown with the
// exact text before anything happens:
//   clipboard    copies the text; the CEO pastes it into the window and presses Enter. Proven: nothing can go wrong
//                but a paste into the wrong window, which the prompt names.
//   terminal     types the text into the integrated terminal the CEO bound to that role, without Enter. Works where
//                the role runs as the claude command in a VS Code terminal.
//   claudePanel  opens Claude Code's own panel on the role's session with the text in its prompt, through the link
//                Claude Code documents (vscode://anthropic.claude-code/open?prompt=...&session=...). Experimental:
//                Claude Code warns that one conversation open in two places can mix up its messages, so this is
//                only for a role that does not run in a terminal at the same time.

import * as vscode from 'vscode';
import { RoleView } from '../data/types';
import { DeliveryMode, readSettings } from '../settings';

export type Method = 'clipboard' | 'terminal' | 'claudePanel';

export interface DeliveryRequest {
  role: Pick<RoleView, 'seat' | 'label' | 'sessionId'>;
  text: string;
  /** What the CEO pressed, e.g. "Save before reset". */
  purpose: string;
  /**
   * Asked after every box and immediately before anything is written, typed or opened: why the text may no longer
   * go, or undefined. The boxes can stand open for minutes while the records change.
   */
  gate?: () => Promise<string | undefined>;
}

export interface DeliveryResult {
  delivered: boolean;
  method?: Method;
  /** Where it went, in words: "the clipboard", "terminal 'cto'". */
  target?: string;
  /** What the CEO does next, or why nothing happened. */
  note: string;
  at: number;
  /** Why the gate stopped it, where it did. */
  stopped?: string;
}

export interface Choice {
  method: Method | 'choose-terminal';
  label: string;
  detail: string;
  terminal?: vscode.Terminal;
}

/**
 * Why a text may only be copied, or undefined when it may also be typed or linked. A line break typed into a
 * terminal is an Enter press, and a tab or escape can drive the window's own keys; an untrusted folder's records
 * are not to be typed anywhere.
 */
export function clipboardOnly(text: string, trusted: boolean): string | undefined {
  if (!trusted) {
    return 'this folder is not trusted';
  }
  if (/[\x00-\x1f\x7f]/.test(text)) {
    return 'the text has a line break or another control character, which a terminal would take as a key';
  }
  return undefined;
}

/** The questions the service asks the CEO. Tests replace them; nothing else does. */
export interface DeliveryUi {
  pick(title: string, placeholder: string, choices: Choice[]): Promise<Choice | undefined>;
  confirm(message: string, detail: string, button: string): Promise<boolean>;
  pickTerminal(roleLabel: string, terminals: vscode.Terminal[]): Promise<vscode.Terminal | undefined>;
  info(message: string): void;
  /** A modal warning; true when the CEO pressed the button. */
  warn(message: string, detail: string, button: string): Promise<boolean>;
  /** A modal yes-or-no question, with a "No" that closes it; true only on the yes button. */
  yesNo(message: string, detail: string, yes: string): Promise<boolean>;
  /** A modal warning with several buttons, the first the default; the one pressed, or undefined. */
  choose(message: string, detail: string, buttons: string[]): Promise<string | undefined>;
  /** A refusal; true when the CEO pressed the optional button. */
  refuse(message: string, button?: string): Promise<boolean>;
}

export const realUi: DeliveryUi = {
  async pick(title, placeholder, choices) {
    const items = choices.map((c) => ({ label: c.label, detail: c.detail, choice: c }));
    const got = await vscode.window.showQuickPick(items, { title, placeHolder: placeholder, ignoreFocusOut: true });
    return got?.choice;
  },
  async confirm(message, detail, button) {
    const got = await vscode.window.showInformationMessage(message, { modal: true, detail }, button);
    return got === button;
  },
  async pickTerminal(roleLabel, terminals) {
    const items = terminals.map((t) => ({ label: t.name, description: '', terminal: t }));
    const got = await vscode.window.showQuickPick(items, {
      title: `Which terminal runs the ${roleLabel} window?`,
      placeHolder: 'The panel remembers it for this folder; "Forget the windows" clears it.',
      ignoreFocusOut: true,
    });
    return got?.terminal;
  },
  info(message) {
    void vscode.window.showInformationMessage(message);
  },
  async warn(message, detail, button) {
    const got = await vscode.window.showWarningMessage(message, { modal: true, detail }, button);
    return got === button;
  },
  async yesNo(message, detail, yes) {
    const y: vscode.MessageItem = { title: yes };
    const no: vscode.MessageItem = { title: 'No', isCloseAffordance: true };
    return (await vscode.window.showWarningMessage(message, { modal: true, detail }, y, no)) === y;
  },
  async choose(message, detail, buttons) {
    return vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons);
  },
  async refuse(message, button) {
    const got = await vscode.window.showWarningMessage(message, ...(button ? [button] : []));
    return !!button && got === button;
  },
};

interface Binding {
  name: string;
  pid?: number;
}

const BINDINGS_KEY = 'atrio.terminalBindings';
const MAX_SHOWN = 160;
const PID_WAIT_MS = 2000;

/** A terminal's process id, or undefined when unknown: VS Code settles it only once the terminal has one. */
async function pidOf(t: vscode.Terminal): Promise<number | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), PID_WAIT_MS)));
  try {
    return await Promise.race([t.processId, late]);
  } finally {
    clearTimeout(timer);
  }
}

export class Deliverer {
  ui: DeliveryUi = realUi;

  constructor(
    private readonly state: vscode.Memento,
    private readonly log: vscode.OutputChannel,
  ) {}

  /**
   * The terminal bound to a seat, if it is still open. Matched by process id first, then by name. While any process id
   * is unknown, the bound terminal may be one of those, renamed: a name match then counts only if its own id is unknown.
   */
  async boundTerminal(seat: string): Promise<vscode.Terminal | undefined> {
    const b = this.bindings()[seat];
    if (!b) {
      return undefined;
    }
    const terminals = [...vscode.window.terminals];
    // All at once, so that several ids that never come cost one wait, not one each.
    const pids = b.pid === undefined ? [] : await Promise.all(terminals.map(pidOf));
    const byPid = pids.indexOf(b.pid);
    if (byPid >= 0 && b.pid !== undefined) {
      return terminals[byPid];
    }
    const byName = terminals.filter((t) => t.name === b.name);
    if (byName.length !== 1 || (pids.includes(undefined) && pids[terminals.indexOf(byName[0])] !== undefined)) {
      return undefined;
    }
    return byName[0];
  }

  async bind(seat: string, roleLabel: string): Promise<vscode.Terminal | undefined> {
    const terminals = [...vscode.window.terminals];
    if (!terminals.length) {
      this.ui.info(`No terminal is open. Start the ${roleLabel} window in a VS Code terminal, then choose it here.`);
      return undefined;
    }
    const t = await this.ui.pickTerminal(roleLabel, terminals);
    if (!t) {
      return undefined;
    }
    const all = this.bindings();
    all[seat] = { name: t.name, pid: await pidOf(t) };
    await this.state.update(BINDINGS_KEY, all);
    this.log.appendLine(`[deliver] the ${roleLabel} window is bound to terminal '${t.name}'`);
    return t;
  }

  async forget(): Promise<void> {
    await this.state.update(BINDINGS_KEY, {});
  }

  bindings(): Record<string, Binding> {
    return { ...(this.state.get<Record<string, Binding>>(BINDINGS_KEY) ?? {}) };
  }

  /** Offer the ways, show the exact text, and deliver only on the CEO's choice. */
  /** What the chosen way does, in the words of the confirmation box. */
  private where(method: Method, terminal: vscode.Terminal | undefined, why: string | undefined): string {
    return method === 'clipboard'
      ? `Copy it for you to paste${why ? ` (copy only: ${why})` : ''}`
      : method === 'terminal'
        ? `Type it into terminal '${terminal?.name}' without Enter; you press Enter in that window yourself`
        : 'Open it in a Claude Code tab with the text in its prompt; you press Enter there yourself';
  }

  async deliver(req: DeliveryRequest, mode: DeliveryMode = readSettings().delivery): Promise<DeliveryResult> {
    const s = readSettings();
    const text = req.text;
    const shown = text.length > MAX_SHOWN ? text.slice(0, MAX_SHOWN) + '...' : text;
    const title = `${req.purpose}: the ${req.role.label} window`;
    let method: Method | undefined;
    let terminal: vscode.Terminal | undefined;
    // Typing or a link can carry the text only when it holds no line break or other control character (a line
    // break typed into a terminal is an Enter press) and the folder is trusted. Otherwise the clipboard is the way.
    const why = clipboardOnly(text, vscode.workspace.isTrusted);
    if (why && mode !== 'ask' && mode !== 'clipboard') {
      this.log.appendLine(`[deliver] ${mode} is not offered for this text: ${why}`);
      mode = 'clipboard';
    }

    if (mode === 'ask') {
      const choices: Choice[] = [
        { method: 'clipboard', label: `Copy it, then paste it into the ${req.role.label} window yourself`, detail: `Copies: ${shown}` },
      ];
      const bound = why ? undefined : await this.boundTerminal(req.role.seat);
      if (bound) {
        choices.push({ method: 'terminal', terminal: bound, label: `Type it into terminal '${bound.name}' (you press Enter)`, detail: `Types: ${shown}` });
      }
      if (!why && vscode.window.terminals.length) {
        choices.push({ method: 'choose-terminal', label: bound ? 'Choose another terminal for this window' : `Choose the terminal that runs the ${req.role.label} window`, detail: 'Types the text there without pressing Enter, and remembers the terminal.' });
      }
      if (!why && s.claudePanelLink && req.role.sessionId) {
        choices.push({
          method: 'claudePanel',
          label: `Open it in a Claude Code tab on session ${req.role.sessionId.slice(0, 8)} (experimental)`,
          detail: 'Puts the text in the prompt; you press Enter. Not for a window that also runs in a terminal.',
        });
      }
      const got = await this.ui.pick(title, `Sends nothing until you choose.${why ? ` Copy only: ${why}.` : ''} The text: ${shown}`, choices);
      if (!got) {
        return this.cancelled();
      }
      if (got.method === 'choose-terminal') {
        terminal = await this.bind(req.role.seat, req.role.label);
        if (!terminal) {
          return this.cancelled();
        }
        method = 'terminal';
      } else {
        method = got.method;
        terminal = got.terminal;
      }
      // Are you sure: a way that puts the text into the role's window (a terminal or a Claude Code tab) always asks
      // once more, in a modal box with the whole text. A copy asks again only when the list showed part of the text:
      // nothing reaches the window until the CEO pastes it there himself.
      if (method !== 'clipboard' || text !== shown) {
        const ok = await this.ui.confirm(`${title}?`, `${this.where(method, terminal, why)}.\n\nThe whole text:\n${text}`, method === 'clipboard' ? 'Copy' : 'Send');
        if (!ok) {
          return this.cancelled();
        }
      }
    } else {
      method = mode;
      if (method === 'terminal') {
        terminal = (await this.boundTerminal(req.role.seat)) ?? (await this.bind(req.role.seat, req.role.label));
        if (!terminal) {
          return this.cancelled();
        }
      }
      if (method === 'claudePanel' && !(s.claudePanelLink && req.role.sessionId)) {
        return this.fail(
          'claudePanel',
          req.role.sessionId
            ? 'The Claude Code tab way is experimental and off. Turn on atrio.experimental.claudePanelLink to use it.'
            : `No session is known for the ${req.role.label} window, so there is no tab to open.`,
        );
      }
      const ok = await this.ui.confirm(`${title}?`, `${this.where(method, terminal, why)}.\n\nThe text:\n${text}`, method === 'clipboard' ? 'Copy' : 'Send');
      if (!ok) {
        return this.cancelled();
      }
    }

    try {
      const stop = await req.gate?.();
      if (stop) {
        this.log.appendLine(`[deliver] ${req.purpose} for the ${req.role.label} window stopped: ${stop}`);
        return { delivered: false, method, stopped: stop, note: `Nothing was sent. ${stop}`, at: Date.now() };
      }
      switch (method) {
        case 'clipboard': {
          await vscode.env.clipboard.writeText(text);
          return this.done(req, 'clipboard', 'the clipboard', `Copied. Paste it into the ${req.role.label} window and press Enter.`);
        }
        case 'terminal': {
          const t = terminal as vscode.Terminal;
          t.show(false);
          t.sendText(text, false);
          return this.done(req, 'terminal', `terminal '${t.name}'`, `Typed into terminal '${t.name}'. Press Enter there to send it.`);
        }
        case 'claudePanel': {
          const q = `prompt=${encodeURIComponent(text)}&session=${encodeURIComponent(req.role.sessionId as string)}`;
          // Uri.from keeps the query as written; Uri.parse would decode it and let '&' or '#' in the text split it.
          const uri = vscode.Uri.from({ scheme: vscode.env.uriScheme, authority: 'anthropic.claude-code', path: '/open', query: q });
          const opened = await vscode.env.openExternal(uri);
          if (!opened) {
            return this.fail('claudePanel', 'VS Code did not open the Claude Code link. Is the Claude Code extension installed?');
          }
          return this.done(req, 'claudePanel', `a Claude Code tab on session ${req.role.sessionId?.slice(0, 8)}`, 'Opened. Check the tab shows the right conversation, then press Enter there.');
        }
      }
    } catch (e) {
      return this.fail(method, `It did not go through: ${(e as Error).message}`);
    }
    return this.cancelled();
  }

  private done(req: DeliveryRequest, method: Method, target: string, note: string): DeliveryResult {
    this.log.appendLine(`[deliver] ${req.purpose} for the ${req.role.label} window via ${target}: ${JSON.stringify(req.text)}`);
    return { delivered: true, method, target, note, at: Date.now() };
  }

  private fail(method: Method, note: string): DeliveryResult {
    this.log.appendLine(`[deliver] not delivered (${method}): ${note}`);
    return { delivered: false, method, note, at: Date.now() };
  }

  private cancelled(): DeliveryResult {
    return { delivered: false, note: 'Nothing was sent.', at: Date.now() };
  }
}
