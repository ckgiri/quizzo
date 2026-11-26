import { stringWidth } from './ansi';
import { Editor, Prompt, PromptError, check, type BaseOptions, type Frame, type ValidateResult } from './core';
import type { Key } from './keys';

type MaybePromise<T> = T | Promise<T>;
type Validator<V> = (value: V) => MaybePromise<ValidateResult>;

// ---------------------------------------------------------------------------
// text / password / list
// ---------------------------------------------------------------------------

export interface TextOptions<T = string> extends BaseOptions {
  /** Text already typed in the input when the prompt opens (editable). */
  initial?: string;
  /** Returned when the input is left empty; shown dimmed until the user types. Tab fills it in. */
  default?: string;
  /** Dimmed hint shown while the input is empty. */
  placeholder?: string;
  /** Reject an empty (after `default`) answer. */
  required?: boolean;
  /** Return `true`/`undefined` if valid, or an error message (`false` = "Invalid value"). May be async. */
  validate?: Validator<string>;
  /** Map the accepted string to the returned value (runs after `validate`). May be async. */
  transform?: (value: string) => MaybePromise<T>;
}

export interface PasswordOptions extends BaseOptions {
  /** Character shown for each typed character. `''` shows nothing. Default `'•'` (`'*'` without Unicode). */
  mask?: string;
  /** Reject an empty answer. */
  required?: boolean;
  validate?: Validator<string>;
}

export interface ListOptions extends BaseOptions {
  initial?: string;
  default?: string;
  placeholder?: string;
  /** Item separator. Default `','`. Items are trimmed and empty items dropped. */
  separator?: string | RegExp;
  /** Minimum number of items. */
  min?: number;
  /** Maximum number of items. */
  max?: number;
  validate?: Validator<string[]>;
}

interface TextInternals<T> extends TextOptions<T> {
  /** `true` = the theme's mask symbol. */
  mask?: string | true;
  display?: (raw: string) => string;
}

class TextPrompt<T> extends Prompt<T> {
  private editor: Editor;
  private raw = '';
  private mask: string | undefined;

  constructor(private opts: TextInternals<T>) {
    super(opts);
    this.editor = new Editor(opts.initial ?? '');
    this.mask = opts.mask === true ? this.theme.symbols.mask : opts.mask;
  }

  private show = (text: string): string =>
    this.mask === undefined ? text : this.mask.repeat(Array.from(text).length);

  protected renderActive(): Frame {
    const { style } = this.theme;
    const head = this.header();
    const value = this.editor.value;
    const empty = this.opts.placeholder ?? this.opts.default;
    const content = value ? this.show(value) : empty ? style.placeholder(empty) : '';
    return {
      lines: [`${head} ${content}`, ...this.errorLine()],
      cursor: { line: 0, col: stringWidth(head) + 1 + (value ? this.editor.caretWidth(this.show) : 0) },
    };
  }

  protected renderAnswer(): string {
    return this.opts.display ? this.opts.display(this.raw) : this.show(this.raw);
  }

  private async resolve(raw: string): Promise<{ error: string } | { value: T }> {
    if (this.opts.required && raw.trim() === '') return { error: 'Please enter a value' };
    const error = await check(this.opts.validate, raw);
    if (error !== undefined) return { error };
    this.raw = raw;
    const value = this.opts.transform ? await this.opts.transform(raw) : (raw as unknown as T);
    return { value };
  }

  private async enter(): Promise<void> {
    const value = this.editor.value;
    const result = await this.resolve(value === '' && this.opts.default !== undefined ? this.opts.default : value);
    if ('error' in result) this.error = result.error;
    else this.submit(result.value);
  }

  protected onKey(key: Key): void | Promise<void> {
    if (key.name === 'return') return this.enter();
    if (key.name === 'tab' && !key.shift && this.editor.value === '' && this.opts.default !== undefined) {
      this.editor.value = this.opts.default;
      return;
    }
    this.editor.handle(key);
  }

  protected async fromLine(line: string): Promise<T> {
    const raw = line === '' ? (this.opts.default ?? this.opts.initial ?? '') : line;
    const result = await this.resolve(raw);
    if ('error' in result) throw new PromptError(`${this.message} ${result.error}`, line);
    return result.value;
  }

