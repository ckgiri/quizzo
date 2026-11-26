import { afterEach, describe, expect, expectTypeOf, it } from 'vitest';
import { term, tick } from './helpers';
import {
  text, password, confirm, number, select, multiselect, autocomplete, list,
  CancelError, isCancel, configure,
} from '../src/index';
import { resetConfig } from '../src/core';

const UP = '\x1b[A';
const DOWN = '\x1b[B';
const RIGHT = '\x1b[C';
const LEFT = '\x1b[D';
const ESC = '\x1b';
const CTRL_C = '\x03';
const ENTER = '\r';
const BACKSPACE = '\x7f';
const TAB = '\t';

afterEach(() => resetConfig());

/** Common checks after a prompt ends: raw mode restored, cursor visible, input paused. */
function expectCleanedUp(t: ReturnType<typeof term>) {
  expect(t.rawCalls).toEqual([true, false]);
  expect(t.input.isRaw).toBe(false);
  expect(t.cursorVisible).toBe(true);
  expect(t.raw.endsWith('\x1b[?25h')).toBe(true);
  expect(t.input.isPaused()).toBe(true);
  expect(t.input.listenerCount('data')).toBe(0);
}

describe('text', () => {
  it('reads typed text and leaves a one-line summary', async () => {
    const t = term();
    const p = text({ message: 'Your name?', ...t.io });
    t.type('Ada', ' Love', 'lace', ENTER);
    await expect(p).resolves.toBe('Ada Lovelace');
    expect(t.screen).toBe('✔ Your name? · Ada Lovelace');
    expectCleanedUp(t);
  });

  it('shows the placeholder and puts the cursor after the question', async () => {
    const t = term();
    const p = text({ message: 'Name', placeholder: 'e.g. Ada', ...t.io });
    await tick();
    expect(t.screen).toBe('? Name › e.g. Ada');
    expect(t.cursorVisible).toBe(true);
    t.type(ENTER);
    await expect(p).resolves.toBe('');
  });

  it('returns `default` for an empty answer, Tab fills it in', async () => {
    const t = term();
    const p1 = text({ message: 'Dir', default: './src', ...t.io });
    await tick();
    expect(t.screen).toBe('? Dir › ./src');
    t.type(ENTER);
    await expect(p1).resolves.toBe('./src');

    const p2 = text({ message: 'Dir', default: './src', ...t.io });
    t.type(TAB, '/lib', ENTER);
    await expect(p2).resolves.toBe('./src/lib');
  });

  it('starts with `initial` text that can be edited', async () => {
    const t = term();
    const p = text({ message: 'Name', initial: 'hello', ...t.io });
    t.type(BACKSPACE, BACKSPACE, 'p!', ENTER);
    await expect(p).resolves.toBe('help!');
  });

  it('supports cursor movement and line editing keys', async () => {
    const t = term();
    const p = text({ message: 'X', ...t.io });
    t.type('world', '\x01', 'hello ', '\x05', '!', LEFT, LEFT, '\x1b[3~', ENTER); // ctrl+a, ctrl+e, delete
    await expect(p).resolves.toBe('hello worl!');

    const p2 = text({ message: 'X', ...t.io });
    t.type('one two three', '\x17', '\x17', 'x', ENTER); // ctrl+w twice
    await expect(p2).resolves.toBe('one x');

    const p3 = text({ message: 'X', ...t.io });
    t.type('abc', '\x15', 'z', ENTER); // ctrl+u
    await expect(p3).resolves.toBe('z');
  });

  it('handles multi-byte and wide characters', async () => {
    const t = term();
    const p = text({ message: 'X', ...t.io });
    t.type('héllo 日本 😀', BACKSPACE, ENTER);
    await expect(p).resolves.toBe('héllo 日本 ');
  });

  it('shows validation errors and clears them after a fix', async () => {
    const t = term();
    const p = text({
      message: 'Email',
      validate: (v) => v.includes('@') || 'Must contain @',
      ...t.io,
    });
    t.type('nope', ENTER);
    await tick();
    expect(t.screen).toBe('? Email › nope\n  ✖ Must contain @');
    t.type('@x.dev', ENTER);
    await expect(p).resolves.toBe('nope@x.dev');
    expect(t.screen).toBe('✔ Email · nope@x.dev');
  });

  it('supports async validation and `false` as a generic error', async () => {
    const t = term();
    let calls = 0;
    const p = text({
      message: 'User',
      validate: async (v) => {
        calls++;
        await tick(5);
        return v !== 'taken';
      },
      ...t.io,
    });
    t.type('taken', ENTER);
    await tick(20);
    expect(t.screen).toContain('✖ Invalid value');
    t.type(BACKSPACE.repeat(5), 'free', ENTER);
    await expect(p).resolves.toBe('free');
    expect(calls).toBe(2);
  });

  it('`required` rejects empty answers', async () => {
    const t = term();
    const p = text({ message: 'Name', required: true, ...t.io });
    t.type('   ', ENTER);
    await tick();
    expect(t.screen).toContain('Please enter a value');
    t.type('x', ENTER);
    await expect(p).resolves.toBe('   x');
  });

  it('`transform` maps the result and infers its type', async () => {
    const t = term();
    const p = text({ message: 'Port', transform: (v) => Number(v), ...t.io });
    expectTypeOf(p).toEqualTypeOf<Promise<number>>();
    t.type('8080', ENTER);
    await expect(p).resolves.toBe(8080);
    expect(t.screen).toBe('✔ Port · 8080');
    expectTypeOf(text({ message: 'x', ...t.io })).toEqualTypeOf<Promise<string>>();
  });

  it('keeps keys typed ahead for the next prompt', async () => {
    const t = term();
    t.type(`first${ENTER}second${ENTER}`);
    const a = await text({ message: 'A', ...t.io });
    const b = await text({ message: 'B', ...t.io });
    expect([a, b]).toEqual(['first', 'second']);
    expect(t.screen).toBe('✔ A · first\n✔ B · second');
  });

  it('cleans up the screen when a long line wraps', async () => {
    const t = term({ columns: 20 });
    const p = text({ message: 'Describe', ...t.io });
    t.type('a'.repeat(30));
    await tick();
    t.type(BACKSPACE.repeat(25), ENTER);
    await expect(p).resolves.toBe('aaaaa');
    expect(t.screen).toBe('✔ Describe · aaaaa');
  });
});

