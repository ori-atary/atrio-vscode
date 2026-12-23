// What a shell command is, by its class only: a test run, a commit, a build, a search, or something else. The command
// is read here and goes no further. It also says whether the call's error mark can be taken as the outcome of its test
// run or commit: a shell reports the status of the last command it ran, so a pipe, a ';' or a background '&' after a
// test run hides how that run went, and another command in the same call may be the one that failed.

export type CommandKind = 'test' | 'commit' | 'build' | 'search' | 'other';

/**
 * `reads`: what of the result may be read for this run or commit. 'whole': its output as it came, so a pass or a
 * failure; 'filtered': cut down on the way, so a failure alone. Absent: the call holds more than this one, or what it
 * prints may be of something else.
 * `ok`: a call with no error means this succeeded. `bad`: a call with an error means this is what failed; where `cd`
 * is set, only if the result does not say that the change of folder before it did.
 */
export interface Certainty {
  ok: boolean;
  bad: boolean;
  cd?: boolean;
  /** Its output was sent into a file: what the result says is not of this run. */
  aside?: boolean;
  reads?: 'whole' | 'filtered';
}

export interface CommandClass {
  /** The one word for the call: the later of a test run and a commit, else a build, a search or other. */
  kind: CommandKind;
  test?: Certainty;
  commit?: Certainty;
}

interface Segment {
  words: string[];
  /** The operator after it: '&&', '||', '|', ';', '&', or '' for the last. */
  sep: string;
}

const MAX_COMMAND = 20_000;
const MAX_DEPTH = 3;

// A heredoc's body is text handed to a command, quoted or not: none of it is a command.
const HEREDOC = /(?<!<)<<-?(?!<)[ \t]*(['"]?)([A-Za-z_][\w-]*)\1([^\n]*)(?:\n(?:[\s\S]*?\n)??[ \t]*\2(?![\w-])|\n[\s\S]*$)/g;

/** The command cut at its operators, outside quotes; heredoc and here-string bodies and comments are dropped. */
function segments(command: string, powershell: boolean): Segment[] {
  const cut = command.slice(0, MAX_COMMAND);
  const s = powershell ? cut : cut.replace(HEREDOC, '$3');
  const out: Segment[] = [];
  let words: string[] = [];
  let word = '';
  let has = false;
  const endWord = () => {
    if (has) {
      words.push(word);
    }
    word = '';
    has = false;
  };
  const endSegment = (sep: string) => {
    endWord();
    if (words.length) {
      out.push({ words, sep });
      words = [];
    } else if (out.length && sep && sep !== ';') {
      out[out.length - 1].sep = sep;
    }
  };
  const esc = powershell ? '`' : '\\';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (powershell && c === '@' && (s[i + 1] === "'" || s[i + 1] === '"')) {
      const end = s.indexOf(`\n${s[i + 1]}@`, i + 2);
      i = end < 0 ? s.length : end + 2;
      has = true;
    } else if (c === esc) {
      const next = s[++i] ?? '';
      if (next !== '\n' && next !== '\r') {
        // A backslash before a letter is kept: it is a Windows path, not an escape.
        word += /[A-Za-z0-9_.]/.test(next) && !powershell ? c + next : next;
        has = true;
      }
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== c; j++) {
        if (c === '"' && s[j] === esc && (s[j + 1] === '"' || s[j + 1] === esc)) {
          j++;
        }
        word += s[j];
      }
      i = j;
      has = true;
    } else if (c === '#' && !has) {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl - 1;
    } else if (c === '\n') {
      endSegment(';');
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
    } else if (c === ';') {
      endSegment(';');
    } else if (c === '|') {
      const or = s[i + 1] === '|';
      endSegment(or ? '||' : '|');
      // |& pipes the errors too.
      i += or || s[i + 1] === '&' ? 1 : 0;
    } else if (c === '&' && s[i + 1] === '&') {
      endSegment('&&');
      i++;
    } else if (c === '&' && (s[i - 1] === '>' || s[i - 1] === '<' || s[i + 1] === '>')) {
      // 2>&1 and &>file are redirections.
      word += c;
      has = true;
    } else if (c === '&' && !powershell) {
      endSegment('&');
    } else if (c === '$' && s[i + 1] === '{') {
      // ${NAME} is one word.
      const end = s.indexOf('}', i);
      word += s.slice(i, end < 0 ? s.length : end + 1);
      i = end < 0 ? s.length : end;
      has = true;
    } else if (powershell && (c === '{' || c === '}')) {
      // A block's commands are their own, so the one after 'if (...)' is read for what it is.
      endSegment(';');
    } else if (c === '(' || c === ')' || c === '{' || c === '}') {
      endWord();
    } else {
      word += c;
      has = true;
    }
  }
  endSegment('');
  if (out.length) {
    const last = out[out.length - 1];
    last.sep = last.sep === ';' ? '' : last.sep;
  }
  return out;
}