  protected lineHint(): string {
    const d = this.opts.default ?? this.opts.initial;
    return d && this.mask === undefined ? `(${d})` : '';
  }
}

/** Ask for a line of text. Resolves with the string (or what `transform` returns). */
export function text<T = string>(options: TextOptions<T>): Promise<T> {
  return new TextPrompt<T>(options).run();
}

/** Ask for a secret. Typed characters are masked. */
export function password(options: PasswordOptions): Promise<string> {
  return new TextPrompt<string>({ ...options, mask: options.mask ?? true }).run();
}

/** Ask for a comma-separated list. Resolves with the trimmed, non-empty items. */
export function list(options: ListOptions): Promise<string[]> {
  const { separator = ',', min, max, validate, ...rest } = options;
  const split = (raw: string) => raw.split(separator).map((s) => s.trim()).filter(Boolean);
  return new TextPrompt<string[]>({
    ...rest,
    validate: async (raw) => {
      const items = split(raw);
      if (min !== undefined && items.length < min) return `Enter at least ${min} item${min === 1 ? '' : 's'}`;
      if (max !== undefined && items.length > max) return `Enter at most ${max} item${max === 1 ? '' : 's'}`;
      return check(validate, items);
    },
    transform: split,
    display: (raw) => split(raw).join(', '),
  }).run();
}

// ---------------------------------------------------------------------------
// number
// ---------------------------------------------------------------------------

export interface NumberOptions extends BaseOptions {
  /** Number already in the input when the prompt opens (editable). */
  initial?: number;
  /** Returned when the input is left empty; shown dimmed. */
  default?: number;
  placeholder?: string;
  min?: number;
  max?: number;
  /** Amount added/subtracted by the up/down arrow keys. Default `1`. */
  step?: number;
  /** Allow decimals. Default `false` (whole numbers only). */
  float?: boolean;
  validate?: Validator<number>;
}

const NUMBER_RE = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function decimals(n: number): number {
  const s = String(n);
  const e = s.indexOf('e-');
  if (e !== -1) return Number(s.slice(e + 2));
  const dot = s.indexOf('.');
  return dot === -1 ? 0 : s.length - dot - 1;
}

class NumberPrompt extends Prompt<number> {
  private editor: Editor;

  constructor(private opts: NumberOptions) {
    super(opts);
    const { min, max, step = 1 } = opts;
    if (min !== undefined && max !== undefined && min > max) throw new RangeError('quizzo: `min` is greater than `max`');
    if (!(step > 0)) throw new RangeError('quizzo: `step` must be greater than 0');
    this.editor = new Editor(opts.initial === undefined ? '' : String(opts.initial));
  }

  protected renderActive(): Frame {
    const { style } = this.theme;
    const head = this.header();
    const value = this.editor.value;
    const empty = this.opts.placeholder ?? (this.opts.default === undefined ? undefined : String(this.opts.default));
    return {
      lines: [`${head} ${value || (empty ? style.placeholder(empty) : '')}`, ...this.errorLine()],
      cursor: { line: 0, col: stringWidth(head) + 1 + (value ? this.editor.caretWidth() : 0) },
    };
  }

  protected renderAnswer(value: number): string {
    return String(value);
  }

  private parse(raw: string): number | string {
    const { min, max, float } = this.opts;
    const s = raw.trim();
    if (s === '') {
      if (this.opts.default !== undefined) return this.opts.default;
      return 'Please enter a number';
    }
    if (!NUMBER_RE.test(s)) return 'Please enter a valid number';
    const n = Number(s);
    if (!Number.isFinite(n)) return 'Please enter a valid number';
    if (!float && !Number.isInteger(n)) return 'Please enter a whole number';
    if (min !== undefined && n < min) return `Must be at least ${min}`;
    if (max !== undefined && n > max) return `Must be at most ${max}`;
    return n;
  }

  private async resolve(raw: string): Promise<{ error: string } | { value: number }> {
    const n = this.parse(raw);
    if (typeof n === 'string') return { error: n };
    const error = await check(this.opts.validate, n);
    return error === undefined ? { value: n } : { error };
  }

