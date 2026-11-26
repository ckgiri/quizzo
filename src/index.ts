/**
 * quizzo — interactive command-line prompts.
 *
 *   const name = await text({ message: 'Your name?' })
 *   const color = await select({ message: 'Color', choices: ['red', 'green'] })
 *   const answers = await quizzo([{ name: 'name', message: 'Your name?' }])
 */

import { configure, CancelError, PromptError, isCancel } from './core';
import { quizzo } from './flow';
import { autocomplete, confirm, list, multiselect, number, password, select, text, defaultMatch } from './prompts';

export { configure, CancelError, PromptError, isCancel } from './core';
export type { SharedOptions, BaseOptions, InputStream, OutputStream, ValidateResult } from './core';
export { quizzo, quizzo as prompt } from './flow';
export type {
  Question, Answers, AnswerOf, AnswersSoFar, FlowOptions,
  TextQuestion, PasswordQuestion, ConfirmQuestion, NumberQuestion, ListQuestion,
  SelectQuestion, MultiselectQuestion, AutocompleteQuestion,
} from './flow';
export { autocomplete, confirm, list, multiselect, number, password, select, text, defaultMatch } from './prompts';
export type {
  TextOptions, PasswordOptions, ListOptions, NumberOptions, ConfirmOptions,
  SelectOptions, MultiselectOptions, AutocompleteOptions, Choice, ChoiceObject, ChoiceInfo,
} from './prompts';
export type { ThemeOptions, Symbols, Styles, Style } from './theme';
export type { ColorName } from './ansi';
export type { Key } from './keys';

const api = Object.assign(quizzo, {
  prompt: quizzo,
  text, password, confirm, number, list, select, multiselect, autocomplete,
  configure, isCancel, defaultMatch, CancelError, PromptError,
});

export default api;
