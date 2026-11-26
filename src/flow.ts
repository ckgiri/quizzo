import { isCancel, type SharedOptions } from './core';
import {
  autocomplete, confirm, list, multiselect, number, password, select, text,
  type AutocompleteOptions, type ConfirmOptions, type ListOptions, type MultiselectOptions,
  type NumberOptions, type PasswordOptions, type SelectOptions, type TextOptions,
} from './prompts';

/** Answers collected so far, as seen by `when` and `message` functions. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnswersSoFar = Record<string, any>;

type QuestionBase<O> = Omit<O, keyof SharedOptions | 'message'> & {
  /** Key of the answer in the result object. */
  name: string;
  /** The question, or a function of the previous answers. */
  message: string | ((answers: AnswersSoFar) => string);
  /** Skip the question when this is (or returns) false. Skipped answers are absent from the result. */
  when?: boolean | ((answers: AnswersSoFar) => boolean | Promise<boolean>);
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export type TextQuestion = QuestionBase<TextOptions<Any>> & { type?: 'text' };
export type PasswordQuestion = QuestionBase<PasswordOptions> & { type: 'password' };
export type ConfirmQuestion = QuestionBase<ConfirmOptions> & { type: 'confirm' };
export type NumberQuestion = QuestionBase<NumberOptions> & { type: 'number' };
export type ListQuestion = QuestionBase<ListOptions> & { type: 'list' };
export type SelectQuestion = QuestionBase<SelectOptions<Any>> & { type: 'select' };
export type MultiselectQuestion = QuestionBase<MultiselectOptions<Any>> & { type: 'multiselect' };
export type AutocompleteQuestion = QuestionBase<AutocompleteOptions<Any>> & { type: 'autocomplete' };

/** One entry of the `quizzo([...])` array. `type` defaults to `'text'`. */
export type Question =
  | TextQuestion | PasswordQuestion | ConfirmQuestion | NumberQuestion | ListQuestion
  | SelectQuestion | MultiselectQuestion | AutocompleteQuestion;

type ChoiceValue<C> = C extends { value: infer V } ? V : C;
type ElementOf<A> = A extends readonly (infer E)[] ? E : never;

/** The answer type of one question. */
export type AnswerOf<Q> =
  Q extends { type: 'confirm' } ? boolean
  : Q extends { type: 'number' } ? number
  : Q extends { type: 'list' } ? string[]
  : Q extends { type: 'password' } ? string
  : Q extends { type: 'multiselect'; choices: infer C } ? ChoiceValue<ElementOf<C>>[]
  : Q extends { type: 'select' | 'autocomplete'; choices: infer C } ? ChoiceValue<ElementOf<C>>
  : Q extends { type: 'autocomplete'; source: (...args: Any[]) => infer R } ? ChoiceValue<ElementOf<Awaited<R>>>
  : Q extends { transform: (value: string) => infer R } ? Awaited<R>
  : string;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The answers object for a list of questions. Questions with `when` are optional. */
export type Answers<Qs extends readonly Question[]> = Simplify<
  { [Q in Qs[number] as Q extends { when: Any } ? never : Q['name']]: AnswerOf<Q> } &
  { [Q in Qs[number] as Q extends { when: Any } ? Q['name'] : never]?: AnswerOf<Q> }
>;

export interface FlowOptions extends SharedOptions {
  /** Answers you already have (e.g. from CLI flags). Matching questions are skipped. */
  answers?: AnswersSoFar;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PROMPTS: Record<string, (options: any) => Promise<unknown>> = {
  text, password, confirm, number, list, select, multiselect, autocomplete,
};

/**
 * Ask several questions in order and resolve with an answers object keyed by `name`.
 * On cancel, rejects with `CancelError` whose `answers` holds what was answered so far.
 */
export async function quizzo<const Qs extends readonly Question[]>(questions: Qs, options: FlowOptions = {}): Promise<Answers<Qs>> {
  if (!Array.isArray(questions)) throw new TypeError('quizzo: expected an array of questions');
  const { answers: given, ...shared } = options;
  const answers: AnswersSoFar = { ...given };
  for (const question of questions as readonly Question[]) {
    const { type = 'text', name, when, message, ...rest } = question;
    if (typeof name !== 'string' || !name) throw new TypeError('quizzo: every question needs a `name`');
    const ask = PROMPTS[type];
    if (!ask) throw new TypeError(`quizzo: unknown question type '${type}'`);
    if (given && Object.prototype.hasOwnProperty.call(given, name)) continue;
    if (when !== undefined && !(typeof when === 'function' ? await when({ ...answers }) : when)) continue;
    try {
      answers[name] = await ask({
        ...shared,
        ...rest,
        message: typeof message === 'function' ? message({ ...answers }) : message,
      });
    } catch (error) {
      if (isCancel(error)) error.answers = { ...answers };
      throw error;
    }
  }
  return answers as Answers<Qs>;
}