/** A redirection of what a command prints (not of its errors alone). */
const TO_FILE = /^(?:1|&)?>>?(?!&)/;
const NOWHERE = /^(?:1|&)?>>?\s*(?:\/dev\/null|\$null|nul\b)/i;
const FILE_WRITERS = new Set(['out-file', 'set-content', 'add-content', 'tee', 'tee-object']);
/** Commands that print what a file or a log holds, which may be an earlier run's lines. */
const PRINTERS = new Set(['cat', 'type', 'get-content', 'gc', 'tail', 'head', 'more', 'less', 'bat', 'grep', 'egrep', 'rg', 'select-string', 'sls', 'sed', 'awk', 'jq', 'sort', 'uniq', 'cut', 'strings', 'journalctl']);
/** With one of these a runner runs no test, or says that it ran what it did not. */
const NO_RUN = /^(?:--(?:version|help|collect-only|co|setup-plan|no-run|list|list-tests|listTests|dry-run)|-list)$/;
/** A loop, or a job started aside: the run is not one run whose output is the call's. */
const LOOPS = /^(?:for|foreach|foreach-object|%|while|until|start-job)$/i;
/** A change of folder: when it fails, the shell says so in the result, where it is looked for. */
const CHANGES_FOLDER = new Set(['cd', 'pushd', 'set-location', 'sl', 'push-location']);
/** Harmless to a test run, and yet able to fail and stop it from running, in words of their own. */
const MAY_FAIL = new Set(['popd', 'source', '.']);

/** Commands that run another command named after their own options. */
const WRAPPERS = new Set(['time', 'nice', 'nohup', 'env', 'sudo', 'stdbuf', 'xvfb-run', 'exec', 'command', 'cross-env', 'npx', 'bunx', 'dotenv', 'winpty', 'call', '&', '!', 'then', 'do', 'else', 'if']);
/** Two words that do the same. */
const PAIR_WRAPPERS = /^(?:(?:uv|poetry|pipenv|hatch|pdm) run|(?:pnpm|yarn) (?:exec|dlx)|bundle exec)$/;
/** Commands whose failure is rare enough, and whose own status tells nothing: they do not cloud an outcome. */
const HARMLESS = new Set(['cd', 'pushd', 'popd', 'export', 'unset', 'set', 'echo', 'printf', 'true', 'sleep', 'source', '.', 'set-location', 'sl', 'push-location', 'write-host', 'write-output', 'start-sleep']);
const SEARCHES = new Set(['grep', 'egrep', 'rg', 'find', 'fd', 'ls', 'cat', 'head', 'tail', 'wc', 'tree', 'dir', 'type', 'stat', 'file', 'less', 'more', 'awk', 'jq', 'sort', 'uniq', 'cut', 'which', 'du', 'df', 'pwd',
  'get-content', 'get-childitem', 'select-string', 'get-item', 'test-path', 'get-location', 'gc', 'gci', 'select-object', 'where-object', 'measure-object', 'format-table', 'sort-object', 'foreach-object']);
