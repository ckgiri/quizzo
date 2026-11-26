// A small, synchronous keypress parser for raw-mode terminal input.

export interface Key {
  /** `'up'`, `'down'`, `'return'`, `'backspace'`, `'escape'`, `'space'`, a lowercase letter, or the character itself. */
  name: string;
  /** The raw characters that produced this key. */
  sequence: string;
  /** Printable text to insert, if this key types something. */
  char?: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

const CSI_LETTERS: Record<string, string> = {
  A: 'up', B: 'down', C: 'right', D: 'left', E: 'clear', F: 'end', H: 'home',
  P: 'f1', Q: 'f2', R: 'f3', S: 'f4', Z: 'tab',
};

const CSI_TILDE: Record<string, string> = {
  '1': 'home', '2': 'insert', '3': 'delete', '4': 'end', '5': 'pageup', '6': 'pagedown', '7': 'home', '8': 'end',
};

function key(name: string, sequence: string, extra: Partial<Key> = {}): Key {
  return { name, sequence, ctrl: false, meta: false, shift: false, ...extra };
}

function printable(ch: string, meta = false): Key {
  const lower = ch.toLowerCase();
  const isLetter = lower !== ch.toUpperCase();
  return key(ch === ' ' ? 'space' : isLetter ? lower : ch, meta ? `\x1b${ch}` : ch, {
    char: meta ? undefined : ch,
    meta,
    shift: isLetter && ch !== lower,
  });
}

/** Split a chunk of terminal input into keypresses. */
export function parseKeys(input: string): Key[] {
  const keys: Key[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;

    if (ch === '\x1b') {
      const next = input[i + 1];
      if (next === '[' || next === 'O') {
        let j = i + 2;
        while (j < input.length && /[0-9;]/.test(input[j]!)) j++;
        const final = input[j];
        if (final === undefined) {
          // Incomplete sequence: treat the ESC as a key on its own and re-read the rest as text.
          keys.push(key('escape', '\x1b'));
          i++;
          continue;
        }
        const params = input.slice(i + 2, j);
        const sequence = input.slice(i, j + 1);
        i = j + 1;
        // Bracketed paste markers carry no key.
        if (final === '~' && (params === '200' || params === '201')) continue;
        const parts = params.split(';');
        const mod = Math.max(0, (Number(parts[1] ?? (final === '~' ? '' : parts[0])) || 1) - 1);
        const mods = { shift: (mod & 1) !== 0, meta: (mod & 2) !== 0, ctrl: (mod & 4) !== 0 };
        const name = final === '~' ? CSI_TILDE[parts[0] ?? ''] : CSI_LETTERS[final];
        if (final === 'Z') mods.shift = true;
        keys.push(key(name ?? 'unknown', sequence, mods));
        continue;
      }
      if (next === undefined || next === '\x1b') {
        keys.push(key('escape', '\x1b'));
        i++;
        continue;
      }
      if (next === '\r' || next === '\x7f') {
        keys.push(key(next === '\r' ? 'return' : 'backspace', `\x1b${next}`, { meta: true }));
        i += 2;
        continue;
      }
      const cp = input.codePointAt(i + 1)!;
      const c = String.fromCodePoint(cp);
      keys.push(printable(c, true));
      i += 1 + c.length;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      const seq = ch === '\r' && input[i + 1] === '\n' ? '\r\n' : ch;
      keys.push(key('return', seq));
      i += seq.length;
      continue;
    }
    if (ch === '\t') { keys.push(key('tab', ch)); i++; continue; }
    if (ch === '\x7f' || ch === '\b') { keys.push(key('backspace', ch)); i++; continue; }
    if (ch === '\x00') { keys.push(key('space', ch, { ctrl: true })); i++; continue; }

    const code = ch.charCodeAt(0);
    if (code < 0x20) {
      keys.push(key(String.fromCharCode(code + 96), ch, { ctrl: true }));
      i++;
      continue;
    }

    const cp = input.codePointAt(i)!;
    const c = String.fromCodePoint(cp);
    keys.push(printable(c));
    i += c.length;
  }
  return keys;
}
