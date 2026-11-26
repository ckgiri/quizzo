import { describe, expect, expectTypeOf, it } from 'vitest';
import { term, tick } from './helpers';
import quizzo, {
  prompt, text, confirm, select, multiselect, number, password, list, autocomplete,
  CancelError, PromptError, isCancel,
} from '../src/index';
import { parseKeys } from '../src/keys';
import { detectColor, detectUnicode, stringWidth, stripAnsi } from '../src/ansi';

const DOWN = '\x1b[B';
const ENTER = '\r';

describe('quizzo([...]) flow', () => {
  it('asks in order and returns a typed answers object', async () => {
    const t = term();
    const p = quizzo(
      [
        { name: 'name', message: 'Project name?', default: 'app' },
        { type: 'select', name: 'lang', message: 'Language', choices: [{ value: 'ts', label: 'TypeScript' }, { value: 'js', label: 'JavaScript' }] },
        { type: 'confirm', name: 'git', message: 'Init git?', initial: true },
        { type: 'multiselect', name: 'tools', message: 'Tools', choices: ['eslint', 'vitest'] },
        { type: 'number', name: 'port', message: 'Port', initial: 3000 },
        { name: 'port2', message: 'Port 2', transform: (v: string) => Number(v), when: false },
        { type: 'list', name: 'tags', message: 'Tags', when: (a) => a.git === true },
      ],
      t.io,
    );
    expectTypeOf(p).toEqualTypeOf<Promise<{
      name: string;
      lang: 'ts' | 'js';
      git: boolean;
      tools: ('eslint' | 'vitest')[];
      port: number;
      port2?: number;
      tags?: string[];
    }>>();
    t.type(ENTER, DOWN, ENTER, ENTER, ' ', ENTER, ENTER, 'x,y', ENTER);
    await expect(p).resolves.toEqual({ name: 'app', lang: 'js', git: true, tools: ['eslint'], port: 3000, tags: ['x', 'y'] });
    expect(t.screen).toBe(
      [
        '✔ Project name? · app',
        '✔ Language · JavaScript',
        '✔ Init git? · Yes',
        '✔ Tools · eslint',
        '✔ Port · 3000',
        '✔ Tags · x, y',
      ].join('\n'),
    );
  });

  it('`when` and `message` see earlier answers; `answers` skips known questions', async () => {
    const t = term();
    const seen: unknown[] = [];
    const p = quizzo(
      [
        { name: 'first', message: 'First' },
        { name: 'skipped', message: 'Skipped' },
        {
          name: 'second',
          message: (a) => `Hi ${a.first}, again?`,
          when: async (a) => {
            seen.push({ ...a });
            return true;
          },
        },
      ],
      { ...t.io, answers: { skipped: 'given' } },
    );
    t.type('Ada', ENTER, 'yes', ENTER);
    await expect(p).resolves.toEqual({ skipped: 'given', first: 'Ada', second: 'yes' });
    expect(seen).toEqual([{ skipped: 'given', first: 'Ada' }]);
    expect(t.screen).toContain('✔ Hi Ada, again? · yes');
  });

  it('a cancel rejects with the answers so far', async () => {
    const t = term();
    const p = quizzo([{ name: 'a', message: 'A' }, { name: 'b', message: 'B' }, { name: 'c', message: 'C' }], t.io);
    t.type('1', ENTER, '\x03');
    const error = await p.catch((e: unknown) => e);
    expect(isCancel(error)).toBe(true);
    expect((error as CancelError).answers).toEqual({ a: '1' });
    expect(t.screen).toBe('✔ A · 1\n✖ B');
  });

  it('validates questions', async () => {
    await expect(quizzo([{ type: 'nope', name: 'x', message: 'x' } as never])).rejects.toThrow(/unknown question type/);
    await expect(quizzo([{ message: 'x' } as never])).rejects.toThrow(/name/);
    await expect(quizzo('x' as never)).rejects.toThrow(TypeError);
  });

  it('default export has everything attached; prompt is an alias', () => {
    expect(prompt).toBe(quizzo);
    expect(quizzo.prompt).toBe(quizzo);
    expect(quizzo.text).toBe(text);
    expect(quizzo.select).toBe(select);
    expect(quizzo.CancelError).toBe(CancelError);
    for (const fn of [confirm, multiselect, number, password, list, autocomplete]) expect(Object.values(quizzo)).toContain(fn);
  });
});

