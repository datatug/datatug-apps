const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const FIXTURE = 'libs/datatug/main/src/compiler-parity.fixture.ts';

function checkCoverage(report, source) {
  const lines = source.split('\n');
  const line = (marker) => {
    const matches = lines.flatMap((text, index) => text.includes(marker) ? [index + 1] : []);
    assert.equal(matches.length, 1, 'Compiler parity source marker missing or ambiguous');
    return matches[0];
  };
  const branchFunction = line('export function compilerParityBranch(');
  const ifLine = line('if (value > 0)');
  const positive = line("return 'positive'");
  const negative = line("return 'nonpositive'");
  const elseLine = line('} else {');
  const throwFunction = line('export function compilerParityThrow(');
  const thrown = line("throw new Error('compiler parity sentinel')");
  // Derive the closing line from original TS, never from the coverage map.
  const ifEnd = lines.findIndex((text, index) =>
    index + 1 > negative && index + 1 < throwFunction && text.trim() === '}') + 1;
  assert.ok(ifLine < positive && positive < elseLine && elseLine < negative &&
    negative < ifEnd && ifEnd < throwFunction, 'Compiler parity original TS branch structure invalid');
  const files = Object.entries(report).filter(([key, value]) =>
    key.replaceAll('\\', '/').endsWith(FIXTURE) && value.path?.replaceAll('\\', '/').endsWith(FIXTURE));
  assert.equal(files.length, 1, 'Original TS compiler parity fixture missing or ambiguous in coverage');
  const coverage = files[0][1];
  const executedFunction = (name, declarationLine, minimum) => {
    const matches = Object.entries(coverage.fnMap).filter(([, fn]) => fn.name === name && fn.decl.start.line === declarationLine);
    assert.equal(matches.length, 1, 'Compiler parity function not mapped to original TS declaration');
    assert.ok(coverage.f[matches[0][0]] >= minimum, 'Compiler parity function did not execute');
    return { name, declarationLine: matches[0][1].decl.start.line, hits: coverage.f[matches[0][0]] };
  };
  const functions = [executedFunction('compilerParityBranch', branchFunction, 2), executedFunction('compilerParityThrow', throwFunction, 1)];
  const statements = [];
  for (const expected of [positive, negative, thrown]) {
    const statement = Object.entries(coverage.statementMap).find(([id, location]) =>
      location.start.line === expected && location.end.line === expected && coverage.s[id] > 0);
    assert.ok(statement, 'Compiler parity statement missing, unexecuted or mapped away from original TS');
    statements.push({ line: statement[1].start.line, hits: coverage.s[statement[0]] });
  }
  const branches = Object.entries(coverage.branchMap).filter(([, branch]) => branch.type === 'if' && branch.loc.start.line === ifLine);
  assert.equal(branches.length, 1, 'Compiler parity if branch missing or mapped away from original TS');
  const [branchId, branch] = branches[0];
  assert.equal(branch.locations.length, 2, 'Both compiler parity branch locations required');
  const contains = (location, expected) => location.start.line <= expected && location.end.line >= expected;
  const [positiveArm, negativeArm] = branch.locations;
  // Istanbul may map the first arm to the entire if, including its else arm.
  // Also accept a consequent-only span, but never an arbitrary overlapping span.
  const consequentOnly = positiveArm.start.line >= ifLine && positiveArm.end.line < elseLine;
  const wholeIf = positiveArm.start.line === ifLine && positiveArm.end.line === ifEnd;
  assert.ok(contains(positiveArm, positive) && (consequentOnly || wholeIf), 'Positive branch TS coordinates invalid');
  assert.ok(contains(negativeArm, negative) && !contains(negativeArm, positive) &&
    negativeArm.start.line >= elseLine && negativeArm.end.line <= ifEnd, 'Negative branch TS coordinates invalid');
  assert.equal(coverage.b[branchId]?.length, 2, 'Both compiler parity branch counters required');
  assert.ok(coverage.b[branchId].every((count) => count > 0), 'Both compiler parity branches must execute');
  return { file: FIXTURE, functions, statements, ifLine: branch.loc.start.line,
    branches: branch.locations.map((location, index) => ({ startLine: location.start.line, endLine: location.end.line, hits: coverage.b[branchId][index] })) };
}