  private bump(direction: 1 | -1, times = 1): void {
    const { min, max, step = 1 } = this.opts;
    const s = this.editor.value.trim();
    let n: number;
    if (NUMBER_RE.test(s)) n = Number(s) + direction * step * times;
    else n = this.opts.default ?? this.opts.initial ?? (direction > 0 ? (min ?? 0) : (max ?? 0));
    if (min !== undefined && n < min) n = min;
    if (max !== undefined && n > max) n = max;
    const d = Math.max(decimals(step), NUMBER_RE.test(s) ? decimals(Number(s)) : 0);
    this.editor.value = String(Number(n.toFixed(Math.min(d, 20))));
  }

  private async enter(): Promise<void> {
    const result = await this.resolve(this.editor.value);
    if ('error' in result) this.error = result.error;
    else this.submit(result.value);
  }

  protected onKey(key: Key): void | Promise<void> {
    switch (key.name) {
      case 'return': return this.enter();
      case 'up': return this.bump(1);
      case 'down': return this.bump(-1);
      case 'pageup': return this.bump(1, 10);
      case 'pagedown': return this.bump(-1, 10);
      case 'tab':
        if (this.editor.value === '' && this.opts.default !== undefined) this.editor.value = String(this.opts.default);
        return;
    }
    this.editor.handle(key, (ch) => /[0-9+-]/.test(ch) || (this.opts.float === true && /[.eE]/.test(ch)));
  }

  protected async fromLine(line: string): Promise<number> {
    const raw = line === '' && this.opts.initial !== undefined ? String(this.opts.initial) : line;
    const result = await this.resolve(raw);
    if ('error' in result) throw new PromptError(`${this.message} ${result.error}`, line);
    return result.value;
  }

  protected lineHint(): string {
    const { min, max } = this.opts;
    const d = this.opts.default ?? this.opts.initial;
    const range = min !== undefined || max !== undefined ? `${min ?? ''}..${max ?? ''}` : '';
    return [range, d === undefined ? '' : `(${d})`].filter(Boolean).join(' ');
  }
}

/** Ask for a number. Up/down arrows step it. */
export function number(options: NumberOptions): Promise<number> {
  return new NumberPrompt(options).run();
}

// ---------------------------------------------------------------------------
// confirm
// ---------------------------------------------------------------------------

export interface ConfirmOptions extends BaseOptions {
  /** Starting answer. Default `false`. */
  initial?: boolean;
  /** Label for `true`. Default `'Yes'`. */
  active?: string;
  /** Label for `false`. Default `'No'`. */
  inactive?: string;
}

class ConfirmPrompt extends Prompt<boolean> {
  private value: boolean;

  constructor(private opts: ConfirmOptions) {
    super(opts);
    this.value = opts.initial ?? false;
  }

  private label(value: boolean): string {
    return value ? (this.opts.active ?? 'Yes') : (this.opts.inactive ?? 'No');
  }

  protected renderActive(): Frame {
    const { style, symbols } = this.theme;
    const option = (v: boolean) =>
      v === this.value ? style.highlight(`${symbols.radioOn} ${this.label(v)}`) : style.hint(`${symbols.radioOff} ${this.label(v)}`);
    return { lines: [`${this.header()} ${option(true)} ${style.hint('/')} ${option(false)}`] };
  }

  protected renderAnswer(value: boolean): string {
    return this.label(value);
  }

  protected onKey(key: Key): void {
    if (key.ctrl || key.meta) return;
    switch (key.name) {
      case 'y': return this.submit(true);
      case 'n': return this.submit(false);
      case 'return': return this.submit(this.value);
      case 'left': case 'h': this.value = true; return;
      case 'right': case 'l': this.value = false; return;
      case 'tab': case 'space': case 'up': case 'down': this.value = !this.value; return;
    }
  }

