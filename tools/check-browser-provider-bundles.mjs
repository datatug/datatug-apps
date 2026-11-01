import { builtinModules } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const providerIds = ['couchdb', 'postgrest', 'supabase', 'libsql'];
const browserPackages = new Set([
  '@dalgo/core', '@dalgo/adapter-runtime', '@dalgo/firestore', '@dalgo/indexeddb',
  '@dalgo/sqlite-sql', '@dalgo/sqlite-wasm', '@dalgo/dalgo2couchdb',
  '@dalgo/dalgo2libsql', '@dalgo/dalgo2postgrest',
]);
const httpPackages = new Set([
  '@dalgo/dalgo2couchdb', '@dalgo/dalgo2libsql', '@dalgo/dalgo2postgrest',
]);
const providerPackages = {
  couchdb: '@dalgo/dalgo2couchdb',
  postgrest: '@dalgo/dalgo2postgrest',
  supabase: '@dalgo/dalgo2postgrest',
  libsql: '@dalgo/dalgo2libsql',
};
const serverPackages = new Set([
  'oracledb', 'pg', 'pg-native', 'pg-cloudflare', 'mysql', 'mysql2', 'mssql',
  'tedious', 'mongodb', 'redis', 'ioredis', 'sqlite3', 'better-sqlite3', 'duckdb',
  '@duckdb/node-api', 'couchbase', 'cassandra-driver', 'snowflake-sdk',
  '@databricks/sql', '@elastic/elasticsearch', '@elastic/transport',
  '@opensearch-project/opensearch', 'firebase-admin', '@google-cloud/firestore',
  '@google-cloud/bigquery', 'stripe',
]);
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const moduleKinds = new Set(['import-statement', 'dynamic-import', 'require-call', 'require-resolve']);
const normalize = (name) => name.replaceAll('\\', '/');
const isDalgo = (name) => name.startsWith('@dalgo/') || name.startsWith('@dal-go/');