const TEST_RUNNERS = new Set(['mocha', 'jest', 'vitest', 'pytest', 'py.test', 'tox', 'nox', 'ava', 'tap', 'karma', 'rspec', 'phpunit', 'ctest', 'invoke-pester', 'unittest']);
const BUILDERS = new Set(['tsc', 'esbuild', 'webpack', 'rollup', 'eslint', 'mypy', 'ruff', 'flake8', 'msbuild', 'pyright', 'py_compile', 'build']);
const BUILD_SCRIPT = /^(?:build|compile|typecheck|type-check|lint|package|bundle|watch|vscode:prepublish)(?:$|[:_-])/;
const TEST_SCRIPT = /^(?:test|tests|t|e2e)(?:$|[:_-])|[:_-](?:test|tests)(?:$|:)/;
/** A script file that runs tests: run_tests.sh, runTests.js, test_export.py, export.test.ts, tests/run.py. */
function testFile(p: string): boolean {
  const base = p.split(/[\\/]+/).pop() ?? '';
  return /^(?:run[_-]?)?tests?(?:[_.-]|\.[a-z0-9]+$)|[_.-](?:test|tests|spec)\.[a-z0-9]+$/i.test(base) || /run[_-]?tests?\.[a-z0-9]+$/i.test(base) || /(?:^|[\\/])tests?[\\/]run\.[a-z0-9]+$/i.test(p);
}

function programName(word: string): string {
  return (word.split(/[\\/]+/).pop() ?? '').toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** The words from the program on: settings, wrappers and their options passed over. */
function program(words: string[]): string[] {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    const low = w.toLowerCase();
    if (/^[A-Za-z_]\w*\+?=/.test(w)) {
      i++;
    } else if (/^\$[\w:]+$/.test(w) && words[i + 1] === '=') {
      i += 2;
    } else if (low === 'timeout') {
      i++;
      while (i < words.length && /^(-|\d)/.test(words[i])) {
        i += /^-[ks]$/.test(words[i]) ? 2 : 1;
      }
    } else if (PAIR_WRAPPERS.test(`${programName(w)} ${words[i + 1] ?? ''}`)) {
      i += 2;
    } else if (WRAPPERS.has(low) || WRAPPERS.has(programName(w))) {
      i++;
      while (i < words.length && words[i].startsWith('-')) {
        i += /^(-p|--package)$/.test(words[i]) ? 2 : 1;
      }
    } else {
      break;
    }
  }
  return words.slice(i);
}

type One = CommandKind | 'harmless';

function scriptKind(name: string): One {
  if (BUILD_SCRIPT.test(name)) {
    return 'build';
  }
  return TEST_SCRIPT.test(name) ? 'test' : 'other';
}

/** The first word that is not an option, skipping the value of an option named in `takes`. */
function firstArg(args: string[], takes?: RegExp): { arg: string; rest: string[] } {
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    i += takes?.test(args[i]) ? 2 : 1;
  }
  return { arg: args[i] ?? '', rest: args.slice(i + 1) };
}

function gitKind(args: string[]): One {
  const { arg, rest } = firstArg(args, /^(-C|-c|--git-dir|--work-tree|--namespace)$/);
  if (arg === 'commit') {
    return rest.some((a) => /^--(dry-run|short|porcelain)$/.test(a)) ? 'other' : 'commit';
  }
  return /^(grep|log|show|diff|status|blame|ls-files|ls-tree|cat-file|rev-parse|rev-list|describe|shortlog|reflog)$/.test(arg) ? 'search' : 'other';
}

function pythonKind(args: string[]): One {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-c') {
      return 'other';
    }
    if (a === '-m') {
      const m = args[i + 1] ?? '';
      if (/^(pytest|unittest|tox|nox)$/.test(m)) {
        return 'test';
      }
      return /^(build|py_compile|compileall|mypy|ruff|flake8|pyright)$/.test(m) ? 'build' : 'other';
    }
    if (a.startsWith('-')) {
      i += /^-[WX]$/.test(a) ? 1 : 0;
      continue;
    }
    if (/manage\.py$/.test(a)) {
      return args[i + 1] === 'test' ? 'test' : 'other';
    }
    return testFile(a) ? 'test' : /(^|[\\/])(build|setup)\.py$/.test(a) ? 'build' : 'other';
  }
  return 'other';
}

