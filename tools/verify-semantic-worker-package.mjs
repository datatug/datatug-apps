import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { buildSync } from 'esbuild';

// ng-packagr-lite emits extensionless ESM for a bundler consumer. Resolve the
// real package exports, then bundle only emitted files without workspace aliases.
const workspace = fileURLToPath(new URL('../', import.meta.url));
const packageRoot = realpathSync(join(workspace, 'dist/libs/datatug/semantic'));
const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
assert.ok(manifest.exports?.['./worker-contract'], 'Missing packaged worker-contract export');
mkdirSync(join(workspace, 'tmp'), { recursive: true });
const consumer = mkdtempSync(join(workspace, 'tmp/datatug-worker-package-'));
try {
  const scope = join(consumer, 'node_modules/@sneat');
  mkdirSync(scope, { recursive: true });
  symlinkSync(packageRoot, join(scope, 'datatug-semantic'), 'dir');
  const requireConsumer = createRequire(join(consumer, 'probe.mjs'));
  const pending = [requireConsumer.resolve('@sneat/datatug-semantic/worker-contract')];
  const visited = new Set();
  let sourceBytes = 0;
  while (pending.length) {
    const file = realpathSync(pending.pop());
    if (visited.has(file)) continue;
    assert.ok(visited.size < 64, 'Worker graph exceeds verification bound');
    visited.add(file);
    const inside = relative(packageRoot, file);
    assert.ok(!inside.startsWith('..') && !isAbsolute(inside), 'Worker graph escapes emitted package');
    const source = readFileSync(file, 'utf8');
    sourceBytes += Buffer.byteLength(source);
    assert.ok(sourceBytes <= 4 * 1024 * 1024, 'Worker source exceeds verification bound');
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const dependency = (specifier) => {
      assert.ok(specifier.startsWith('.'), `Worker imports an external runtime: ${specifier}`);
      const target = resolve(dirname(file), specifier);
      const candidates = [target, `${target}.js`, `${target}.mjs`, join(target, 'index.js'), join(target, 'index.mjs')];
      const resolved = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
      assert.ok(resolved, 'Missing emitted worker dependency');
      pending.push(resolved);
    };
    const visit = (node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        assert.ok(ts.isStringLiteral(node.moduleSpecifier), 'Nonliteral worker dependency');
        dependency(node.moduleSpecifier.text);
      }
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
        assert.equal(node.arguments.length, 1, 'Unbounded worker import');
        assert.ok(ts.isStringLiteral(node.arguments[0]), 'Nonliteral worker import');
        dependency(node.arguments[0].text);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  const requireWorkspace = createRequire(import.meta.url);
  const compiler = pathToFileURL(requireWorkspace.resolve('@angular/compiler')).href;
  const probe = join(consumer, 'probe.mjs');
  const primaryProbe = join(consumer, 'primary-probe.mjs');
  // A normal named consumer lets the bundler omit unrelated UI/API exports.
  // Keep the entire codec/token/error compatibility proof in the consumer.
  writeFileSync(primaryProbe, `
    export {
      decodeTypedValue, decodeResult, decodeLimitation, decodeBinding,
      decodeSourceRightsEvidence, decodeDataLicenseDeclaration, decodeRightsInventory,
      dataLicenseSummary, PUBLIC_OVDB_LOOPBACK_MODE, PUBLIC_OVDB_DEV_TRANSPORT,
      ContractDecodeError, canonicalRecordsetJSON,
    } from '@sneat/datatug-semantic';
  `);
  writeFileSync(probe, `
    import assert from 'node:assert/strict';
    const worker = await import('@sneat/datatug-semantic/worker-contract');
    assert.equal(worker.PUBLIC_OVDB_LOOPBACK_MODE, 'public-ovdb-loopback-v1');
    assert.equal('PUBLIC_OVDB_DEV_TRANSPORT' in worker, false);
    // The legacy primary entry contains Angular UI and needs the normal JIT compiler.
    const loadCompiler = (url) => import(url);
    await loadCompiler(${JSON.stringify(compiler)});
    const primary = await import('./primary-probe.mjs');
    for (const name of ['decodeTypedValue', 'decodeResult', 'decodeLimitation', 'decodeBinding',
      'decodeSourceRightsEvidence', 'decodeDataLicenseDeclaration', 'decodeRightsInventory',
      'dataLicenseSummary']) {
      assert.equal(typeof worker[name], 'function', name);
      assert.equal(primary[name], worker[name], name + ' must retain one implementation');
    }
    assert.equal(primary.PUBLIC_OVDB_LOOPBACK_MODE, worker.PUBLIC_OVDB_LOOPBACK_MODE);
    assert.equal(primary.PUBLIC_OVDB_DEV_TRANSPORT.toString(), 'InjectionToken PUBLIC_OVDB_DEV_TRANSPORT');
    assert.equal(primary.ContractDecodeError, worker.ContractDecodeError);
    assert.equal(primary.canonicalRecordsetJSON({}), '{"columns":[],"rows":[]}');
    assert.throws(() => primary.canonicalRecordsetJSON({ columns: 'invalid', rows: [] }), worker.ContractDecodeError);
  `);
  const output = join(consumer, 'bundled');
  const built = buildSync({
    absWorkingDir: workspace,
    entryPoints: [probe],
    outdir: output,
    entryNames: 'probe',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'node',
    tsconfigRaw: { compilerOptions: {} },
    external: [...Object.keys(manifest.peerDependencies ?? {}), ...Object.keys(manifest.dependencies ?? {})],
    metafile: true,
    logLevel: 'silent',
  });
  for (const input of Object.keys(built.metafile.inputs)) {
    const actual = realpathSync(resolve(workspace, input));
    const inside = relative(packageRoot, actual);
    assert.ok(actual === realpathSync(probe) || actual === realpathSync(primaryProbe) ||
      (!inside.startsWith('..') && !isAbsolute(inside)),
      'Consumer bundled source outside the emitted package');
  }
  execFileSync(process.execPath, [join(output, 'probe.mjs')], { cwd: workspace, timeout: 20_000, maxBuffer: 64 * 1024 });
  console.log('Semantic worker package: consumer resolution, pure imports and shared exports verified.');
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