describe('password', () => {
  it('never draws the secret', async () => {
    const t = term();
    const p = password({ message: 'Password', ...t.io });
    t.type('hunter2', ENTER);
    await expect(p).resolves.toBe('hunter2');
    expect(t.raw).not.toContain('hunter2');
    expect(t.screen).toBe('✔ Password · •••••••');
  });

  it('supports a custom or empty mask and validation', async () => {
    const t = term();
    const p = password({ message: 'PIN', mask: '', validate: (v) => v.length === 4 || 'Need 4 digits', ...t.io });
    t.type('12', ENTER);
    await tick();
    expect(t.screen).toBe('? PIN ›\n  ✖ Need 4 digits');
    t.type('34', ENTER);
    await expect(p).resolves.toBe('1234');
    expect(t.raw).not.toMatch(/1234/);

    const p2 = password({ message: 'PIN', mask: '*', ...t.io });
    t.type('ab', ENTER);
    await expect(p2).resolves.toBe('ab');
    expect(t.screen.split('\n').pop()).toBe('✔ PIN · **');
  });
});

describe('confirm', () => {
  it('y and n answer immediately', async () => {
    const t = term();
    const p = confirm({ message: 'Continue?', ...t.io });
    await tick();
    expect(t.screen).toBe('? Continue? › ○ Yes / ● No');
    t.type('y');
    await expect(p).resolves.toBe(true);
    expect(t.screen).toBe('✔ Continue? · Yes');

    const p2 = confirm({ message: 'Again?', initial: true, ...t.io });
    t.type('N');
    await expect(p2).resolves.toBe(false);
  });

  it('Enter submits the current choice; arrows toggle', async () => {
    const t = term();
    await (async () => {
      const p = confirm({ message: 'A', initial: true, ...t.io });
      t.type(ENTER);
      await expect(p).resolves.toBe(true);
    })();
    const p = confirm({ message: 'B', active: 'Sure', inactive: 'Nope', ...t.io });
    t.type(LEFT);
    await tick();
    expect(t.screen.split('\n').pop()).toBe('? B › ● Sure / ○ Nope');
    t.type(RIGHT, TAB, ENTER);
    await expect(p).resolves.toBe(true);
    expect(t.screen.split('\n').pop()).toBe('✔ B · Sure');
  });
});