function nodeKind(args: string[]): One {
  if (args.some((a) => a === '--test' || a.startsWith('--test='))) {
    return 'test';
  }
  if (args.some((a) => /^(-e|-p|--eval|--print)$/.test(a))) {
    return 'other';
  }
  const { arg, rest } = firstArg(args, /^(-r|--require|--import|--loader)$/);
  if (/[\\/]\.bin[\\/]|node_modules/.test(arg)) {
    // node node_modules/mocha/bin/mocha.js, node node_modules/typescript/bin/tsc
    const tool = programName(arg).replace(/\.[cm]?js$/, '');
    return TEST_RUNNERS.has(tool) ? 'test' : BUILDERS.has(tool) ? 'build' : 'other';
  }
  if (testFile(arg)) {
    return 'test';
  }
  return /(build|compile|bundle|esbuild)[^\\/]*\.[cm]?js$/i.test(arg) ? (rest.includes('--watch') ? 'other' : 'build') : 'other';
}

/** A program held in a variable: $PY, "$PY", ${PY}, $env:PY. */
const VARIABLE = /^\$(?:\{[\w:]+\}|[\w:]+)$/;
/** After a variable, these set or compare it: the line runs no program. */
const OPERATOR = /^(?:=|\+=|-=|==|!=|-(?:eq|ne|gt|lt|ge|le|like|match|and|or|not\w+))$/i;

/** pytest, unittest or mocha by its own name: one run, whose summary stays the run's where 'tail' cuts it. */
function direct(words: string[]): boolean {
  const name = programName(words[0] ?? '');
  const args = words.slice(1).join(' ');
  return (
    /^(pytest|py\.test|unittest|mocha)$/.test(name) ||
    (name === 'node' && /(?:node_modules|\.bin)[\\/]mocha(?![\w-])/.test(args)) ||
    (/^(?:python[\d.]*|py|\$.*)$/.test(name) && /(?:^| )-m (?:pytest|unittest)(?: |$)/.test(args))
  );
}