  protected async fromLine(line: string): Promise<boolean> {
    const s = line.trim().toLowerCase();
    if (s === '') return this.value;
    if (['y', 'yes', 'true', '1', this.label(true).toLowerCase()].includes(s)) return true;
    if (['n', 'no', 'false', '0', this.label(false).toLowerCase()].includes(s)) return false;
    throw new PromptError(`${this.message} Please answer y or n (got '${line}')`, line);
  }

  protected lineHint(): string {
    return this.value ? '(Y/n)' : '(y/N)';
  }
}

/** Ask a yes/no question. `y`/`n` answer immediately; arrows toggle; Enter submits. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new ConfirmPrompt(options).run();
}

// ---------------------------------------------------------------------------
// Choices: select / multiselect / autocomplete
// ---------------------------------------------------------------------------

export interface ChoiceObject<V> {
  value: V;
  /** Shown instead of `String(value)`. */
  label?: string;
  /** Dimmed text shown next to the highlighted choice. */
  hint?: string;
  /** Shown but not selectable. A string is shown as the reason. */
  disabled?: boolean | string;
}

/** A choice: a plain string/number, or `{ value, label?, hint?, disabled? }`. Wrap non-primitive values in `{ value }`. */
export type Choice<V> = V | ChoiceObject<V>;

/** A normalized choice, as passed to `match`. */
export interface ChoiceInfo<V> {
  value: V;
  label: string;
  hint: string | undefined;
  disabled: boolean;
  /** Reason shown for a disabled choice (`''` if none was given). */
  reason: string;
  /** Position in the `choices` array. */
  index: number;
}

function normalize<V>(choices: readonly Choice<V>[]): ChoiceInfo<V>[] {
  if (!Array.isArray(choices)) throw new TypeError('quizzo: `choices` must be an array');
  return choices.map((c, index) => {
    if (typeof c === 'object' && c !== null && 'value' in c) {
      const o = c as ChoiceObject<V>;
      return {
        value: o.value,
        label: o.label ?? String(o.value),
        hint: o.hint,
        disabled: Boolean(o.disabled),
        reason: typeof o.disabled === 'string' ? o.disabled : '',
        index,
      };
    }
    return { value: c as V, label: String(c), hint: undefined, disabled: false, reason: '', index };
  });
}

/** Default filter: case-insensitive substring of the label (or value). */
export function defaultMatch(query: string, choice: ChoiceInfo<unknown>): boolean {
  const q = query.toLowerCase();
  return choice.label.toLowerCase().includes(q) || String(choice.value).toLowerCase().includes(q);
}

interface ListBaseOptions<V> extends BaseOptions {
  /** Visible rows before the list scrolls. Default `7` (capped to the terminal height). */
  pageSize?: number;
  /** Wrap around at the ends. Default `true`. */
  loop?: boolean;
  /** Custom filter for type-to-filter. */
  match?: (query: string, choice: ChoiceInfo<V>) => boolean;
  /** Placeholder for the filter input. */
  placeholder?: string;
}

abstract class ListPrompt<V, T> extends Prompt<T> {
  protected all: ChoiceInfo<V>[];
  protected items: ChoiceInfo<V>[];
  protected cursor = 0;
  protected offset = 0;
  protected query: Editor | undefined;
  protected loading = false;

  constructor(protected base: ListBaseOptions<V>, choices: readonly Choice<V>[], filter: boolean) {
    super(base);
    this.all = normalize(choices);
    this.items = this.all;
    if (filter) this.query = new Editor('');
  }

  protected get pageSize(): number {
    const size = Math.max(1, Math.floor(this.base.pageSize ?? 7));
    const rows = this.output.rows;
    return rows ? Math.max(1, Math.min(size, rows - 3)) : size;
  }

  protected firstEnabled(from = 0, dir: 1 | -1 = 1): number {
    for (let i = from; i >= 0 && i < this.items.length; i += dir) if (!this.items[i]!.disabled) return i;
    return -1;
  }

  protected setCursor(i: number): void {
    if (i < 0) return;
    this.cursor = i;
    const size = this.pageSize;
    if (this.cursor < this.offset) this.offset = this.cursor;
    if (this.cursor >= this.offset + size) this.offset = this.cursor - size + 1;
    this.offset = Math.max(0, Math.min(this.offset, this.items.length - size));
  }

