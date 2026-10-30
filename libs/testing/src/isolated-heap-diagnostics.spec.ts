import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const diagnostics = createRequire(import.meta.url)(
  resolve(import.meta.dirname, '../../../tools/testing/isolated-heap-diagnostics.cjs'),
);
const root = '/fixture-repository';
const canary = 'PRIVATE_CANARY_VALUE_729';
describe('isolated heap diagnostics metadata boundary', () => {
  it('constructs inert startup hooks and brackets compilation with one collector', () => {
    const calls: string[] = [];
    const collector = { mark: (phase: string) => calls.push(phase), sample: () => calls.push('sample'), stop: () => calls.push('stop') };
    const plugins = diagnostics.startupPlugins(() => { calls.push('install'); return collector; });
    expect(calls).toEqual([]);
    expect(plugins.map((plugin: { buildStart: { order: string; sequential: boolean } }) => [plugin.buildStart.order, plugin.buildStart.sequential])).toEqual([['pre', true], ['post', true]]);
    plugins[0].buildStart.handler();
    calls.push('compiler');
    plugins[1].buildStart.handler();
    plugins[0].closeBundle();
    expect(calls).toEqual(['install', 'startup-before', 'sample', 'compiler', 'startup-after', 'sample', 'stop']);
    expect(JSON.parse(diagnostics.encodeEvent({ phase: 'startup-after' })).phase).toBe('startup-after');
  });

  it('emits locations and numeric allocations without dynamic names or values', () => {
    const result = diagnostics.profileSummary({
      head: {
        callFrame: { functionName: canary, url: `file://${root}/libs/example.ts?credential=${canary}#${canary}`, lineNumber: 7, columnNumber: 2 },
        selfSize: 8192,
        environment: canary,
        children: [
          { callFrame: { functionName: canary, url: `https://credential-${canary}.invalid/script.js` }, selfSize: 3 },
          { callFrame: { url: `data:text/javascript,${canary}` }, selfSize: 4 },
          { callFrame: { url: `blob:${canary}` }, selfSize: 5 },
        ],
      },
      argv: [canary],
    }, root);
    expect(result.available).toBe(true);
    expect(result.rows).toEqual([{ parent: -1, url: 'libs/example.ts', line: 7, column: 2, selfSize: 8192 }]);
    expect(result.omittedLocations).toBe(3);
    expect(JSON.stringify(result)).not.toContain(canary);
    expect(JSON.stringify(result)).not.toMatch(/functionName|environment|argv|credential/);
  });

  it('caps profile traversal depth, nodes and bytes with explicit truncation', () => {
    const node = () => ({ callFrame: { url: `${root}/libs/example.ts`, lineNumber: 1 }, selfSize: 1, children: [] as unknown[] });
    const head = node();
    head.children = Array.from({ length: 3000 }, node);
    const wide = diagnostics.profileSummary({ head }, root);
    expect(wide.visited).toBeLessThanOrEqual(2000);
    expect(wide.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(wide))).toBeLessThanOrEqual(256 * 1024);
    let deep = node();
    for (let i = 0; i < 100; i++) deep = { ...node(), children: [deep] };
    const result = diagnostics.profileSummary({ head: deep }, root);
    expect(result.visited).toBeLessThanOrEqual(65);
    expect(result.truncated).toBe(true);
    expect(diagnostics.profileSummary(undefined, root).available).toBe(false);
  });

  it('limits events and rejects raw payload fields from every row', () => {
    const lines: string[] = [];
    const write = diagnostics.recorder((line: string) => lines.push(line));
    for (let i = 0; i < 300; i++) write({ phase: 'memory', pid: 123, heapUsed: i, argv: canary, env: canary, query: canary });
    expect(lines).toHaveLength(128);
    expect(JSON.parse(lines[127]).phase).toBe('capture-limit');
    expect(lines.every((line) => Buffer.byteLength(line) <= 512)).toBe(true);
    expect(lines.join('')).not.toContain(canary);
    expect(diagnostics.LIMITS.pids * (128 * 512 + 2 * 256 * 1024) + 64 * 1024).toBeLessThan(20 * 1024 * 1024);
  });

  it('keeps completion summaries free of assertion messages, names and values', () => {
    const summary = diagnostics.moduleSummary([
      { moduleId: `${root}/libs/example.spec.ts`, state: () => 'passed', name: canary, errors: [{ message: canary }], argv: canary },
    ], 0, root);
    expect(summary).toEqual({ modules: [{ file: 'libs/example.spec.ts', state: 'passed' }], count: 1, truncated: false, unhandledErrors: 0 });
    expect(JSON.stringify(summary)).not.toContain(canary);
  });
});