describe('number', () => {
  it('reads a number', async () => {
    const t = term();
    const p = number({ message: 'Age', ...t.io });
    t.type('4a2', ENTER); // letters are ignored
    await expect(p).resolves.toBe(42);
    expect(t.screen).toBe('✔ Age · 42');
  });

  it('arrow keys step and clamp to min/max', async () => {
    const t = term();
    const p = number({ message: 'N', initial: 8, max: 10, step: 1, ...t.io });
    t.type(UP, UP, UP, UP, ENTER);
    await expect(p).resolves.toBe(10);

    const p2 = number({ message: 'N', min: 0, step: 0.1, float: true, ...t.io });
    t.type(UP, UP, UP, ENTER);
    await expect(p2).resolves.toBe(0.2); // first press starts at min, then 0.1, 0.2

    const p3 = number({ message: 'N', min: 5, ...t.io });
    t.type(DOWN, DOWN, ENTER);
    await expect(p3).resolves.toBe(5);
  });

  it('validates the range, integers and custom rules', async () => {
    const t = term();
    const p = number({ message: 'N', min: 1, max: 9, validate: (n) => n % 2 === 1 || 'Must be odd', ...t.io });
    t.type('12', ENTER);
    await tick();
    expect(t.screen).toContain('Must be at most 9');
    t.type(BACKSPACE, BACKSPACE, '0', ENTER);
    await tick();
    expect(t.screen).toContain('Must be at least 1');
    t.type(BACKSPACE, '4', ENTER);
    await tick();
    expect(t.screen).toContain('Must be odd');
    t.type(BACKSPACE, ENTER);
    await tick();
    expect(t.screen).toContain('Please enter a number');
    t.type('-', ENTER);
    await tick();
    expect(t.screen).toContain('Please enter a valid number');
    t.type(BACKSPACE, '7', ENTER);
    await expect(p).resolves.toBe(7);
  });

  it('floats only with `float: true`; `default` for empty input', async () => {
    const t = term();
    const p = number({ message: 'N', float: true, ...t.io });
    t.type('-1.5', ENTER);
    await expect(p).resolves.toBe(-1.5);
    const p2 = number({ message: 'N', ...t.io });
    t.type('1.5', ENTER); // '.' ignored
    await expect(p2).resolves.toBe(15);
    const p3 = number({ message: 'N', default: 3, ...t.io });
    t.type(ENTER);
    await expect(p3).resolves.toBe(3);
  });

  it('rejects bad options', () => {
    expect(() => number({ message: 'N', min: 2, max: 1 })).toThrow(RangeError);
    expect(() => number({ message: 'N', step: 0 })).toThrow(RangeError);
  });
});