  protected move(delta: number): void {
    const n = this.items.length;
    if (!n || this.firstEnabled() === -1) return;
    const loop = this.base.loop !== false;
    const dir = delta > 0 ? 1 : -1;
    let i = this.cursor;
    for (let steps = 0; steps < Math.abs(delta); steps++) {
      let j = i;
      do {
        j += dir;
        if (j < 0 || j >= n) {
          if (!loop || Math.abs(delta) > 1) { j = -1; break; }
          j = (j + n) % n;
        }
      } while (this.items[j]!.disabled && j !== i);
      if (j === -1) break;
      i = j;
    }
    this.setCursor(i);
  }

  protected applyFilter(): void {
    const q = this.query?.value ?? '';
    const match = this.base.match ?? defaultMatch;
    this.items = q ? this.all.filter((c) => match(q, c)) : this.all;
    this.offset = 0;
    this.cursor = 0;
    this.setCursor(Math.max(0, this.firstEnabled()));
  }

  protected current(): ChoiceInfo<V> | undefined {
    const c = this.items[this.cursor];
    return c && !c.disabled ? c : undefined;
  }

  /** Navigation keys shared by all list prompts. Returns true if handled. */
  protected navigate(key: Key): boolean {
    const typing = this.query !== undefined;
    const size = this.pageSize;
    switch (key.ctrl ? `ctrl+${key.name}` : key.name) {
      case 'up': case 'ctrl+p': this.move(-1); return true;
      case 'down': case 'ctrl+n': this.move(1); return true;
      case 'tab': if (key.shift) this.move(-1); else this.move(1); return true;
      case 'pageup': this.move(-size); return true;
      case 'pagedown': this.move(size); return true;
    }
    if (!typing && !key.ctrl && !key.meta) {
      switch (key.name) {
        case 'k': this.move(-1); return true;
        case 'j': this.move(1); return true;
        case 'home': this.setCursor(this.firstEnabled()); return true;
        case 'end': this.setCursor(this.firstEnabled(this.items.length - 1, -1)); return true;
      }
    }
    return false;
  }

  /** Feed a key to the filter input; re-filters when the text changes. */
  protected typeFilter(key: Key, accept?: (ch: string) => boolean): boolean {
    if (!this.query) return false;
    const before = this.query.value;
    const handled = this.query.handle(key, accept);
    if (handled && this.query.value !== before) this.onQuery();
    return handled;
  }

  protected onQuery(): void {
    this.applyFilter();
  }

  protected onEscape(): void {
    if (this.query && this.query.value) {
      this.query.value = '';
      this.onQuery();
      return;
    }
    this.cancel();
  }

  protected abstract marker(choice: ChoiceInfo<V>, active: boolean): string;
  protected headerExtra(): string {
    return '';
  }

  protected renderActive(): Frame {
    const { style, symbols } = this.theme;
    const head = this.header();
    let line0 = head;
    let col = stringWidth(head);
    if (this.query) {
      const q = this.query.value;
      const ph = this.base.placeholder ?? 'Type to filter';
      line0 += ` ${q || style.placeholder(ph)}`;
      col += 1 + (q ? this.query.caretWidth() : 0);
    }
    const extra = this.headerExtra();
    if (extra) line0 += ` ${style.hint(extra)}`;
    const lines = [line0];
    const size = this.pageSize;
    const end = Math.min(this.items.length, this.offset + size);
    const pad = ' '.repeat(stringWidth(symbols.pointer));
    if (this.offset > 0) lines.push(`${pad} ${style.hint(`${symbols.more} ${this.offset} more`)}`);
    for (let i = this.offset; i < end; i++) {
      const c = this.items[i]!;
      const active = i === this.cursor && !c.disabled;
      const pointer = active ? style.highlight(symbols.pointer) : pad;
      const label = c.disabled
        ? style.disabled(`${c.label} (${c.reason || 'disabled'})`)
        : active ? style.highlight(c.label) : c.label;
      const hint = active && c.hint ? ` ${style.hint(c.hint)}` : '';
      lines.push(`${pointer} ${this.marker(c, active)}${label}${hint}`);
    }
    if (end < this.items.length) lines.push(`${pad} ${style.hint(`${symbols.moreBelow} ${this.items.length - end} more`)}`);
    if (!this.items.length) lines.push(`${pad} ${style.hint(this.loading ? 'Searching…' : 'No matches')}`);
    lines.push(...this.errorLine());
    return { lines, cursor: this.query ? { line: 0, col } : undefined };
  }