function oneKind(words: string[]): One {
  const [first, ...args] = words;
  if (first === undefined) {
    return 'harmless';
  }
  // A variable alone; one with a path under it is the program that path names.
  if (first.startsWith('$') && !/[\\/]/.test(first)) {
    // With arguments it is a program, most often Python: read by them, as Python's would be.
    return VARIABLE.test(first) && args.length && !OPERATOR.test(args[0]) ? pythonKind(args) : 'harmless';
  }
  const name = programName(first);
  if (args.some((a) => NO_RUN.test(a))) {
    return 'other';
  }
  if (HARMLESS.has(name)) {
    return first.startsWith('$') ? 'other' : 'harmless';
  }
  if (name === 'git') {
    return gitKind(args);
  }
  if (TEST_RUNNERS.has(name)) {
    return 'test';
  }
  if (BUILDERS.has(name)) {
    return 'build';
  }
  if (/^(python|python3|python\d\.\d+|py)$/.test(name)) {
    return pythonKind(args);
  }
  if (name === 'node') {
    return nodeKind(args);
  }
  if (name === 'sed') {
    return args.some((a) => /^-[a-z]*i|^--in-place/.test(a)) ? 'other' : 'search';
  }
  if (SEARCHES.has(name)) {
    // One that writes what it prints into a file is not reading for itself.
    return args.some((a) => /^1?>>?(?!&|\s*\/dev\/null)/.test(a)) ? 'other' : 'search';
  }
  const { arg, rest } = firstArg(args, /^(--prefix|--workspace|-w|--filter|-C|--cwd|-f|--file|--project|-p)$/);
  if (/^(npm|pnpm|yarn|bun)$/.test(name)) {
    if (arg === 'run' || arg === 'run-script') {
      return scriptKind(rest.find((a) => !a.startsWith('-')) ?? '');
    }
    if (name !== 'npm' && (TEST_RUNNERS.has(arg) || BUILDERS.has(arg))) {
      return TEST_RUNNERS.has(arg) ? 'test' : 'build';
    }
    return scriptKind(arg);
  }
  if (name === 'go') {
    return arg === 'test' ? 'test' : arg === 'build' || arg === 'vet' ? 'build' : 'other';
  }
  if (name === 'cargo') {
    return arg === 'test' || arg === 'nextest' ? 'test' : /^(build|check|clippy)$/.test(arg) ? 'build' : 'other';
  }
  if (name === 'dotnet') {
    return arg === 'test' ? 'test' : arg === 'build' || arg === 'publish' ? 'build' : 'other';
  }
  if (name === 'deno') {
    return arg === 'test' ? 'test' : 'other';
  }
  if (/^(mvn|mvnw|gradle|gradlew)$/.test(name)) {
    return /^(test|verify|check)$/.test(arg) ? 'test' : /^(compile|package|build|assemble|install)$/.test(arg) ? 'build' : 'other';
  }
  if (name === 'make') {
    return /^(test|tests|check)$/.test(arg) ? 'test' : 'build';
  }
  if (name === 'docker') {
    return arg === 'build' ? 'build' : 'other';
  }
  if (name === 'vsce') {
    return arg === 'package' ? 'build' : 'other';
  }
  if (name === 'playwright' || name === 'cypress') {
    return arg === 'test' || arg === 'run' ? 'test' : 'other';
  }
  // A script run by its own name: ./run_tests.sh, or one asked for its tests (tool.sh test).
  if (/[\\/]|\.(sh|ps1|bat|cmd)$/.test(first)) {
    return testFile(first) || arg === 'test' ? 'test' : /(^|[\\/])(build|compile)[^\\/]*$/i.test(first) ? 'build' : 'other';
  }
  return 'other';
}

/** What a runner inside a container is likely to be named. */
const INSIDE = /^(bash|sh|zsh|python3?|py|pytest|npm|npx|node|mocha|jest|vitest|go|cargo|make|tox)$/;

/** The command a shell is handed as text (bash -c "...", powershell -Command "..."), or undefined. */
function inner(words: string[]): { command: string; powershell: boolean } | undefined {
  const name = programName(words[0] ?? '');
  const reached = throughTo(name, words);
  if (reached) {
    return reached;
  }
  const flag = /^(bash|sh|zsh|dash)$/.test(name) ? /^-[a-z]*c$/ : /^(powershell|pwsh)$/.test(name) ? /^-(c|command)$/i : name === 'cmd' ? /^\/\/?c$/i : undefined;
  if (flag) {
    const i = words.findIndex((w) => flag.test(w));
    if (i > 0 && words[i + 1] !== undefined) {
      return { command: words.slice(i + 1).join(' '), powershell: /^(powershell|pwsh)$/.test(name) };
    }
  }
  if (/^(bash|sh|zsh)$/.test(name) && words[1] && !words[1].startsWith('-')) {
    return { command: words.slice(1).join(' '), powershell: false };
  }
  return undefined;
}