describe('select', () => {
  const colors = [
    { value: 'red', label: 'Red', hint: 'warm' },
    { value: 'green', label: 'Green' },
    { value: 'blue', label: 'Blue', disabled: 'sold out' },
    { value: 'black', label: 'Black' },
  ];

  it('moves with arrows and resolves with the value', async () => {
    const t = term();
    const p = select({ message: 'Color', choices: colors, ...t.io });
    await tick();
    expect(t.screen).toBe('? Color ›\n❯ Red warm\n  Green\n  Blue (sold out)\n  Black');
    expect(t.cursorVisible).toBe(false);
    t.type(DOWN, DOWN); // skips the disabled choice
    await tick();
    expect(t.screen).toBe('? Color ›\n  Red\n  Green\n  Blue (sold out)\n❯ Black');
    t.type(ENTER);
    await expect(p).resolves.toBe('black');
    expect(t.screen).toBe('✔ Color · Black');
    expectCleanedUp(t);
  });

  it('infers a union of the choice values', () => {
    const t = term();
    const p1 = select({ message: 'x', choices: ['a', 'b'], ...t.io });
    expectTypeOf(p1).toEqualTypeOf<Promise<'a' | 'b'>>();
    const p2 = select({ message: 'x', choices: [{ value: 1, label: 'One' }, { value: 2 }], ...t.io });
    expectTypeOf(p2).toEqualTypeOf<Promise<1 | 2>>();
    const p3 = multiselect({ message: 'x', choices: ['a', { value: 'b' }], ...t.io });
    expectTypeOf(p3).toEqualTypeOf<Promise<('a' | 'b')[]>>();
    t.type(CTRL_C);
    return Promise.allSettled([p1, p2, p3]);
  });

  it('loops, supports j/k, home/end and `initial`', async () => {
    const t = term();
    const p = select({ message: 'C', choices: colors, ...t.io });
    t.type(UP, ENTER); // loops to the last
    await expect(p).resolves.toBe('black');

    const p2 = select({ message: 'C', choices: colors, initial: 'green', ...t.io });
    t.type('j', 'k', 'k', ENTER);
    await expect(p2).resolves.toBe('red');

    const p3 = select({ message: 'C', choices: colors, loop: false, ...t.io });
    t.type(UP, ENTER);
    await expect(p3).resolves.toBe('red');

    const p4 = select({ message: 'C', choices: colors, ...t.io });
    t.type('\x1b[F', ENTER);
    await expect(p4).resolves.toBe('black');
  });

  it('scrolls with `pageSize` and shows how many are hidden', async () => {
    const t = term();
    const choices = Array.from({ length: 10 }, (_, i) => `item ${i + 1}`);
    const p = select({ message: 'Pick', choices, pageSize: 3, ...t.io });
    await tick();
    expect(t.screen).toBe('? Pick ›\n❯ item 1\n  item 2\n  item 3\n  ↓ 7 more');
    t.type(DOWN, DOWN, DOWN, DOWN);
    await tick();
    expect(t.screen).toBe('? Pick ›\n  ↑ 2 more\n  item 3\n  item 4\n❯ item 5\n  ↓ 5 more');
    t.type('\x1b[6~'); // page down
    await tick();
    expect(t.screen).toContain('❯ item 8');
    t.type(UP.repeat(8), ENTER);
    await expect(p).resolves.toBe('item 10'); // loops around from item 1
  });

  it('caps the page size to the terminal height', async () => {
    const t = term({ rows: 5 });
    const p = select({ message: 'Pick', choices: ['a', 'b', 'c', 'd', 'e'], ...t.io });
    await tick();
    expect(t.screen).toBe('? Pick ›\n❯ a\n  b\n  ↓ 3 more');
    t.type(ENTER);
    await p;
  });

  it('type-to-filter with `filter: true`', async () => {
    const t = term();
    const p = select({ message: 'Lang', choices: ['JavaScript', 'TypeScript', 'Python', 'Java'], filter: true, ...t.io });
    await tick();
    expect(t.screen.split('\n')[0]).toBe('? Lang › Type to filter');
    t.type('java');
    await tick();
    expect(t.screen).toBe('? Lang › java\n❯ JavaScript\n  Java');
    t.type('x');
    await tick();
    expect(t.screen).toBe('? Lang › javax\n  No matches');
    t.type(ENTER);
    await tick();
    expect(t.screen).toContain('No matching choice');
    t.type(ESC); // clears the filter instead of cancelling
    await tick();
    expect(t.screen.split('\n')[0]).toBe('? Lang › Type to filter');
    t.type('py', ENTER);
    await expect(p).resolves.toBe('Python');
  });

  it('rejects choices that cannot be selected', () => {
    expect(() => select({ message: 'x', choices: [] })).toThrow(/no enabled choice/);
    expect(() => select({ message: 'x', choices: [{ value: 1, disabled: true }] })).toThrow(TypeError);
  });
});

