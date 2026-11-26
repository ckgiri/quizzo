import { StringDecoder } from 'node:string_decoder';
import { CLEAR_DOWN, HIDE_CURSOR, SHOW_CURSOR, column, detectColor, stringWidth, up } from './ansi';
import { parseKeys, type Key } from './keys';
import { resolveTheme, type ResolvedTheme, type ThemeOptions } from './theme';

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Rejection reason when the user presses Ctrl+C or Esc, or the `signal` aborts.
 * In a `quizzo([...])` flow, `answers` holds what was answered before the cancel.
 */
export class CancelError extends Error {
  override name = 'CancelError';
  /** Answers given before the cancel (only set by the `quizzo([...])` flow). */
  answers?: Record<string, unknown>;
  constructor(message = 'Prompt was cancelled', options?: { cause?: unknown }) {
    super(message);
    if (options && 'cause' in options) (this as { cause?: unknown }).cause = options.cause;
  }
}

/** Rejection reason when a non-interactive (piped) answer is invalid or missing. */
export class PromptError extends Error {
  override name = 'PromptError';
  /** The line that was read (`''` at end of input). */
  input: string | undefined;
  constructor(message: string, input: string | undefined) {
    super(message);
    this.input = input;
  }
}

/** `true` if `error` is a `CancelError` (also across duplicate copies of quizzo). */
export function isCancel(error: unknown): error is CancelError {
  return error instanceof CancelError || (error instanceof Error && error.name === 'CancelError');
}

function abortError(signal: AbortSignal): CancelError {
  return new CancelError('Prompt was aborted', { cause: signal.reason });
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export type InputStream = NodeJS.ReadableStream & {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?(mode: boolean): unknown;
  readableFlowing?: boolean | null;
};

export type OutputStream = NodeJS.WritableStream & {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
};

/** Options every prompt accepts. Set them once for all prompts with `configure()`. */
export interface SharedOptions {
  /** Where keys are read from. Default `process.stdin`. Interactive only when `input.isTTY` is true. */
  input?: InputStream;
  /** Where the prompt is drawn. Default `process.stdout`. */
  output?: OutputStream;
  /** Cancel the prompt (rejects with `CancelError`) when this signal aborts. */
  signal?: AbortSignal;
  /** Symbols and colors. */
  theme?: ThemeOptions;
  /** Force colors on or off. Default: auto (`FORCE_COLOR`, `NO_COLOR`, TTY detection). */
  color?: boolean;
}

export interface BaseOptions extends SharedOptions {
  /** The question. */
  message: string;
}

let defaults: Omit<SharedOptions, 'signal'> = {};

/** Set default `input`, `output`, `theme` and `color` for every prompt. Pass `{}`-like values to override; returns the new defaults. */
export function configure(options: Omit<SharedOptions, 'signal'>): Omit<SharedOptions, 'signal'> {
  const { theme, ...rest } = options;
  defaults = { ...defaults, ...rest };
  if (theme) {
    defaults.theme = {
      symbols: { ...defaults.theme?.symbols, ...theme.symbols },
      styles: { ...defaults.theme?.styles, ...theme.styles },
    };
  }
  return defaults;
}

/** Reset `configure()` (mainly for tests). */
export function resetConfig(): void {
  defaults = {};
}

export type ValidateResult = boolean | string | undefined | null | void;

/** Run a validator: returns an error message, or `undefined` if the value is valid. */
export async function check<V>(
  validate: ((value: V) => ValidateResult | Promise<ValidateResult>) | undefined,
  value: V,
): Promise<string | undefined> {
  if (!validate) return undefined;
  const result = await validate(value);
  if (result === true || result === undefined || result === null) return undefined;
  if (result === false) return 'Invalid value';
  return String(result);
}

// ---------------------------------------------------------------------------
// Per-stream state: keys typed ahead and the non-TTY line reader
// ---------------------------------------------------------------------------

interface StreamState {
  pending: Key[];
  lines?: LineReader;
}

const streams = new WeakMap<object, StreamState>();

function stateOf(input: InputStream): StreamState {
  let state = streams.get(input);
  if (!state) streams.set(input, (state = { pending: [] }));
  return state;
}

class LineReader {
  private buffer = '';
  private lines: string[] = [];
  private ended = false;
  private waiters: ((line: string | undefined) => void)[] = [];
  private decoder = new StringDecoder('utf8');

  constructor(private input: InputStream) {
    input.on('data', (chunk: Buffer | string) => {
      this.buffer += typeof chunk === 'string' ? chunk : this.decoder.write(chunk);
      let nl: number;
      while ((nl = this.buffer.indexOf('\n')) !== -1) {
        this.lines.push(this.buffer.slice(0, nl).replace(/\r$/, ''));
        this.buffer = this.buffer.slice(nl + 1);
      }
      this.flush();
    });
    const end = () => {
      if (this.ended) return;
      this.ended = true;
      this.buffer += this.decoder.end();
      if (this.buffer) this.lines.push(this.buffer.replace(/\r$/, ''));
      this.buffer = '';
      this.flush();
    };
    input.on('end', end);
    input.on('close', end);
    input.on('error', end);
  }

  private flush(): void {
    while (this.waiters.length && (this.lines.length || this.ended)) this.waiters.shift()!(this.lines.shift());
    if (!this.waiters.length) this.input.pause();
  }

  read(signal: AbortSignal | undefined): Promise<string | undefined> {
    if (this.lines.length || this.ended) return Promise.resolve(this.lines.shift());
    return new Promise((resolve, reject) => {
      const waiter = (line: string | undefined) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(line);
      };
      const onAbort = () => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        if (!this.waiters.length) this.input.pause();
        reject(abortError(signal!));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
      this.input.resume();
    });
  }
}

