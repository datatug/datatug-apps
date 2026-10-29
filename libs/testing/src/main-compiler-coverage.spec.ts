import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const { checkCoverage } = createRequire(import.meta.url)(resolve(import.meta.dirname, '../../../tools/testing/check-main-compiler-parity.cjs'));
const source = [
  'export function compilerParityBranch(value: number): string {',
  '  if (value > 0) {',
  "    return 'positive';",
  '  } else {',
  "    return 'nonpositive';",
  '  }',
  '}',
  'export function compilerParityThrow(): never {',
  "  throw new Error('compiler parity sentinel');",
  '}',
].join('\n');
const location = (start: number, end = start) => ({ start: { line: start, column: 0 }, end: { line: end, column: 1 } });
const valid = () => ({
  '/repo/libs/datatug/main/src/compiler-parity.fixture.ts': {
    path: '/repo/libs/datatug/main/src/compiler-parity.fixture.ts',
    fnMap: { 0: { name: 'compilerParityBranch', decl: location(1) }, 1: { name: 'compilerParityThrow', decl: location(8) } },
    f: { 0: 2, 1: 1 },
    statementMap: { 0: location(3), 1: location(5), 2: location(9) },
    s: { 0: 1, 1: 1, 2: 1 },
    branchMap: { 0: { type: 'if', loc: location(2, 6), locations: [location(2, 3), location(4, 5)] } },
    b: { 0: [1, 1] },
  },
});
const fixturePath = '/repo/libs/datatug/main/src/compiler-parity.fixture.ts';

describe('actual compiler parity coverage gate', () => {
  it('accepts executed functions/statements and both branches mapped to original TS', () => {
    expect(() => checkCoverage(valid(), source)).not.toThrow();
  });

  it('rejects missing coverage, unmapped functions and generated statement lines', () => {
    expect(() => checkCoverage({}, source)).toThrow();
    const wrongFunction = valid();
    wrongFunction[fixturePath].fnMap[0].decl = location(100);
    expect(() => checkCoverage(wrongFunction, source)).toThrow();
    const wrongStatement = valid();
    wrongStatement[fixturePath].statementMap[0] = location(101);
    expect(() => checkCoverage(wrongStatement, source)).toThrow();
  });

  it('rejects unexecuted functions, statements, branches and wrong branch coordinates', () => {
    const noFunction = valid(); noFunction[fixturePath].f[0] = 0;
    expect(() => checkCoverage(noFunction, source)).toThrow();
    const noStatement = valid(); noStatement[fixturePath].s[1] = 0;
    expect(() => checkCoverage(noStatement, source)).toThrow();
    const noBranch = valid(); noBranch[fixturePath].b[0][1] = 0;
    expect(() => checkCoverage(noBranch, source)).toThrow();
    const wrongBranch = valid(); wrongBranch[fixturePath].branchMap[0].locations[1] = location(200);
    expect(() => checkCoverage(wrongBranch, source)).toThrow();
  });
});
