// Run after `npm run build`:  node examples/demo.mjs
// Try Ctrl+C or Esc at any point, or pipe answers: printf 'my-app\n2\ny\n1,3\n' | node examples/demo.mjs
import quizzo, { isCancel } from '../dist/index.js';

try {
  const answers = await quizzo([
    { name: 'name', message: 'Project name?', default: 'my-app', validate: (v) => /^[a-z0-9-]+$/.test(v) || 'Use lowercase letters, digits and dashes' },
    {
      type: 'select',
      name: 'language',
      message: 'Language',
      choices: [
        { value: 'ts', label: 'TypeScript', hint: 'recommended' },
        { value: 'js', label: 'JavaScript' },
        { value: 'coffee', label: 'CoffeeScript', disabled: 'not in 2026' },
      ],
    },
    { type: 'confirm', name: 'tests', message: 'Add tests?', initial: true },
    { type: 'multiselect', name: 'tools', message: 'Extras', choices: ['eslint', 'prettier', 'husky', 'changesets'], when: (a) => a.tests },
  ]);
  console.log(answers);
} catch (error) {
  if (!isCancel(error)) throw error;
  console.log('Cancelled.');
  process.exitCode = 130;
}