/** wsl, ssh and a container run what follows their own options: that is the command. */
function throughTo(name: string, words: string[]): { command: string; powershell: boolean } | undefined {
  let i = 1;
  if (name === 'wsl' || name === 'ssh') {
    const takes = name === 'wsl' ? /^(-d|-u|--distribution|--user|--cd)$/ : /^-[bcDEeFIiJLlmOopQRSWw]$/;
    while (words[i]?.startsWith('-')) {
      i += takes.test(words[i]) ? 2 : 1;
    }
    // ssh's first word is the host.
    i += name === 'ssh' ? 1 : 0;
  } else if ((name === 'docker' || name === 'podman') && /^(exec|run|compose)$/.test(words[1] ?? '')) {
    const at = words.findIndex((w, k) => k > 1 && INSIDE.test(programName(w)));
    i = at < 0 ? words.length : at;
  } else {
    return undefined;
  }
  const rest = words.slice(i);
  // One word with spaces is a whole command line; several are a command's own words, quoted again where they need it.
  const command = rest.length === 1 ? rest[0] : rest.map((w) => (/[\s;&|]/.test(w) ? `'${w}'` : w)).join(' ');
  return rest.length ? { command, powershell: false } : undefined;
}

interface Part {
  kind: One;
  sep: string;
  /** pytest, unittest or mocha run by its own name; and for a shell's own command, whether a pipe is inside it. */
  direct?: boolean;
  piped?: boolean;
  /** For a shell's own command: what is known inside it. */
  test?: Certainty;
  commit?: Certainty;
}

/** A file's name among a command's arguments: not a flag, a count or a redirection. */
const namesFile = (args: string[]) => args.some((a) => !/^-|^\+?\d+$|^\d*[<>]/.test(a));

/** Whether a command beside the run prints a file or a log. One `fed` by a pipe reads that, unless given a file. */
function printsFile(words: string[], fed: boolean): boolean {
  const [first, ...args] = program(words);
  const name = programName(first ?? '');
  const nested = inner(program(words));
  if (nested) {
    return segments(nested.command, nested.powershell).some((seg) => printsFile(seg.words, false));
  }
  if (name === 'git') {
    return /^(show|diff|log|blame|grep|cat-file|reflog)$/.test(firstArg(args, /^(-C|-c|--git-dir|--work-tree|--namespace)$/).arg);
  }
  if (name === 'docker' || name === 'kubectl') {
    return args.includes('logs');
  }
  if (!PRINTERS.has(name) || words.some((w) => TO_FILE.test(w)) || (name === 'sed' && args.some((a) => /^-[a-z]*i|^--in-place/.test(a)))) {
    return false;
  }
  return !fed || (/^(cat|type|tail|head|get-content|gc)$/.test(name) && namesFile(args));
}