  /** Find a choice from a typed line: 1-based number, label or value (case-insensitive). */
  protected lookup(token: string, choices: ChoiceInfo<V>[], numbers: boolean): ChoiceInfo<V> | undefined {
    const t = token.trim().toLowerCase();
    if (numbers && /^\d+$/.test(t)) {
      const c = choices[Number(t) - 1];
      if (c) return c;
    }
    return choices.find((c) => c.label.toLowerCase() === t) ?? choices.find((c) => String(c.value).toLowerCase() === t);
  }

  protected lineHints(): string[] {
    const { style } = this.theme;
    return this.all.map((c, i) => {
      const label = c.disabled ? style.disabled(`${c.label} (${c.reason || 'disabled'})`) : c.label;
      return `  ${i + 1}) ${label}${c.hint ? ` ${style.hint(c.hint)}` : ''}`;
    });
  }
}

export interface SelectOptions<V> extends ListBaseOptions<V> {
  choices: readonly Choice<V>[];
  /** Value of the choice highlighted at the start. Default: the first enabled choice. */
  initial?: V;
  /** Type to filter the choices. Default `false` (then `j`/`k` move, too). */
  filter?: boolean;
}

export interface AutocompleteOptions<V> extends ListBaseOptions<V> {
  /** Static choices, filtered as the user types. Use this or `source`. */
  choices?: readonly Choice<V>[];
  /** Load choices for the typed text (e.g. from an API). The signal aborts when the text changes or the prompt ends. */
  source?: (query: string, signal: AbortSignal) => MaybePromise<readonly Choice<V>[]>;
  /** Value of the choice highlighted at the start. */
  initial?: V;
}

class SelectPrompt<V> extends ListPrompt<V, V> {
  private controller: AbortController | undefined;
  private seq = 0;
  private loadPromise: Promise<void> | undefined;

  constructor(private opts: SelectOptions<V> & AutocompleteOptions<V>, private auto: boolean) {
    super(opts, opts.choices ?? [], auto || opts.filter === true);
    if (!opts.source) {
      if (!opts.choices) throw new TypeError('quizzo: `choices` is required');
      if (!auto && this.firstEnabled() === -1) throw new TypeError('quizzo: `choices` has no enabled choice');
    }
    const start = opts.initial === undefined ? -1 : this.items.findIndex((c) => c.value === opts.initial && !c.disabled);
    this.setCursor(start >= 0 ? start : Math.max(0, this.firstEnabled()));
  }

  protected start(): void {
    if (this.opts.source) this.load();
  }

  protected dispose(): void {
    this.controller?.abort();
  }

  private load(): void {
    const source = this.opts.source!;
    const seq = ++this.seq;
    this.controller?.abort();
    const controller = (this.controller = new AbortController());
    this.loading = true;
    const query = this.query?.value ?? '';
    this.loadPromise = Promise.resolve()
      .then(() => source(query, controller.signal))
      .then(
        (choices) => {
          if (seq !== this.seq) return;
          this.all = normalize(choices);
          this.loading = false;
          this.items = this.all;
          this.offset = 0;
          const start = this.opts.initial === undefined ? -1 : this.items.findIndex((c) => c.value === this.opts.initial && !c.disabled);
          this.setCursor(start >= 0 ? start : Math.max(0, this.firstEnabled()));
          this.render();
        },
        (error: unknown) => {
          if (seq !== this.seq) return;
          this.loading = false;
          this.all = this.items = [];
          this.error = error instanceof Error ? error.message : String(error);
          this.render();
        },
      );
  }

  protected onQuery(): void {
    if (this.opts.source) this.load();
    else this.applyFilter();
  }

  protected marker(): string {
    return '';
  }