describe('non-interactive input (not a TTY)', () => {
  it('reads one line per prompt and prints question and answer', async () => {
    const t = term({ tty: false });
    t.input.end('Ada\ny\n2\n1, 3\n42\nsecret\na,b\nfin\n');
    expect(await text({ message: 'Name', ...t.io })).toBe('Ada');
    expect(await confirm({ message: 'Sure?', ...t.io })).toBe(true);
    expect(await select({ message: 'Pick', choices: ['a', 'b', 'c'], ...t.io })).toBe('b');
    expect(await multiselect({ message: 'Many', choices: ['a', 'b', 'c'], ...t.io })).toEqual(['a', 'c']);
    expect(await number({ message: 'N', ...t.io })).toBe(42);
    expect(await password({ message: 'Pw', ...t.io })).toBe('secret');
    expect(await list({ message: 'L', ...t.io })).toEqual(['a', 'b']);
    expect(await autocomplete({ message: 'Country', choices: ['Finland', 'France'], ...t.io })).toBe('Finland');
    expect(t.rawCalls).toEqual([]);
    expect(t.raw).not.toContain('\x1b');
    expect(t.raw).toContain('? Pick (number or name)\n  1) a\n  2) b\n  3) c\n✔ Pick · b\n');
    expect(t.raw).toContain('✔ Pw · ••••••');
    expect(t.raw).not.toContain('secret');
  });

  it('an empty line or end of input uses the default / initial', async () => {
    const t = term({ tty: false });
    t.input.end('\n\n\n');
    expect(await text({ message: 'A', default: 'def', ...t.io })).toBe('def');
    expect(await confirm({ message: 'B', initial: true, ...t.io })).toBe(true);
    expect(await select({ message: 'C', choices: ['x', 'y'], initial: 'y', ...t.io })).toBe('y');
    // input has ended: every prompt behaves like an immediate Enter
    expect(await number({ message: 'D', initial: 7, ...t.io })).toBe(7);
    expect(await multiselect({ message: 'E', choices: ['x', 'y'], initial: ['x'], ...t.io })).toEqual(['x']);
    expect(await confirm({ message: 'F', ...t.io })).toBe(false);
    expect(await text({ message: 'G', ...t.io })).toBe('');
  });

  it('matches choices by number, label or value', async () => {
    const t = term({ tty: false });
    t.input.end('green\nBLUE\n3\n');
    const choices = [{ value: 1, label: 'Red' }, { value: 2, label: 'Green' }, { value: 3, label: 'Blue' }];
    expect(await select({ message: 'a', choices, ...t.io })).toBe(2);
    expect(await select({ message: 'b', choices, ...t.io })).toBe(3);
    expect(await select({ message: 'c', choices, ...t.io })).toBe(3);
  });

  it('invalid answers reject with PromptError', async () => {
    const t = term({ tty: false });
    t.input.end('maybe\npurple\nabc\n\nx\n');
    await expect(confirm({ message: 'Sure?', ...t.io })).rejects.toThrow(/Please answer y or n/);
    await expect(select({ message: 'Pick', choices: ['a'], ...t.io })).rejects.toThrow(/No choice matches 'purple'/);
    await expect(number({ message: 'N', ...t.io })).rejects.toBeInstanceOf(PromptError);
    await expect(text({ message: 'Name', required: true, ...t.io })).rejects.toThrow('Name Please enter a value');
    await expect(select({ message: 'Pick', choices: [{ value: 'x', disabled: true }, 'y'], ...t.io })).rejects.toThrow(/disabled/);
  });

  it('runs validate and transform', async () => {
    const t = term({ tty: false });
    t.input.end('5\nabc\n');
    expect(await text({ message: 'n', transform: Number, validate: (v) => /^\d+$/.test(v), ...t.io })).toBe(5);
    await expect(text({ message: 'n', validate: (v) => /^\d+$/.test(v) || 'digits only', ...t.io })).rejects.toThrow('digits only');
  });

  it('waits for lines that arrive later and works with a flow', async () => {
    const t = term({ tty: false });
    const p = quizzo([{ name: 'a', message: 'A' }, { type: 'confirm', name: 'b', message: 'B' }], t.io);
    await tick();
    t.input.write('hello\r\n');
    await tick();
    t.input.write('yes');
    t.input.end();
    await expect(p).resolves.toEqual({ a: 'hello', b: true });
    expect(t.input.isPaused()).toBe(true);
  });

  it('an AbortSignal cancels a pending read', async () => {
    const t = term({ tty: false });
    const controller = new AbortController();
    const p = text({ message: 'x', signal: controller.signal, ...t.io });
    await tick();
    controller.abort();
    await expect(p).rejects.toBeInstanceOf(CancelError);
  });

  it('autocomplete with a source uses the line as the query', async () => {
    const t = term({ tty: false });
    t.input.end('vu\n');
    const p = autocomplete({ message: 'pkg', source: (q) => ['react', 'vue'].filter((x) => x.includes(q)), ...t.io });
    await expect(p).resolves.toBe('vue');
  });
});

