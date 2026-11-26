import { PassThrough, Writable } from 'node:stream';

export type FakeInput = PassThrough & { isTTY?: boolean; isRaw?: boolean; setRawMode?: (mode: boolean) => void };
export type FakeOutput = Writable & { columns?: number; rows?: number; isTTY?: boolean };

/** A fake terminal: input you can type into and output that records what was drawn. */
export function term(options: { tty?: boolean; columns?: number; rows?: number } = {}) {
  const input = new PassThrough() as FakeInput;
  const rawCalls: boolean[] = [];
  if (options.tty !== false) {
    input.isTTY = true;
    input.isRaw = false;
    input.setRawMode = (mode) => {
      rawCalls.push(mode);
      input.isRaw = mode;
    };
  }
  let out = '';
  const output = new Writable({
    write(chunk, _enc, cb) {
      out += chunk.toString();
      cb();
    },
  }) as FakeOutput;
  output.columns = options.columns ?? 80;
  if (options.rows) output.rows = options.rows;
  return {
    input,
    output,
    rawCalls,
    /** Options to spread into a prompt. */
    io: { input, output, color: false as const },
    get raw() {
      return out;
    },
    /** What the terminal shows now (escape codes interpreted). */
    get screen() {
      return render(out, output.columns ?? 80).text;
    },
    get cursorVisible() {
      return render(out, output.columns ?? 80).cursorVisible;
    },
    type(...chunks: string[]) {
      for (const chunk of chunks) input.write(chunk);
    },
    clear() {
      out = '';
    },
  };
}

/** Wait for pending promises/stream events. */
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A tiny terminal emulator: enough of VT100 to check what quizzo leaves on screen. */
export function render(data: string, columns = 80): { text: string; cursorVisible: boolean } {
  const lines: string[][] = [[]];
  let row = 0;
  let col = 0;
  let cursorVisible = true;
  const line = () => (lines[row] ??= []);
  for (let i = 0; i < data.length; i++) {
    const ch = data[i]!;
    if (ch === '\x1b') {
      const m = /^\x1b\[(\??)([0-9;]*)([A-Za-z])/.exec(data.slice(i));
      if (!m) continue;
      i += m[0].length - 1;
      const n = Number(m[2] || 1);
      switch (m[3]) {
        case 'A': row = Math.max(0, row - n); break;
        case 'B': row += n; break;
        case 'G': col = n - 1; break;
        case 'J':
          line().length = Math.min(line().length, col);
          lines.length = row + 1;
          break;
        case 'K': line().length = Math.min(line().length, col); break;
        case 'h': if (m[1] && m[2] === '25') cursorVisible = true; break;
        case 'l': if (m[1] && m[2] === '25') cursorVisible = false; break;
      }
      continue;
    }
    if (ch === '\r') { col = 0; continue; }
    if (ch === '\n') { row++; col = 0; line(); continue; }
    if (col >= columns) { row++; col = 0; }
    const l = line();
    while (l.length < col) l.push(' ');
    l[col++] = ch;
  }
  return { text: lines.map((l) => l.join('').trimEnd()).join('\n').replace(/\n+$/, ''), cursorVisible };
}