describe('multiselect', () => {
  const tools = ['eslint', 'prettier', 'vitest', { value: 'jest', disabled: true }] as const;

  it('space toggles, Enter submits values in choice order', async () => {
    const t = term();
    const p = multiselect({ message: 'Tools', choices: tools, ...t.io });
    await tick();
    expect(t.screen).toBe(
      '? Tools › (space: select, a: all, enter: submit)\n❯ ◯ eslint\n  ◯ prettier\n  ◯ vitest\n  ◯ jest (disabled)',
    );
    t.type(DOWN, DOWN, ' ', UP, UP, ' ', DOWN, ' ', ' ');
    await tick();
    expect(t.screen).toBe(
      '? Tools › (space: select, a: all, enter: submit)\n  ◉ eslint\n❯ ◯ prettier\n  ◉ vitest\n  ◯ jest (disabled)',
    );
    t.type(ENTER);
    await expect(p).resolves.toEqual(['eslint', 'vitest']);
    expect(t.screen).toBe('✔ Tools · eslint, vitest');
    expectCleanedUp(t);
  });

  it('`a` toggles all enabled choices, `i` inverts, `initial` pre-checks', async () => {
    const t = term();
    const p = multiselect({ message: 'T', choices: tools, ...t.io });
    t.type('a', ENTER);
    await expect(p).resolves.toEqual(['eslint', 'prettier', 'vitest']);

    const p2 = multiselect({ message: 'T', choices: tools, initial: ['vitest', 'jest'], ...t.io });
    t.type('a', 'a', ENTER); // all on, then all off
    await expect(p2).resolves.toEqual([]);

    const p3 = multiselect({ message: 'T', choices: tools, initial: ['vitest'], ...t.io });
    t.type('i', ENTER);
    await expect(p3).resolves.toEqual(['eslint', 'prettier']);

    const p4 = multiselect({ message: 'T', choices: tools, ...t.io });
    t.type(RIGHT, DOWN, RIGHT, LEFT, ENTER);
    await expect(p4).resolves.toEqual(['eslint']);
  });

  it('enforces `required`, `min`, `max` and `validate`', async () => {
    const t = term();
    const p = multiselect({ message: 'T', choices: tools, required: true, max: 2, validate: (v) => !v.includes('prettier') || 'No prettier', ...t.io });
    t.type(ENTER);
    await tick();
    expect(t.screen).toContain('✖ Select at least one option');
    t.type('a');
    await tick();
    expect(t.screen).toContain('✖ Select at most 2');
    t.type(' ', DOWN, ' ', DOWN, ' ');
    await tick();
    expect(t.screen).toContain('✖ Select at most 2');
    t.type(UP, ENTER);
    await tick();
    expect(t.screen).toContain('✖ No prettier');
    t.type(' ', DOWN, ' ', ENTER);
    await expect(p).resolves.toEqual(['eslint', 'vitest']);

    const p2 = multiselect({ message: 'T', choices: tools, min: 2, ...t.io });
    t.type(' ', ENTER);
    await tick();
    expect(t.screen).toContain('✖ Select at least 2 options');
    t.type(DOWN, ' ', ENTER);
    await expect(p2).resolves.toEqual(['eslint', 'prettier']);
  });

  it('filters, keeping checks across filters', async () => {
    const t = term();
    const p = multiselect({ message: 'T', choices: tools, filter: true, instructions: false, ...t.io });
    t.type('pre', ' ');
    await tick();
    expect(t.screen).toBe('? T › pre\n❯ ◉ prettier');
    t.type('\x15', 'vit', ' ', '\x15');
    await tick();
    expect(t.screen.split('\n').slice(1, 4)).toEqual(['❯ ◯ eslint', '  ◉ prettier', '  ◉ vitest']);
    t.type(ENTER);
    await expect(p).resolves.toEqual(['prettier', 'vitest']);
  });

  it('paginates', async () => {
    const t = term();
    const p = multiselect({ message: 'N', choices: [1, 2, 3, 4, 5], pageSize: 2, instructions: 'pick some', ...t.io });
    t.type(DOWN, DOWN, ' ');
    await tick();
    expect(t.screen).toBe('? N › pick some\n  ↑ 1 more\n  ◯ 2\n❯ ◉ 3\n  ↓ 2 more');
    t.type(ENTER);
    await expect(p).resolves.toEqual([3]);
  });
});