export function classifyCommand(command: string, powershell = false, depth = 0): CommandClass {
  const segs = segments(command, powershell);
  const parts: Part[] = segs.map((seg) => {
    const words = program(seg.words);
    const nested = depth < MAX_DEPTH ? inner(words) : undefined;
    if (nested) {
      const c = classifyCommand(nested.command, nested.powershell, depth + 1);
      const piped = segments(nested.command, nested.powershell).some((x) => x.sep === '|');
      return { kind: c.kind, sep: seg.sep, test: c.test, commit: c.commit, piped };
    }
    return { kind: oneKind(words), sep: seg.sep, direct: direct(words) };
  });
  const out: CommandClass = { kind: 'other' };
  // Where the status of the whole may not be that of one command: with 'set -e' any of them ends the call; from an
  // 'if' or a loop on, a command may not have run; '!' turns a status round.
  const all = segs.map((seg) => seg.words);
  const loops = all.some((w) => LOOPS.test(w[0]));
  const runs = parts.filter((p) => p.kind === 'test' || p.test).length;
  // What a substitution prints of a file, in quotes or out, may stand in the result. A heredoc's text is no file.
  const substituted = [...command.matchAll(powershell ? /\$\(([^)]*)/g : /\$\(([^)]*)|`([^`]*)`/g)]
    .map((m) => m[1] ?? m[2] ?? '')
    .some((t) => !t.includes('<<') && (/^\s*</.test(t) || segments(t, powershell).some((x) => printsFile(x.words, false))));
  const stops = all.some((w) => w[0] === 'set' && w.some((a) => /^-[a-z]*e/.test(a) || a === 'errexit'));
  const block = all.findIndex((w) => /^(if|for|foreach|while|until|case|switch|try)$/i.test(w[0]));
  const unsure = (i: number) => stops || (block >= 0 && i >= block) || all[i]?.[0] === '!';
  const seps = parts.map((p) => p.sep);
  const certainty = (i: number): Certainty => {
    // Every operator from this one on must be '&&' for a success to reach the end; an '||' anywhere before it may
    // have skipped it.
    const reaches = !seps.slice(0, i).includes('||') && seps.slice(i, -1).every((x) => x === '&&') && seps[seps.length - 1] === '';
    // A script taken in can fail too: joined by '&&' it may be what the error is of. A change of folder is told apart
    // by the result.
    const named = (k: number) => programName(program(all[k])[0] ?? '');
    const alone = reaches && i === parts.length - 1 && parts.slice(0, i).every((p, k) => p.sep === ';' || (p.kind === 'harmless' && !MAY_FAIL.has(named(k))));
    const cd = alone && parts.slice(0, i).some((_, k) => CHANGES_FOLDER.has(named(k)));
    // Into a file: by a redirection of its own, or by a later command of its pipe.
    let to = i;
    while (parts[to]?.sep === '|') {
      to++;
    }
    const aside = all.slice(i, to + 1).some((w) => w.some((a, k) => TO_FILE.test(a) && !NOWHERE.test(a + (w[k + 1] ?? ''))) || FILE_WRITERS.has(programName(w[0] ?? '')));
    // What stands between the run and its output: the rest of its pipe, or a variable that takes it.
    const after = all.slice(i + 1, to + 1);
    const captured = all[i].some((w) => /^\w+=\$$/.test(w)) || all[i][1] === '=';
    // Anything else may run several suites, and a cut can take the red one off.
    // So can one with another command after it, whose status is then the call's.
    const cut = !parts[i].direct && (after.length > 0 || parts[i].piped || !reaches);
    const filtered = captured || substituted || cut || after.some((w) => programName(w[0]) !== 'tail');
    const muddled =
      runs !== 1 || loops || aside || seps[to] === '&' || after.some((w) => printsFile(w, true)) || all.some((w, k) => (k < i || k > to) && printsFile(w, seps[k - 1] === '|'));
    const flags: Partial<Certainty> = { ...(cd ? { cd } : {}), ...(aside ? { aside } : {}), ...(muddled ? {} : { reads: filtered ? 'filtered' : 'whole' }) };
    return unsure(i) ? { ok: false, bad: false, ...flags } : { ok: reaches, bad: alone, ...flags };
  };
  let last: CommandKind | undefined;
  parts.forEach((p, i) => {
    for (const what of ['test', 'commit'] as const) {
      const within = p[what];
      if (p.kind !== what && !within) {
        continue;
      }
      const here = certainty(i);
      // A shell's own command is read as it is inside, and by what stands around the shell.
      const reads = within ? (here.reads && within.reads ? (here.reads === 'filtered' ? here.reads : within.reads) : undefined) : here.reads;
      const c: Certainty = {
        ok: here.ok && (within?.ok ?? true),
        bad: here.bad && (within?.bad ?? true),
        ...(here.cd || within?.cd ? { cd: true } : {}),
        ...(here.aside || within?.aside ? { aside: true } : {}),
        ...(reads ? { reads } : {}),
      };
      // A commit's line is git's own: it is read where the call holds the one commit.
      if (what === 'commit' && (!within || within.reads)) {
        c.reads = 'whole';
      }
      const had = out[what];
      // Two runs in one call: a success is known only when it is for both, a failure for neither alone.
      out[what] = had ? { ok: had.ok && c.ok, bad: false, ...(had.aside || c.aside ? { aside: true } : {}) } : c;
      last = what;
    }
  });
  const has = (k: One) => parts.some((p) => p.kind === k);
  const real = parts.filter((p) => p.kind !== 'harmless');
  out.kind = last ?? (has('build') ? 'build' : real.length && real.every((p) => p.kind === 'search') ? 'search' : 'other');
  return out;
}
