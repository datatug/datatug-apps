/** Prepare reviewed, bounded DemoDB teaching examples in two writable WB worktrees.
 * From the DemoDB worktree: pnpm exec tsx <apps-worktree>/apps/querydock-app/tools/curate-demodb.mjs <demodb-worktree>
 * Append-only digest assets retain every previously published example link.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { canonicalizeJson } from '../../../libs/querydock/src/lib/strict-json.ts';
import { importTransferSnapshot } from '../../../libs/querydock/src/lib/snapshot-transfer.ts';
import { QUERYDOCK_ENGINE_VERSIONS } from '../../../libs/querydock/src/lib/engine-versions.ts';
const workspace = resolve(import.meta.dirname, '../../..');
const sites = resolve(process.argv[2] ?? '');
for (const checkout of [workspace, sites]) {
  const marker = await readFile(resolve(checkout, '.worktree.md'), 'utf8');
  if (!checkout.includes('/.worktrees/') || !/^kind: worktree$/m.test(marker) || !/^writable: true$/m.test(marker)) throw new Error('Explicit writable WB worktrees are required.');
}
const input = JSON.parse(execFileSync('python3', [resolve(sites, 'scripts/extract-teaching-subset.py'), sites], { maxBuffer: 8 * 1024 ** 2, encoding: 'utf8' }));
const assets = resolve(workspace, 'apps/querydock-app/public/curated');
await mkdir(assets, { recursive: true });
const digest = (value) => createHash('sha256').update(canonicalizeJson(value)).digest('hex');
async function asset(value) {
  const hash = digest(value), file = resolve(assets, hash + '.json'), body = canonicalizeJson(value);
  const prior = await readFile(file, 'utf8').catch((error) => { if (error.code !== 'ENOENT') throw error; });
  if (prior !== undefined && prior !== body) throw new Error('Immutable asset collision.');
  if (prior === undefined) await writeFile(file, body, { flag: 'wx' });
  return hash;
}
const manifest = { format: 'demodb-querydock/1', datasets: {} };
for (const db of input) {
  const dataset = { format: 'querydock-fiddle/1', language: 'sql', engine: 'sqlite', engineVersion: QUERYDOCK_ENGINE_VERSIONS.sqlite, schemaSql: db.schemaSql, seed: { format: 'sql', sql: db.seedSql } };
  const datasetDigest = await asset(dataset), examples = {}, expected = [];
  for (const example of db.examples) {
    const id = example.id;
    const title = `${db.name} teaching subset — ${example.title}`;
    const query = { id, name: example.title, sql: example.sql, parameters: {} };
    const snapshot = importTransferSnapshot(JSON.stringify({ ...dataset, title, queries: [query], activeQueryId: id }));
    examples[id] = { title, datasetDigest, queryDigest: await asset(query), snapshotDigest: digest(snapshot) };
    expected.push({ id, title: example.title, sql: example.sql, expected: example.expected, snapshotDigest: examples[id].snapshotDigest });
  }
  const catalog = { format: 'querydock-curated/1', datasetId: `demodb-${db.id}-teaching-v1`, examples };
  const catalogDigest = await asset(catalog);
  manifest.datasets[db.id] = { catalogDigest, datasetDigest, engine: 'sqlite', engineVersion: dataset.engineVersion, sourceRevision: db.sourceRevision, fixtureSha256: db.fixtureSha256, licence: db.licence, sourceRepository: db.sourceRepository, rowCounts: db.rowCounts, rootTables: db.rootTables, scope: 'Up to eight initial rows from the question-relevant tables, with all declared foreign-key parent records retained. Other tables may be empty. Aggregates describe this teaching subset only.', examples: expected.map((example) => ({ ...example, href: `https://querydock.run/sql/example/${catalogDigest}/${example.id}/${example.snapshotDigest}/` })) };
}
const body = JSON.stringify(manifest, null, 2) + '\n';
await writeFile(resolve(sites, 'src/data/querydock/manifest.json'), body);
await writeFile(resolve(workspace, 'apps/querydock-app/tools/demodb-examples.json'), body);
const contextPath = resolve(workspace, 'apps/querydock-app/src/app/demodb-catalogs.json');
const priorContexts = JSON.parse(await readFile(contextPath, 'utf8').catch((error) => { if (error.code !== 'ENOENT') throw error; return '{}'; }));
for (const [id, value] of Object.entries(manifest.datasets)) {
  const context = { id, fixtureSha256: value.fixtureSha256, sourceRevision: value.sourceRevision };
  if (priorContexts[value.catalogDigest] && canonicalizeJson(priorContexts[value.catalogDigest]) !== canonicalizeJson(context)) throw new Error('Refusing to change a published catalog context.');
  priorContexts[value.catalogDigest] = context;
}
await writeFile(contextPath, JSON.stringify(priorContexts, null, 2) + '\n');
console.log(`Prepared ${Object.keys(manifest.datasets).length} dataset catalogs; existing assets retained.`);
