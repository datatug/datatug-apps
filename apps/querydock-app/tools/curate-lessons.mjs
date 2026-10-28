/** Generate immutable public lesson assets from the reviewed websites source.
 * Run with Node 24: node apps/querydock-app/tools/curate-lessons.mjs <sites-worktree>
 * Both repositories must be writable WB worktrees. Existing digest assets are retained.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import {
  canonicalizeJson,
  parseStrictJson,
} from '../../../libs/querydock/src/lib/strict-json.ts';

const app = resolve(import.meta.dirname, '..');
const sites = resolve(process.argv[2] ?? '');
if (
  !process.argv[2] ||
  !sites.includes('/.worktrees/') ||
  !app.includes('/.worktrees/')
) {
  throw new Error(
    'Use explicit writable WB application and websites worktrees.',
  );
}
const workspace = resolve(app, '../..');
for (const checkout of [workspace, sites]) {
  const marker = await readFile(resolve(checkout, '.worktree.md'), 'utf8');
  if (!/^kind: worktree$/m.test(marker) || !/^writable: true$/m.test(marker))
    throw new Error('A writable WB marker is required');
}
const source = resolve(sites, 'apps/app/src/content/learn');
const read = async (file) => parseStrictJson(await readFile(file, 'utf8'));
const input = await read(resolve(source, 'chinook-querydock.json'));
const examples = await read(resolve(source, 'examples.json'));
const assets = resolve(app, 'public/curated');
await mkdir(assets, { recursive: true });
const digest = (value) =>
  createHash('sha256').update(canonicalizeJson(value)).digest('hex');
async function asset(value) {
  const hash = digest(value);
  const file = resolve(assets, `${hash}.json`);
  let prior;
  try {
    prior = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const bytes = canonicalizeJson(value);
  if (prior !== undefined && prior !== bytes)
    throw new Error('Refusing to replace immutable curated asset');
  if (prior === undefined) await writeFile(file, bytes, { flag: 'wx' });
  return hash;
}
const datasetDigest = await asset(input);
const entries = {};
const queries = {};
for (const [id, example] of Object.entries(examples)) {
  const query = { id, name: example.title, sql: example.sql, parameters: {} };
  queries[id] = query;
  const title = `Chinook — ${example.title}`;
  const snapshot = { ...input, title, queries: [query], activeQueryId: id };
  entries[id] = {
    title,
    datasetDigest,
    queryDigest: await asset(query),
    snapshotDigest: digest(snapshot),
  };
}
const catalog = {
  format: 'querydock-curated/1',
  datasetId: 'chinook-employee-customer-invoice-v1',
  examples: entries,
};
const catalogDigest = await asset(catalog);
await writeFile(
  resolve(source, 'querydock-curated.json'),
  JSON.stringify(
    {
      catalogDigest,
      catalog,
      queries,
      sourceInputDigest: createHash('sha256')
        .update(JSON.stringify(input))
        .digest('hex'),
      sourceExamplesDigest: createHash('sha256')
        .update(JSON.stringify(examples))
        .digest('hex'),
    },
    null,
    2,
  ) + '\n',
);
console.log(
  JSON.stringify(
    {
      catalogDigest,
      datasetDigest,
      examples: Object.keys(entries).length,
      assets,
    },
    null,
    2,
  ),
);
