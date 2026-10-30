import { afterAll, expect } from 'vitest';
// The real worker setup phase identifies this file; preload alone does not.
const state = process[Symbol.for('datatug-isolated-heap-diagnostics')];
state?.resume();
state?.mark('worker-setup', expect.getState().testPath);
afterAll(() => state?.pause());
const missing = Symbol.for('datatug-isolated-heap-preload-missing');
if (!state && process.env.CI === 'true' && !process[missing]) {
  Object.defineProperty(process, missing, { value: true });
  process.stderr.write('Isolated heap worker preload unavailable; coverage incomplete.\n');
}