// Retain only this fictional fixture's numeric map evidence, even if the strict
// gate rejects it. Names come from this fixed list, never arbitrary source data.
function observeCoverage(report) {
  const names = ['compilerParityBranch', 'compilerParityThrow'];
  const files = report && typeof report === 'object' ? Object.entries(report).filter(([key]) => key.replaceAll('\\', '/').endsWith(FIXTURE)) : [];
  const fixture = files.length === 1 ? files[0][1] : undefined;
  const result = { fixtureMatches: files.length, missingFixture: Number(!fixture), missingFunctions: names.length,
    missingStatements: Number(!fixture?.statementMap), missingBranches: Number(!fixture?.branchMap),
    truncated: false, functions: [], statements: [], branches: [] };
  let count = 0;
  const numeric = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  const location = (value) => ({ startLine: numeric(value?.start?.line), startColumn: numeric(value?.start?.column),
    endLine: numeric(value?.end?.line), endColumn: numeric(value?.end?.column) });
  const append = (rows, value) => {
    if (count >= 128) { result.truncated = true; return; }
    rows.push(value); count++;
  };
  const found = new Set();
  for (const [id, fn] of Object.entries(fixture?.fnMap ?? {})) {
    const name = names.find((known) => known === fn?.name);
    if (!name) continue;
    found.add(name);
    append(result.functions, { name, ...location(fn.decl), hits: numeric(fixture.f?.[id]) });
  }
  result.missingFunctions = names.length - found.size;
  for (const [id, entry] of Object.entries(fixture?.statementMap ?? {})) {
    append(result.statements, { ...location(entry), hits: numeric(fixture.s?.[id]) });
    if (count >= 128) { result.truncated = true; break; }
  }
  let group = 0;
  for (const [id, branch] of Object.entries(fixture?.branchMap ?? {})) {
    const locations = Array.isArray(branch?.locations) ? branch.locations : [];
    for (let index = 0; index < locations.length; index++) {
      append(result.branches, { group, index, isIf: Number(branch.type === 'if'), ...location(locations[index]), hits: numeric(fixture.b?.[id]?.[index]) });
      if (count >= 128) { result.truncated = true; break; }
    }
    if (count >= 128) break;
    group++;
  }
  // Numeric-only rows are small; enforce the byte ceiling independently too.
  while (Buffer.byteLength(JSON.stringify(result)) > 64 * 1024 - 1024) {
    result.truncated = true;
    (result.branches.length ? result.branches : result.statements.length ? result.statements : result.functions).pop();
  }
  return result;
}

if (require.main === module) {
  const root = path.resolve(__dirname, '../..');
  const source = fs.readFileSync(path.join(root, FIXTURE), 'utf8');
  const output = path.join(root, 'coverage/diagnostics/datatug-main-isolated-heap');
  fs.mkdirSync(output, { recursive: true });
  let bytes, report;
  try {
    bytes = fs.readFileSync(path.join(root, 'coverage/libs/datatug/main-isolated/coverage-final.json'));
    report = JSON.parse(bytes.toString('utf8'));
  } catch { /* The fixed metadata below records missing/invalid input; gate still fails. */ }
  fs.writeFileSync(path.join(output, 'compiler-parity-coverage-observed.json'), JSON.stringify({
    ...observeCoverage(report), missingReport: Number(!bytes), invalidReport: Number(!!bytes && !report),
    sourceSha256: createHash('sha256').update(source).digest('hex'),
    coverageSha256: bytes ? createHash('sha256').update(bytes).digest('hex') : null,
  }), { flag: 'wx' });
  assert.ok(report, 'Compiler parity coverage report missing or invalid');
  const result = checkCoverage(report, source);
  fs.writeFileSync(path.join(output, 'compiler-parity-coverage.json'), JSON.stringify({ ...result,
    sourceSha256: createHash('sha256').update(source).digest('hex'),
    coverageSha256: createHash('sha256').update(bytes).digest('hex'),
  }), { flag: 'wx' });
  console.log('Compiler parity coverage verified: original TS functions/statements and both if branches executed.');
}
module.exports = { checkCoverage, observeCoverage };
