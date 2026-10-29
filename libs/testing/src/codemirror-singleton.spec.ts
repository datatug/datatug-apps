import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// CodeMirror stores keymaps, gutters and listeners in module-level facets.
// Equal versions are not enough: every producer must resolve the same module.
const root = createRequire(resolve(process.cwd(), 'package.json'));
const wrapper = createRequire(root.resolve('@acrodata/code-editor'));
const setup = createRequire(wrapper.resolve('codemirror'));
type Consumer = [string, ReturnType<typeof createRequire>];
const consumers: Consumer[] = [
  ['Angular wrapper', wrapper],
  ['basicSetup', setup],
  ...[
    '@codemirror/commands',
    '@codemirror/language',
    '@codemirror/lint',
    '@codemirror/search',
  ].map((name): Consumer => [name, createRequire(setup.resolve(name))]),
  ...['@codemirror/merge', '@codemirror/theme-one-dark'].map(
    (name): Consumer => [name, createRequire(wrapper.resolve(name))],
  ),
];

describe('CodeMirror module singleton graph', () => {
  for (const dependency of ['@codemirror/view', '@codemirror/state']) {
    it(`shares ${dependency} across the real wrapper, basic setup and extensions`, () => {
      const expected = root.resolve(dependency);
      for (const [name, consumer] of consumers)
        expect(consumer.resolve(dependency), name).toBe(expected);
    });
  }
});
