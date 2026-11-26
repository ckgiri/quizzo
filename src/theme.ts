import { paint, detectUnicode, type ColorName } from './ansi';

/** Symbols drawn by the prompts. */
export interface Symbols {
  /** Before an active question. */
  prompt: string;
  /** Before an answered question. */
  done: string;
  /** Before a cancelled question. */
  cancel: string;
  /** Between the question and the input. */
  separator: string;
  /** Between an answered question and its answer. */
  answerSeparator: string;
  /** Marks the highlighted choice. */
  pointer: string;
  /** Checked multiselect choice. */
  checked: string;
  /** Unchecked multiselect choice. */
  unchecked: string;
  /** Shown before validation errors. */
  error: string;
  /** "More choices above" scroll marker. */
  more: string;
  /** "More choices below" scroll marker. */
  moreBelow: string;
  /** Shown while async validation or loading is running. */
  busy: string;
  /** Default password mask character. */
  mask: string;
  /** Selected confirm option. */
  radioOn: string;
  /** Unselected confirm option. */
  radioOff: string;
}

/**
 * How to style a part of the prompt: a color/style name (`'cyan'`), several (`['bold', 'red']`),
 * or a function. Names are turned off automatically by `NO_COLOR`; functions are called as-is.
 */
export type Style = ColorName | readonly ColorName[] | ((text: string) => string);

export interface Styles {
  /** The `?` before an active question. */
  prompt: Style;
  /** The `✔` before an answered question. */
  done: Style;
  /** The `✖` before a cancelled question. */
  cancel: Style;
  /** The question text. */
  message: Style;
  /** The submitted answer. */
  answer: Style;
  /** The highlighted choice and the pointer. */
  highlight: Style;
  /** Hints, instructions, scroll markers and separators. */
  hint: Style;
  /** Placeholder and default values shown in an empty input. */
  placeholder: Style;
  /** Validation errors. */
  error: Style;
  /** Disabled choices. */
  disabled: Style;
  /** The checked marker in multiselect. */
  checked: Style;
}

export interface ThemeOptions {
  symbols?: Partial<Symbols>;
  styles?: Partial<Styles>;
}

export interface ResolvedTheme {
  symbols: Symbols;
  style: Record<keyof Styles, (text: string) => string>;
}

export const UNICODE_SYMBOLS: Symbols = {
  prompt: '?',
  done: '✔',
  cancel: '✖',
  separator: '›',
  answerSeparator: '·',
  pointer: '❯',
  checked: '◉',
  unchecked: '◯',
  error: '✖',
  more: '↑',
  moreBelow: '↓',
  busy: '…',
  mask: '•',
  radioOn: '●',
  radioOff: '○',
};

export const ASCII_SYMBOLS: Symbols = {
  prompt: '?',
  done: '√',
  cancel: '×',
  separator: '>',
  answerSeparator: '-',
  pointer: '>',
  checked: '(*)',
  unchecked: '( )',
  error: '×',
  more: '^',
  moreBelow: 'v',
  busy: '...',
  mask: '*',
  radioOn: '(*)',
  radioOff: '( )',
};

export const DEFAULT_STYLES: Styles = {
  prompt: 'cyan',
  done: 'green',
  cancel: 'red',
  message: 'bold',
  answer: 'cyan',
  highlight: 'cyan',
  hint: 'gray',
  placeholder: 'gray',
  error: 'red',
  disabled: 'gray',
  checked: 'green',
};

function toFn(style: Style, color: boolean): (text: string) => string {
  if (typeof style === 'function') return style;
  const names = (typeof style === 'string' ? [style] : style) as readonly ColorName[];
  return color ? (text) => paint(names, text) : (text) => text;
}

export function resolveTheme(themes: readonly (ThemeOptions | undefined)[], color: boolean): ResolvedTheme {
  const symbols: Symbols = { ...(detectUnicode() ? UNICODE_SYMBOLS : ASCII_SYMBOLS) };
  const styles: Styles = { ...DEFAULT_STYLES };
  for (const theme of themes) {
    if (!theme) continue;
    Object.assign(symbols, theme.symbols);
    Object.assign(styles, theme.styles);
  }
  const style = {} as ResolvedTheme['style'];
  for (const name of Object.keys(styles) as (keyof Styles)[]) style[name] = toFn(styles[name], color);
  return { symbols, style };
}
