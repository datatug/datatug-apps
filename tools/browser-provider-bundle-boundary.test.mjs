import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectBrowserMetafile, registryProblems } from './check-browser-provider-bundles.mjs';

const ids = ['couchdb', 'postgrest', 'supabase', 'libsql'];
const sourceRoot = 'apps/datatug-app/src/';
function fixture() {
  const stats = { inputs: {}, outputs: {} };
  const output = (name, inputs, imports = [], entryPoint) => {
    for (const input of inputs) stats.inputs[input] = { bytes: 100, imports: [] };
    stats.outputs[name] = {
      bytes: 100,
      inputs: Object.fromEntries(inputs.map((input) => [input, { bytesInOutput: 20 }])),
      imports,
      ...(entryPoint ? { entryPoint } : {}),
    };
  };
  output('main.js', [`${sourceRoot}main.ts`], [
    { path: 'bootstrap.js', kind: 'dynamic-import' },
  ], `${sourceRoot}main.ts`);
  output('bootstrap.js', [`${sourceRoot}main-application.ts`], ids.map((id) => ({
    path: `${id}.js`, kind: 'dynamic-import',
  })));
  for (const id of ids) output(`${id}.js`, [`${sourceRoot}app/browser-providers/browser-provider-${id}.factory.ts`]);
  return { stats, output };
}

test('accepts metadata-only bootstrap and all four deferred factories', () => {
  const { stats } = fixture();
  const report = inspectBrowserMetafile(stats);
  assert.equal(report.checkedOutputs, 6);
  assert.deepEqual(report.factoryChunks.couchdb, ['/couchdb.js']);
  assert.deepEqual(report.httpAdapterChunks, ids.map((id) => `/${id}.js`).sort());
});

for (const lazy of [false, true]) {
  test(`rejects Oracle in an ${lazy ? 'unrequested lazy' : 'initial'} browser chunk`, () => {
    const { stats, output } = fixture();
    output('oracle.js', ['node_modules/.pnpm/oracledb@6.0.0/node_modules/oracledb/lib/oracledb.js']);
    if (!lazy) stats.outputs['main.js'].imports.push({ path: 'oracle.js', kind: 'import-statement' });
    assert.throws(() => inspectBrowserMetafile(stats), /Server-only.*oracledb/u);
  });
}

test('rejects server-only SDKs and unknown DALgo adapter packages', () => {
  for (const pkg of ['pg', 'mysql2', 'firebase-admin', '@dalgo/dalgo2oracle', '@dal-go/dalgo2databricks']) {
    const { stats, output } = fixture();
    output('server.js', [`node_modules/${pkg}/index.js`]);
    assert.throws(() => inspectBrowserMetafile(stats), /Server-only or unreviewed/u);
  }
});

test('rejects Node built-ins and opaque external module graphs', () => {
  for (const module of ['node:fs', 'net', 'fs/promises', '@dalgo/core', 'unknown-server-driver']) {
    const { stats } = fixture();
    stats.outputs['couchdb.js'].imports.push({ path: module, kind: 'import-statement', external: true });
    assert.throws(() => inspectBrowserMetafile(stats), /Node built-in|Uninspected external/u);
  }
});

test('also checks externals declared in emitted input metadata', () => {
  const { stats } = fixture();
  const input = Object.keys(stats.outputs['libsql.js'].inputs)[0];
  stats.inputs[input].imports.push({ path: 'node:tls', kind: 'require-call', external: true });
  assert.throws(() => inspectBrowserMetafile(stats), /node:tls/u);
});

test('distinguishes input bookkeeping from surviving external runtime imports', () => {
  for (const path of ['<runtime>', './types', './**/*.entry.js', 'erased-types-package']) {
    const { stats } = fixture();
    const input = Object.keys(stats.outputs['libsql.js'].inputs)[0];
    stats.inputs[input].imports.push({ path, kind: 'import-statement', external: true });
    assert.doesNotThrow(() => inspectBrowserMetafile(stats));
    // The same path in an output is a real runtime edge, never an exception.
    stats.outputs['libsql.js'].imports.push({ path, kind: 'import-statement', external: true });
    assert.throws(() => inspectBrowserMetafile(stats), /Uninspected external runtime/u);
  }
});

test('treats the automatic dynamic app bootstrap as eager', () => {
  const { stats } = fixture();
  // main.js only dynamically imports bootstrap.js, but bootstrap runs on home/login.
  stats.outputs['bootstrap.js'].imports[0].kind = 'import-statement';
  assert.throws(() => inspectBrowserMetafile(stats), /eagerly loaded.*couchdb/u);
});