describe('key parser', () => {
  const names = (s: string) => parseKeys(s).map((k) => (k.ctrl ? 'ctrl+' : '') + (k.meta ? 'meta+' : '') + (k.shift ? 'shift+' : '') + k.name);

  it('parses arrows, enter, editing keys and escape', () => {
    expect(names('\x1b[A\x1b[B\x1b[C\x1b[D\x1bOA')).toEqual(['up', 'down', 'right', 'left', 'up']);
    expect(names('\r\n\r\n\n\t\x7f\b')).toEqual(['return', 'return', 'return', 'tab', 'backspace', 'backspace']);
    expect(names('\x1b[H\x1b[F\x1b[1~\x1b[4~\x1b[3~\x1b[5~\x1b[6~\x1b[Z')).toEqual(['home', 'end', 'home', 'end', 'delete', 'pageup', 'pagedown', 'shift+tab']);
    expect(names('\x1b')).toEqual(['escape']);
    expect(names('\x1b\x1b')).toEqual(['escape', 'escape']);
    expect(names('\x03\x01\x00')).toEqual(['ctrl+c', 'ctrl+a', 'ctrl+space']);
    expect(names('\x1b[1;5C\x1bb\x1b\x7f')).toEqual(['ctrl+right', 'meta+b', 'meta+backspace']);
    expect(names('\x1b[200~hi\x1b[201~')).toEqual(['h', 'i']);
  });

  it('parses text including surrogate pairs', () => {
    const keys = parseKeys('aZ 😀');
    expect(keys.map((k) => k.char)).toEqual(['a', 'Z', ' ', '😀']);
    expect(names('aZ ')).toEqual(['a', 'shift+z', 'space']);
  });
});

describe('terminal detection', () => {
  it('FORCE_COLOR beats NO_COLOR beats TTY detection', () => {
    expect(detectColor({ isTTY: true }, {})).toBe(true);
    expect(detectColor({ isTTY: false }, {})).toBe(false);
    expect(detectColor({ isTTY: true }, { NO_COLOR: '1' })).toBe(false);
    expect(detectColor({ isTTY: true }, { NO_COLOR: '' })).toBe(true);
    expect(detectColor({ isTTY: true }, { TERM: 'dumb' })).toBe(false);
    expect(detectColor({ isTTY: false }, { FORCE_COLOR: '1' })).toBe(true);
    expect(detectColor({ isTTY: false }, { FORCE_COLOR: '', NO_COLOR: '1' })).toBe(true);
    expect(detectColor({ isTTY: true }, { FORCE_COLOR: '0' })).toBe(false);
    expect(detectColor({ isTTY: true }, { FORCE_COLOR: 'false' })).toBe(false);
  });

  it('falls back to ASCII symbols on legacy Windows consoles', () => {
    expect(detectUnicode({}, 'linux')).toBe(true);
    expect(detectUnicode({ TERM: 'linux' }, 'linux')).toBe(false);
    expect(detectUnicode({}, 'win32')).toBe(false);
    expect(detectUnicode({ WT_SESSION: 'x' }, 'win32')).toBe(true);
    expect(detectUnicode({ TERM_PROGRAM: 'vscode' }, 'win32')).toBe(true);
  });

  it('measures visible width', () => {
    expect(stringWidth('\x1b[31mabc\x1b[39m')).toBe(3);
    expect(stringWidth('日本')).toBe(4);
    expect(stringWidth('😀a')).toBe(3);
    expect(stringWidth('é')).toBe(1);
    expect(stripAnsi('\x1b[1mx\x1b[22m')).toBe('x');
  });
});