describe('autocomplete', () => {
  it('filters static choices as you type', async () => {
    const t = term();
    const p = autocomplete({ message: 'Country', choices: ['Germany', 'France', 'Finland', 'Spain'], ...t.io });
    t.type('f');
    await tick();
    expect(t.screen).toBe('? Country › f\n❯ France\n  Finland');
    t.type(DOWN, ENTER);
    await expect(p).resolves.toBe('Finland');
    expect(t.screen).toBe('✔ Country · Finland');
  });

  it('loads choices from an async `source`, aborting stale requests', async () => {
    const t = term();
    const seen: string[] = [];
    const signals: Record<string, AbortSignal> = {};
    const data = [{ value: 1, label: 'react' }, { value: 2, label: 'redux' }, { value: 3, label: 'vue' }];
    const p = autocomplete({
      message: 'Package',
      source: async (q, signal) => {
        seen.push(q);
        signals[q] = signal;
        await tick(5);
        return data.filter((d) => d.label.includes(q));
      },
      ...t.io,
    });
    expectTypeOf(p).toEqualTypeOf<Promise<number>>();
    await tick();
    expect(t.screen).toBe('? Package › Type to filter\n  Searching…');
    await tick(20);
    expect(t.screen.split('\n')).toHaveLength(4);
    t.type('r', 'e');
    t.type(ENTER); // waits for the pending search
    await expect(p).resolves.toBe(1);
    expect(seen).toEqual(['', 'r', 're']);
    expect(signals.r!.aborted).toBe(true); // superseded by 're'
    expect(signals.re!.aborted).toBe(true); // the prompt ended
  });

  it('shows source errors', async () => {
    const t = term();
    const p = autocomplete({
      message: 'P',
      source: async (q) => {
        if (q === 'x') throw new Error('Network down');
        return ['a'];
      },
      ...t.io,
    });
    t.type('x');
    await tick(10);
    expect(t.screen).toContain('✖ Network down');
    t.type(BACKSPACE);
    await tick(10);
    t.type(ENTER);
    await expect(p).resolves.toBe('a');
  });
});

describe('list', () => {
  it('splits, trims and drops empty items', async () => {
    const t = term();
    const p = list({ message: 'Tags', ...t.io });
    t.type('a, b,,c ', ENTER);
    await expect(p).resolves.toEqual(['a', 'b', 'c']);
    expect(t.screen).toBe('✔ Tags · a, b, c');
  });

  it('supports a separator, min/max and validate', async () => {
    const t = term();
    const p = list({ message: 'Words', separator: /\s+/, min: 2, max: 3, validate: (items) => !items.includes('bad') || 'No bad words', ...t.io });
    t.type('one', ENTER);
    await tick();
    expect(t.screen).toContain('Enter at least 2 items');
    t.type(' two three four', ENTER);
    await tick();
    expect(t.screen).toContain('Enter at most 3 items');
    t.type('\x15', 'bad x', ENTER);
    await tick();
    expect(t.screen).toContain('No bad words');
    t.type('\x15', 'ok fine', ENTER);
    await expect(p).resolves.toEqual(['ok', 'fine']);
  });
});

describe('cancellation and cleanup', () => {
  it('Ctrl+C rejects with CancelError and restores the terminal', async () => {
    const t = term();
    const p = text({ message: 'Name', ...t.io });
    t.type('abc', CTRL_C);
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CancelError);
    expect(isCancel(error)).toBe(true);
    expect(t.screen).toBe('✖ Name');
    expectCleanedUp(t);
  });

  it('Esc cancels every prompt type', async () => {
    for (const make of [
      (io: object) => text({ message: 'x', ...io }),
      (io: object) => password({ message: 'x', ...io }),
      (io: object) => confirm({ message: 'x', ...io }),
      (io: object) => number({ message: 'x', ...io }),
      (io: object) => select({ message: 'x', choices: ['a'], ...io }),
      (io: object) => multiselect({ message: 'x', choices: ['a'], ...io }),
      (io: object) => autocomplete({ message: 'x', choices: ['a'], ...io }),
      (io: object) => list({ message: 'x', ...io }),
    ]) {
      const t = term();
      const p = make(t.io);
      t.type(ESC);
      await expect(p).rejects.toBeInstanceOf(CancelError);
      expectCleanedUp(t);
    }
  });

  it('Ctrl+C works while async validation is running', async () => {
    const t = term();
    const p = text({ message: 'x', validate: () => new Promise(() => {}), ...t.io });
    t.type('a', ENTER);
    await tick(80);
    expect(t.screen).toBe('? x › a …');
    t.type(CTRL_C);
    await expect(p).rejects.toBeInstanceOf(CancelError);
    expectCleanedUp(t);
  });

  it('an AbortSignal cancels the prompt', async () => {
    const t = term();
    const controller = new AbortController();
    const p = select({ message: 'x', choices: ['a'], signal: controller.signal, ...t.io });
    await tick();
    controller.abort(new Error('timeout'));
    const error = await p.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CancelError);
    expect((error as Error).cause).toEqual(new Error('timeout'));
    expectCleanedUp(t);
  });

  it('an already-aborted signal rejects without drawing', async () => {
    const t = term();
    const p = confirm({ message: 'x', signal: AbortSignal.abort(), ...t.io });
    await expect(p).rejects.toBeInstanceOf(CancelError);
    expect(t.raw).toBe('');
    expect(t.rawCalls).toEqual([]);
  });

  it('errors thrown by user callbacks reject after cleaning up', async () => {
    const t = term();
    const p = text({ message: 'x', validate: () => { throw new Error('boom'); }, ...t.io });
    t.type('a', ENTER);
    await expect(p).rejects.toThrow('boom');
    expectCleanedUp(t);

    const t2 = term();
    const p2 = text({ message: 'x', transform: async () => { throw new Error('bad'); }, ...t2.io });
    t2.type(ENTER);
    await expect(p2).rejects.toThrow('bad');
    expectCleanedUp(t2);
  });

  it('leaves a stream that was already flowing/raw as it was', async () => {
    const t = term();
    t.input.isRaw = true;
    t.input.on('data', () => {});
    const p = text({ message: 'x', ...t.io });
    t.type('a', ENTER);
    await p;
    expect(t.input.isRaw).toBe(true);
    expect(t.input.isPaused()).toBe(false);
  });
});