function packageName(input) {
  const normalized = `/${normalize(input)}`;
  const marker = normalized.lastIndexOf('/node_modules/');
  if (marker < 0) return null;
  const parts = normalized.slice(marker + '/node_modules/'.length).split('/');
  return parts[0].startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

function factoryId(input) {
  return normalize(input).match(/(?:^|\/)browser-provider-(couchdb|postgrest|supabase|libsql)\.factory\.ts$/u)?.[1];
}

/** The eager registry may import descriptions and the facade, never implementations. */
export function registryProblems(source) {
  const problems = [];
  const allowed = new Set(['./browser-provider-definitions', './browser-provider-lazy']);
  for (const match of source.matchAll(/(?:^|\n)\s*import\s+(type\s+)?[\s\S]*?\sfrom\s+(['"])([^'"]+)\2\s*;/gu)) {
    if (match[1] && match[3] === '@datatug/browser-provider') continue;
    if (!allowed.has(match[3])) problems.push(`Eager provider registry import: ${match[3]}`);
  }
  if (/(?:^|\n)\s*import\s*['"]/u.test(source)) problems.push('Side-effect import in provider registry');
  const loaders = [...source.matchAll(/\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/gu)].map((match) => match[2]);
  const calls = [...source.matchAll(/\bimport\s*\(/gu)].length;
  const expected = providerIds.map((id) => `./browser-provider-${id}.factory`).sort();
  if (calls !== loaders.length || JSON.stringify([...loaders].sort()) !== JSON.stringify(expected)) {
    problems.push('Provider loaders must be exactly the four reviewed literal module imports');
  }
  return problems;
}

/** Inspect every emitted browser chunk, including chunks that no page requested. */
export function inspectBrowserMetafile(stats) {
  if (!stats || typeof stats !== 'object' || Array.isArray(stats) ||
      !stats.inputs || !stats.outputs || Array.isArray(stats.inputs) || Array.isArray(stats.outputs) ||
      typeof stats.inputs !== 'object' || typeof stats.outputs !== 'object' ||
      !Object.keys(stats.inputs).length || !Object.keys(stats.outputs).length) {
    throw new Error('Expected a nonempty browser esbuild metafile with inputs and outputs');
  }
  const outputs = new Map(Object.entries(stats.outputs).map(([name, output]) => [normalize(name), output]));
  const main = [...outputs].find(([, output]) =>
    typeof output?.entryPoint === 'string' && /(?:^|\/)apps\/datatug-app\/src\/main\.ts$/u.test(normalize(output.entryPoint)));
  if (!main) throw new Error('Browser metafile is missing the DataTug main entrypoint');
  const problems = [];
  const emitted = new Set();
  const roots = new Set([main[0]]);
  let hasBootstrap = false;
  const factories = Object.fromEntries(providerIds.map((id) => [id, new Set()]));
  const httpChunks = new Set();
  const httpPackagesByChunk = new Map();
  const inspectImport = (dependency, owner, emittedOutput = false) => {
    if (!dependency || typeof dependency.path !== 'string' || typeof dependency.kind !== 'string') {
      throw new Error(`Malformed import metadata in ${owner}`);
    }
    if (dependency.path.startsWith('node:') || builtins.has(dependency.path)) {
      problems.push(`Node built-in ${dependency.path} in browser module ${owner}`);
    }
    // Input imports include compiler helpers, erased TypeScript imports and
    // expanded glob expressions. Only output imports describe external modules
    // that survive bundling and require an inspectable runtime dependency graph.
    if (emittedOutput && dependency.external && moduleKinds.has(dependency.kind)) {
      problems.push(`Uninspected external runtime module ${dependency.path} in ${owner}`);
    }
  };
  for (const [name, output] of outputs) {
    if (!output || !output.inputs || typeof output.inputs !== 'object' || Array.isArray(output.inputs) ||
        !Array.isArray(output.imports) || !Number.isFinite(output.bytes) || output.bytes < 0) {
      throw new Error(`Malformed browser output metadata: ${name}`);
    }
    for (const dependency of output.imports) inspectImport(dependency, name, true);
    for (const [input, contribution] of Object.entries(output.inputs)) {
      if (!contribution || !Number.isFinite(contribution.bytesInOutput) || contribution.bytesInOutput < 0 || !stats.inputs[input]) {
        throw new Error(`Malformed emitted input metadata: ${input}`);
      }
      if (!contribution.bytesInOutput) continue;
      emitted.add(input);
      const pkg = packageName(input);
      if (pkg && (serverPackages.has(pkg) || (isDalgo(pkg) && !browserPackages.has(pkg)))) {
        problems.push(`Server-only or unreviewed adapter package ${pkg} in browser chunk ${name}`);
      }
      const id = factoryId(input);
      if (id) factories[id].add(name);
      if (id || httpPackages.has(pkg)) httpChunks.add(name);
      if (httpPackages.has(pkg)) {
        if (!httpPackagesByChunk.has(name)) httpPackagesByChunk.set(name, new Set());
        httpPackagesByChunk.get(name).add(pkg);
      }
      // main.ts imports this bootstrap dynamically without waiting for a user action.
      if (/(?:^|\/)apps\/datatug-app\/src\/main-application\.ts$/u.test(normalize(input))) {
        roots.add(name);
        hasBootstrap = true;
      }
    }
  }
  if (!hasBootstrap) throw new Error('Browser metafile is missing the automatic application bootstrap');
  for (const input of emitted) {
    if (!Array.isArray(stats.inputs[input]?.imports)) throw new Error(`Malformed input imports: ${input}`);
    for (const dependency of stats.inputs[input].imports) inspectImport(dependency, input);
  }
  const eager = new Set();
  const visit = (name, visited) => {
    if (visited.has(name)) return;
    const output = outputs.get(name);
    if (!output) throw new Error(`Missing browser output imported by startup: ${name}`);
    visited.add(name);
    for (const dependency of output.imports) {
      if (dependency.external || !moduleKinds.has(dependency.kind) || dependency.kind === 'dynamic-import') continue;
      const target = normalize(dependency.path);
      const relative = posix.normalize(posix.join(posix.dirname(name), target));
      if (outputs.has(target)) visit(target, visited);
      else if (outputs.has(relative)) visit(relative, visited);
      else throw new Error(`Unresolved browser output import ${dependency.path} in ${name}`);
    }
  };
  for (const root of roots) visit(root, eager);
  for (const chunk of httpChunks) {
    if (eager.has(chunk)) problems.push(`HTTP query adapter is eagerly loaded by startup: ${chunk}`);
  }
  for (const [id, chunks] of Object.entries(factories)) {
    if (!chunks.size) problems.push(`Missing registered ${id} factory from browser build metadata`);
    const selected = new Set();
    for (const chunk of chunks) visit(chunk, selected);
    for (const other of providerIds) {
      if (other !== id && [...factories[other]].some((chunk) => selected.has(chunk))) {
        problems.push(`Selecting ${id} would also load the unrelated ${other} factory`);
      }
    }
    for (const chunk of selected) {
      for (const pkg of httpPackagesByChunk.get(chunk) ?? []) {
        if (pkg !== providerPackages[id]) {
          problems.push(`Selecting ${id} would also load the unrelated HTTP SDK ${pkg}`);
        }
      }
    }
  }
  if (problems.length) throw new Error([...new Set(problems)].join('\n'));
  const rootDirectory = posix.dirname(main[0]);
  const publicPath = (name) => {
    const relative = posix.relative(rootDirectory, name);
    if (relative.startsWith('../')) throw new Error(`Browser chunk escapes output directory: ${name}`);
    return `/${relative}`;
  };
  return {
    schemaVersion: 1,
    factoryChunks: Object.fromEntries(Object.entries(factories).map(([id, chunks]) => [id, [...chunks].map(publicPath).sort()])),
    httpAdapterChunks: [...httpChunks].map(publicPath).sort(),
    checkedOutputs: outputs.size,
  };
}

export function checkBrowserBuild(statsPath, repositoryRoot = process.cwd()) {
  const source = readFileSync(join(repositoryRoot, 'apps/datatug-app/src/app/browser-providers/browser-provider-factories.ts'), 'utf8');
  const sourceProblems = registryProblems(source);
  if (sourceProblems.length) throw new Error(sourceProblems.join('\n'));
  const report = inspectBrowserMetafile(JSON.parse(readFileSync(statsPath, 'utf8')));
  writeFileSync(join(dirname(statsPath), 'browser-provider-chunks.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node tools/check-browser-provider-bundles.mjs <browser-stats.json>');
    const report = checkBrowserBuild(process.argv[2]);
    console.log(`Browser adapter boundary passed: ${report.checkedOutputs} outputs, all four provider factories deferred.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