  protected renderAnswer(): string {
    return this.chosen?.label ?? '';
  }

  private chosen: ChoiceInfo<V> | undefined;

  private choose(): void {
    const c = this.current();
    if (!c) {
      this.error = this.items.length ? 'This choice is disabled' : 'No matching choice';
      return;
    }
    this.chosen = c;
    this.submit(c.value);
  }

  protected onKey(key: Key): void | Promise<void> {
    if (key.name === 'return') return this.loading ? this.loadPromise!.then(() => this.choose()) : this.choose();
    if (this.navigate(key)) return;
    this.typeFilter(key);
  }

  protected async fromLine(line: string): Promise<V> {
    let choices = this.all;
    if (this.opts.source) {
      const controller = new AbortController();
      choices = normalize(await this.opts.source(line.trim(), controller.signal));
    }
    let c: ChoiceInfo<V> | undefined;
    if (line.trim() === '') {
      c = (this.opts.initial !== undefined ? choices.find((x) => x.value === this.opts.initial && !x.disabled) : undefined) ?? choices.find((x) => !x.disabled);
    } else {
      c = this.lookup(line, choices, !this.auto);
      if (!c && this.auto) {
        const match = this.opts.match ?? defaultMatch;
        c = choices.find((x) => !x.disabled && (this.opts.source ? true : match(line.trim(), x)));
      }
    }
    if (!c) throw new PromptError(`${this.message} No choice matches '${line}'`, line);
    if (c.disabled) throw new PromptError(`${this.message} '${c.label}' is disabled`, line);
    this.chosen = c;
    return c.value;
  }

  protected lineHints(): string[] {
    return this.auto ? [] : super.lineHints();
  }

  protected lineHint(): string {
    return this.auto ? '(type to search)' : '(number or name)';
  }
}

/** Pick one choice with the arrow keys (or `j`/`k`). Resolves with its `value`. */
export function select<const V>(options: SelectOptions<V>): Promise<V> {
  return new SelectPrompt<V>(options, false).run();
}

/** Type to search a list (static `choices` or an async `source`), pick one. Resolves with its `value`. */
export function autocomplete<const V>(options: AutocompleteOptions<V>): Promise<V> {
  return new SelectPrompt<V>(options as SelectOptions<V> & AutocompleteOptions<V>, true).run();
}

export interface MultiselectOptions<V> extends ListBaseOptions<V> {
  choices: readonly Choice<V>[];
  /** Values checked at the start. */
  initial?: readonly V[];
  /** Require at least this many. */
  min?: number;
  /** Allow at most this many. */
  max?: number;
  /** Require at least one (same as `min: 1`). */
  required?: boolean;
  /** Type to filter the choices (`ctrl+a` then toggles all). Default `false`. */
  filter?: boolean;
  /** Key help after the question. `true` (default) for the built-in text, `false` to hide, or your own text. */
  instructions?: boolean | string;
  validate?: Validator<V[]>;
}

class MultiselectPrompt<V> extends ListPrompt<V, V[]> {
  private checked = new Set<ChoiceInfo<V>>();

  constructor(private opts: MultiselectOptions<V>) {
    super(opts, opts.choices, opts.filter === true);
    if (!opts.choices) throw new TypeError('quizzo: `choices` is required');
    if (opts.min !== undefined && opts.max !== undefined && opts.min > opts.max) throw new RangeError('quizzo: `min` is greater than `max`');
    for (const v of opts.initial ?? []) {
      const c = this.all.find((x) => x.value === v && !x.disabled);
      if (c) this.checked.add(c);
    }
    this.setCursor(Math.max(0, this.firstEnabled()));
  }

  private get min(): number {
    return Math.max(this.opts.min ?? 0, this.opts.required ? 1 : 0);
  }

  private values(set: Iterable<ChoiceInfo<V>> = this.checked): ChoiceInfo<V>[] {
    return [...set].sort((a, b) => a.index - b.index);
  }

  protected marker(c: ChoiceInfo<V>): string {
    const { style, symbols } = this.theme;
    return `${this.checked.has(c) ? style.checked(symbols.checked) : style.hint(symbols.unchecked)} `;
  }