function readLine(input: InputStream, signal: AbortSignal | undefined): Promise<string | undefined> {
  const state = stateOf(input);
  state.lines ??= new LineReader(input);
  return state.lines.read(signal);
}

// ---------------------------------------------------------------------------
// Line editor shared by text-like prompts
// ---------------------------------------------------------------------------

export class Editor {
  chars: string[];
  caret: number;

  constructor(initial = '') {
    this.chars = Array.from(initial);
    this.caret = this.chars.length;
  }

  get value(): string {
    return this.chars.join('');
  }

  set value(text: string) {
    this.chars = Array.from(text);
    this.caret = this.chars.length;
  }

  /** Width of the text before the caret, as rendered by `show`. */
  caretWidth(show: (text: string) => string = (t) => t): number {
    return stringWidth(show(this.chars.slice(0, this.caret).join('')));
  }

  /** Apply an editing key. Returns true if the key was handled. */
  handle(key: Key, accept: (char: string) => boolean = () => true): boolean {
    const { chars } = this;
    if (key.char !== undefined && !key.ctrl && !key.meta) {
      if (!accept(key.char)) return true;
      chars.splice(this.caret++, 0, key.char);
      return true;
    }
    const name = key.ctrl ? `ctrl+${key.name}` : key.meta ? `meta+${key.name}` : key.name;
    switch (name) {
      case 'left': case 'ctrl+b': this.caret = Math.max(0, this.caret - 1); return true;
      case 'right': case 'ctrl+f': this.caret = Math.min(chars.length, this.caret + 1); return true;
      case 'home': case 'ctrl+a': this.caret = 0; return true;
      case 'end': case 'ctrl+e': this.caret = chars.length; return true;
      case 'backspace': case 'ctrl+h':
        if (this.caret > 0) chars.splice(--this.caret, 1);
        return true;
      case 'delete': case 'ctrl+d':
        chars.splice(this.caret, 1);
        return true;
      case 'ctrl+u': chars.splice(0, this.caret); this.caret = 0; return true;
      case 'ctrl+k': chars.splice(this.caret); return true;
      case 'ctrl+w': case 'meta+backspace': case 'ctrl+backspace': {
        let i = this.caret;
        while (i > 0 && chars[i - 1] === ' ') i--;
        while (i > 0 && chars[i - 1] !== ' ') i--;
        chars.splice(i, this.caret - i);
        this.caret = i;
        return true;
      }
      case 'ctrl+left': case 'meta+left': case 'meta+b': {
        let i = this.caret;
        while (i > 0 && chars[i - 1] === ' ') i--;
        while (i > 0 && chars[i - 1] !== ' ') i--;
        this.caret = i;
        return true;
      }
      case 'ctrl+right': case 'meta+right': case 'meta+f': {
        let i = this.caret;
        while (i < chars.length && chars[i] === ' ') i++;
        while (i < chars.length && chars[i] !== ' ') i++;
        this.caret = i;
        return true;
      }
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Prompt base class
// ---------------------------------------------------------------------------

export interface Frame {
  lines: string[];
  /** Where to put the visible cursor: line index and column (visible width). Omit to hide it. */
  cursor?: { line: number; col: number };
}

type Status = 'active' | 'submit' | 'cancel';

export abstract class Prompt<T> {
  protected readonly input: InputStream;
  protected readonly output: OutputStream;
  protected readonly signal: AbortSignal | undefined;
  protected readonly theme: ResolvedTheme;
  protected readonly message: string;
  protected status: Status = 'active';
  /** Validation error shown under the prompt; cleared on the next key. */
  protected error = '';
  /** True while an async validator or loader runs. */
  protected busy = false;
  private answer: T | undefined;
  private finish: ((status: 'submit' | 'cancel' | 'error', payload: unknown) => void) | undefined;
  private repaint: (() => void) | undefined;

  constructor(options: BaseOptions) {
    const o = { ...defaults, ...options };
    if (typeof o.message !== 'string') throw new TypeError('quizzo: `message` must be a string');
    this.message = o.message;
    this.input = o.input ?? process.stdin;
    this.output = o.output ?? process.stdout;
    this.signal = o.signal;
    this.theme = resolveTheme([defaults.theme, options.theme], o.color ?? detectColor(this.output));
  }

  /** The frame while the prompt is active. */
  protected abstract renderActive(): Frame;
  /** How the submitted value is shown after the question. */
  protected abstract renderAnswer(value: T): string;
  /** Handle a key (Ctrl+C is handled already). May return a promise (e.g. async validation). */
  protected abstract onKey(key: Key): void | Promise<void>;
  /** Non-interactive mode: turn one line of input (`''` at end of input) into the answer, or throw `PromptError`. */
  protected abstract fromLine(line: string, eof: boolean): Promise<T>;
  /** Non-interactive mode: lines printed under the question before reading (e.g. numbered choices). */
  protected lineHints(): string[] {
    return [];
  }
  /** Short hint after the question in non-interactive mode, e.g. `(y/N)`. */
  protected lineHint(): string {
    return '';
  }

  protected onEscape(): void {
    this.cancel();
  }

  /** Called once before the first interactive render. */
  protected start(): void {}

  /** Called once when the prompt ends (any outcome). */
  protected dispose(): void {}

  protected submit(value: T): void {
    this.answer = value;
    this.finish?.('submit', value);
  }

  protected cancel(): void {
    this.finish?.('cancel', new CancelError());
  }

  /** Ask for a re-render from async code (loaders). */
  protected render(): void {
    this.repaint?.();
  }

  /** `? message ›` (or `✔ message ·` when done). */
  protected header(separator = true): string {
    const { symbols, style } = this.theme;
    const symbol =
      this.status === 'submit' ? style.done(symbols.done)
        : this.status === 'cancel' ? style.cancel(symbols.cancel)
          : style.prompt(symbols.prompt);
    const sep = this.status === 'active' ? symbols.separator : symbols.answerSeparator;
    return `${symbol} ${style.message(this.message)}${separator ? ` ${style.hint(sep)}` : ''}`;
  }

  protected errorLine(): string[] {
    if (!this.error) return [];
    const { symbols, style } = this.theme;
    return [`  ${style.error(`${symbols.error} ${this.error}`)}`];
  }

  private renderFrame(): Frame {
    if (this.status === 'active') {
      const frame = this.renderActive();
      if (this.busy && frame.lines.length) frame.lines[0] += ` ${this.theme.style.hint(this.theme.symbols.busy)}`;
      return frame;
    }
    if (this.status === 'cancel') return { lines: [this.header(false)] };
    return { lines: [`${this.header()} ${this.theme.style.answer(this.renderAnswer(this.answer as T))}`] };
  }

  run(): Promise<T> {
    if (this.signal?.aborted) return Promise.reject(abortError(this.signal));
    if (this.input.isTTY !== true) return this.runLines();
    return new Promise<T>((resolve, reject) => this.runInteractive(resolve, reject));
  }

  private async runLines(): Promise<T> {
    const { style } = this.theme;
    const hint = this.lineHint();
    this.output.write(
      [`${style.prompt(this.theme.symbols.prompt)} ${style.message(this.message)}${hint ? ` ${style.hint(hint)}` : ''}`, ...this.lineHints()].join('\n') + '\n',
    );
    const line = await readLine(this.input, this.signal);
    const value = await this.fromLine(line ?? '', line === undefined);
    this.answer = value;
    this.status = 'submit';
    this.output.write(this.renderFrame().lines.join('\n') + '\n');
    return value;
  }

  private runInteractive(resolve: (value: T) => void, reject: (error: unknown) => void): void {
    const { input, output, signal } = this;
    const state = stateOf(input);
    const wasRaw = input.isRaw === true;
    const wasFlowing = input.readableFlowing === true;
    const decoder = new StringDecoder('utf8');
    const queue: Key[] = state.pending.splice(0);
    let cursorRow = 0;
    let working = false;
    let done = false;
    let busyTimer: ReturnType<typeof setTimeout> | undefined;

    const paint = () => {
      const frame = this.renderFrame();
      const cols = Math.max(1, output.columns || 80);
      const rows = frame.lines.map((line) => Math.max(1, Math.ceil(stringWidth(line) / cols)));
      const total = rows.reduce((a, b) => a + b, 0);
      let out = `${up(cursorRow)}\r${CLEAR_DOWN}${frame.lines.join('\n')}`;
      if (frame.cursor && this.status === 'active') {
        const { line, col } = frame.cursor;
        let row = 0;
        for (let i = 0; i < line; i++) row += rows[i] ?? 1;
        row = Math.min(total - 1, row + Math.floor(col / cols));
        out += `${up(total - 1 - row)}${column(col % cols)}${SHOW_CURSOR}`;
        cursorRow = row;
      } else {
        out += HIDE_CURSOR;
        cursorRow = total - 1;
      }
      output.write(out);
    };

    // An escape sequence split across reads (slow links): hold the start briefly and wait for the rest.
    let carry = '';
    let carryTimer: ReturnType<typeof setTimeout> | undefined;
    const feed = (text: string) => {
      clearTimeout(carryTimer);
      text = carry + text;
      carry = '';
      const partial = /\x1b(?:\[[0-9;]*|O)$/.exec(text);
      if (partial) {
        carry = partial[0];
        text = text.slice(0, partial.index);
        carryTimer = setTimeout(() => {
          const rest = carry;
          carry = '';
          queue.push(...parseKeys(rest));
          pump();
        }, 30);
      }
      return parseKeys(text);
    };
    const onData = (chunk: Buffer | string) => {
      const keys = feed(typeof chunk === 'string' ? chunk : decoder.write(chunk));
      queue.push(...keys);
      // Ctrl+C during a slow validator/loader cancels right away; if the work finishes first, the key is handled in order.
      if (working && keys.some((k) => k.ctrl && k.name === 'c')) {
        setImmediate(() => {
          if (working && !done) this.cancel();
        });
      }
      pump();
    };
    const onResize = () => paint();
    const onAbort = () => this.finish!('cancel', abortError(signal!));
    const onExit = () => output.write(SHOW_CURSOR);

    const cleanup = () => {
      input.removeListener('data', onData);
      output.removeListener?.('resize', onResize);
      signal?.removeEventListener('abort', onAbort);
      process.removeListener('exit', onExit);
      clearTimeout(busyTimer);
      clearTimeout(carryTimer);
      try {
        input.setRawMode?.(wasRaw);
      } catch {
        // The stream may already be closed.
      }
      if (!wasFlowing) input.pause();
      output.write(SHOW_CURSOR);
    };

    this.finish = (status, payload) => {
      if (done) return;
      done = true;
      this.busy = false;
      this.status = status === 'submit' ? 'submit' : 'cancel';
      try {
        paint();
        output.write('\n');
      } catch (error) {
        if (status === 'submit') {
          status = 'error';
          payload = error;
        }
      } finally {
        cleanup();
        try {
          this.dispose();
        } catch {
          // ignore
        }
        if (status === 'submit') {
          state.pending.push(...queue.splice(0));
          resolve(payload as T);
        } else {
          reject(payload);
        }
      }
    };
    this.repaint = () => {
      if (!done) paint();
    };

    const fail = (error: unknown) => this.finish!('error', error);

    const pump = () => {
      let processed = false;
      while (!working && !done && queue.length) {
        processed = true;
        const key = queue.shift()!;
        let result: void | Promise<void>;
        try {
          if (key.ctrl && key.name === 'c') {
            this.cancel();
            return;
          }
          this.error = '';
          result = key.name === 'escape' && !key.meta ? this.onEscape() : this.onKey(key);
        } catch (error) {
          fail(error);
          return;
        }
        if (result && typeof (result as Promise<void>).then === 'function') {
          working = true;
          busyTimer = setTimeout(() => {
            if (done) return;
            this.busy = true;
            paint();
          }, 60);
          (result as Promise<void>).then(
            () => {
              clearTimeout(busyTimer);
              working = false;
              this.busy = false;
              if (done) return;
              paint();
              pump();
            },
            fail,
          );
          return;
        }
      }
      if (processed && !done && !working) paint();
    };

    try {
      input.setRawMode?.(true);
      input.on('data', onData);
      output.on?.('resize', onResize);
      signal?.addEventListener('abort', onAbort, { once: true });
      process.once('exit', onExit);
      input.resume();
      this.start();
      paint();
      pump();
    } catch (error) {
      fail(error);
    }
  }
}