describe('theme and colors', () => {
  it('colors are off with color: false and on with color: true', async () => {
    const t = term();
    const p = text({ message: 'x', ...t.io, color: true });
    t.type('a', ENTER);
    await p;
    expect(t.raw).toContain('\x1b[32m✔\x1b[39m');
    expect(t.raw).toContain('\x1b[1mx\x1b[22m');

    const t2 = term();
    const p2 = text({ message: 'x', ...t2.io });
    t2.type('a', ENTER);
    await p2;
    expect(t2.raw).not.toMatch(/\x1b\[\d+m/);
  });

  it('custom symbols and styles', async () => {
    const t = term();
    const p = select({
      message: 'x',
      choices: ['a', 'b'],
      theme: { symbols: { pointer: '→', done: 'OK', prompt: '>>' }, styles: { highlight: (s) => `[${s}]`, answer: ['bold'] } },
      ...t.io,
    });
    await tick();
    expect(t.screen).toBe('>> x ›\n[→] [a]\n  b');
    t.type(ENTER);
    await p;
    expect(t.screen).toBe('OK x · a');
  });

  it('configure() sets defaults for every prompt', async () => {
    const t = term();
    configure({ input: t.input, output: t.output, color: false, theme: { symbols: { done: 'v' } } });
    configure({ theme: { symbols: { answerSeparator: '=' } } });
    const p = text({ message: 'x' });
    t.type('a', ENTER);
    await p;
    expect(t.screen).toBe('v x = a');
  });

  it('a bad message is a TypeError', () => {
    expect(() => text({} as never)).toThrow(TypeError);
  });
});

describe('input chunking', () => {
  it('joins an escape sequence split across reads', async () => {
    const t = term();
    const p = select({ message: 'x', choices: ['a', 'b', 'c'], ...t.io });
    t.type('\x1b[');
    await tick();
    t.type('B\x1b[1;');
    await tick();
    t.type('2B', ENTER);
    await expect(p).resolves.toBe('c');
  });

  it('a lone Esc is still Esc', async () => {
    const t = term();
    const p = select({ message: 'x', choices: ['a'], ...t.io });
    t.type('\x1b');
    await expect(p).rejects.toBeInstanceOf(CancelError);
  });

  it('re-draws on resize', async () => {
    const t = term();
    const p = text({ message: 'x', ...t.io });
    await tick();
    const before = t.raw.length;
    t.output.columns = 40;
    t.output.emit('resize');
    expect(t.raw.length).toBeGreaterThan(before);
    t.type(ENTER);
    await p;
    expect(t.output.listenerCount('resize')).toBe(0);
  });
});