  protected headerExtra(): string {
    const ins = this.opts.instructions ?? true;
    if (ins === false || this.query?.value) return '';
    if (typeof ins === 'string') return ins;
    return this.query ? '(space: select, ctrl+a: all, enter: submit)' : '(space: select, a: all, enter: submit)';
  }

  protected renderAnswer(values: V[]): string {
    const set = new Set(values);
    return this.all.filter((c) => set.has(c.value)).map((c) => c.label).join(', ');
  }

  private tooMany(n: number): boolean {
    if (this.opts.max !== undefined && n > this.opts.max) {
      this.error = `Select at most ${this.opts.max}`;
      return true;
    }
    return false;
  }

  private async resolve(chosen: ChoiceInfo<V>[]): Promise<{ error: string } | { value: V[] }> {
    const min = this.min;
    if (chosen.length < min) return { error: min === 1 ? 'Select at least one option' : `Select at least ${min} options` };
    if (this.opts.max !== undefined && chosen.length > this.opts.max) return { error: `Select at most ${this.opts.max}` };
    const value = chosen.map((c) => c.value);
    const error = await check(this.opts.validate, value);
    return error === undefined ? { value } : { error };
  }

  private async enter(): Promise<void> {
    const result = await this.resolve(this.values());
    if ('error' in result) this.error = result.error;
    else this.submit(result.value);
  }

  protected onKey(key: Key): void | Promise<void> {
    if (key.name === 'return') return this.enter();
    if (key.name === 'space' && !key.ctrl && !key.meta) {
      const c = this.current();
      if (!c) return;
      if (this.checked.has(c)) this.checked.delete(c);
      else if (!this.tooMany(this.checked.size + 1)) this.checked.add(c);
      return;
    }
    const all = this.query ? key.ctrl && key.name === 'a' : !key.ctrl && !key.meta && key.name === 'a';
    if (all) {
      const enabled = this.items.filter((c) => !c.disabled);
      if (enabled.every((c) => this.checked.has(c))) for (const c of enabled) this.checked.delete(c);
      else {
        const next = new Set([...this.checked, ...enabled]);
        if (!this.tooMany(next.size)) this.checked = next;
      }
      return;
    }
    if (!this.query && !key.ctrl && !key.meta && key.name === 'i') {
      const enabled = this.items.filter((c) => !c.disabled);
      const next = new Set(this.checked);
      for (const c of enabled) if (next.has(c)) next.delete(c); else next.add(c);
      if (!this.tooMany(next.size)) this.checked = next;
      return;
    }
    if (!this.query && key.name === 'right') {
      const c = this.current();
      if (c && !this.checked.has(c) && !this.tooMany(this.checked.size + 1)) this.checked.add(c);
      return;
    }
    if (!this.query && key.name === 'left') {
      const c = this.current();
      if (c) this.checked.delete(c);
      return;
    }
    if (this.navigate(key)) return;
    this.typeFilter(key, (ch) => ch !== ' ');
  }

  protected async fromLine(line: string): Promise<V[]> {
    let chosen: ChoiceInfo<V>[];
    if (line.trim() === '') chosen = this.values();
    else {
      chosen = [];
      for (const token of line.split(',').map((s) => s.trim()).filter(Boolean)) {
        const c = this.lookup(token, this.all, true);
        if (!c) throw new PromptError(`${this.message} No choice matches '${token}'`, line);
        if (c.disabled) throw new PromptError(`${this.message} '${c.label}' is disabled`, line);
        if (!chosen.includes(c)) chosen.push(c);
      }
      chosen = this.values(chosen);
    }
    const result = await this.resolve(chosen);
    if ('error' in result) throw new PromptError(`${this.message} ${result.error}`, line);
    return result.value;
  }

  protected lineHint(): string {
    return '(comma-separated numbers or names)';
  }
}

/** Pick any number of choices: space toggles, `a` toggles all, Enter submits. Resolves with the values in choice order. */
export function multiselect<const V>(options: MultiselectOptions<V>): Promise<V[]> {
  return new MultiselectPrompt<V>(options).run();
}