test('rejects an eagerly shared HTTP SDK even when its factory is lazy', () => {
  const { stats, output } = fixture();
  output('shared-sdk.js', ['node_modules/.pnpm/@dalgo+dalgo2couchdb@0.2.1/node_modules/@dalgo/dalgo2couchdb/dist/index.js']);
  stats.outputs['bootstrap.js'].imports.push({ path: 'shared-sdk.js', kind: 'import-statement' });
  assert.throws(() => inspectBrowserMetafile(stats), /eagerly loaded.*shared-sdk/u);
});

test('allows approved HTTP SDKs in deferred chunks', () => {
  const { stats, output } = fixture();
  output('sdk.js', ['node_modules/@dalgo/dalgo2couchdb/dist/index.js']);
  stats.outputs['couchdb.js'].imports.push({ path: 'sdk.js', kind: 'import-statement' });
  assert.ok(inspectBrowserMetafile(stats).httpAdapterChunks.includes('/sdk.js'));
});

test('rejects a selected factory statically pulling another provider factory', () => {
  const { stats } = fixture();
  stats.outputs['couchdb.js'].imports.push({ path: 'libsql.js', kind: 'import-statement' });
  assert.throws(() => inspectBrowserMetafile(stats), /Selecting couchdb.*libsql/u);
});

test('rejects an unrelated HTTP SDK even when its own factory stays lazy', () => {
  for (const shared of [false, true]) {
    const { stats, output } = fixture();
    const input = 'node_modules/@dalgo/dalgo2libsql/dist/index.js';
    if (shared) {
      output('other-sdk.js', [input]);
      stats.outputs['couchdb.js'].imports.push({ path: 'other-sdk.js', kind: 'import-statement' });
    } else {
      stats.inputs[input] = { bytes: 100, imports: [] };
      stats.outputs['couchdb.js'].inputs[input] = { bytesInOutput: 20 };
    }
    assert.throws(() => inspectBrowserMetafile(stats), /Selecting couchdb.*unrelated HTTP SDK/u);
  }
});

test('allows Supabase and PostgREST to share their underlying HTTP adapter', () => {
  const { stats, output } = fixture();
  output('postgrest-sdk.js', ['node_modules/@dalgo/dalgo2postgrest/dist/index.js']);
  for (const id of ['supabase', 'postgrest']) {
    stats.outputs[`${id}.js`].imports.push({ path: 'postgrest-sdk.js', kind: 'import-statement' });
  }
  assert.ok(inspectBrowserMetafile(stats).httpAdapterChunks.includes('/postgrest-sdk.js'));
});

test('resolves output paths relative to the importing chunk', () => {
  const { stats } = fixture();
  stats.outputs = Object.fromEntries(Object.entries(stats.outputs).map(([name, value]) => [`dist/browser/${name}`, value]));
  assert.deepEqual(inspectBrowserMetafile(stats).factoryChunks.libsql, ['/libsql.js']);
});

test('fails closed on empty, malformed, incomplete or non-browser metadata', () => {
  for (const invalid of [null, {}, { inputs: {}, outputs: {} }, { inputs: [], outputs: [] }]) {
    assert.throws(() => inspectBrowserMetafile(invalid), /metafile/u);
  }
  const missingRoot = fixture().stats;
  delete missingRoot.outputs['main.js'].entryPoint;
  assert.throws(() => inspectBrowserMetafile(missingRoot), /main entrypoint/u);
  const malformed = fixture().stats;
  malformed.outputs['couchdb.js'].inputs = [];
  assert.throws(() => inspectBrowserMetafile(malformed), /Malformed/u);
  const missingBootstrap = fixture().stats;
  missingBootstrap.outputs['bootstrap.js'].inputs = {};
  assert.throws(() => inspectBrowserMetafile(missingBootstrap), /automatic application bootstrap/u);
  const missingFactory = fixture().stats;
  delete missingFactory.outputs['libsql.js'];
  assert.throws(() => inspectBrowserMetafile(missingFactory), /Missing registered libsql/u);
  const unresolved = fixture().stats;
  unresolved.outputs['main.js'].imports.push({ path: 'missing.js', kind: 'import-statement' });
  assert.throws(() => inspectBrowserMetafile(unresolved), /Unresolved/u);
});

test('source policy accepts the actual lazy registry and refuses eager/unknown loaders', () => {
  const source = readFileSync(new URL('../apps/datatug-app/src/app/browser-providers/browser-provider-factories.ts', import.meta.url), 'utf8');
  assert.deepEqual(registryProblems(source), []);
  assert.ok(registryProblems(`import { Oracle } from 'oracledb';\n${source}`).length);
  assert.ok(registryProblems(`import 'oracledb';\n${source}`).length);
  assert.ok(registryProblems(source.replace("import('./browser-provider-couchdb.factory')", 'import(userInput)')).length);
  assert.ok(registryProblems(`${source}\nconst other = import('./browser-provider-oracle.factory');`).length);
});
