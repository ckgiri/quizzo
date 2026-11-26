import { describe, expectTypeOf, it } from 'vitest';
import quizzo, { autocomplete, type Answers } from '../src/index';

describe('types', () => {
  it('callbacks in a question array are contextually typed', () => {
    const run = () =>
      quizzo([
        { name: 'a', message: 'A', validate: (v) => v.length > 0, transform: (v) => v.split('') },
        { type: 'number', name: 'n', message: 'N', validate: (n) => n > 0 },
        { type: 'multiselect', name: 'm', message: 'M', choices: [{ value: 1 }, { value: 2, hint: 'two' }], validate: (v) => v.length < 2 },
        { type: 'autocomplete', name: 'ac', message: 'AC', source: async () => [{ value: true }] },
        { type: 'password', name: 'p', message: 'P', when: (a) => Boolean(a.a) },
      ]);
    expectTypeOf(run).returns.resolves.toEqualTypeOf<{ a: string[]; n: number; m: (1 | 2)[]; ac: boolean; p?: string }>();
    type Q = readonly [{ name: 'x'; message: 'X'; type: 'confirm' }];
    expectTypeOf<Answers<Q>>().toEqualTypeOf<{ x: boolean }>();
    expectTypeOf(() => autocomplete({ message: 'x', choices: ['a', 'b'] })).returns.toEqualTypeOf<Promise<'a' | 'b'>>();
  });
});
