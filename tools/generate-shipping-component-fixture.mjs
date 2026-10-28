// Regenerate from a released backend's template bundle, independently of UI pins:
// node tools/generate-shipping-component-fixture.mjs <backend-module-directory> <module-version>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { format } from 'prettier';

const [backend, version] = process.argv.slice(2);
if (!backend || !/^v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(version || ''))
  throw new Error(
    'Provide a backend module directory and exact released version.',
  );
const raw = readFileSync(
  resolve(backend, 'template4datatug/assets/shipping-component-v1.json'),
);
const manifest = JSON.parse(raw);
const available = {
  componentId: manifest.componentId,
  version: manifest.version,
  digest: createHash('sha256').update(raw).digest('hex'),
  sourceCommit: manifest.sourceCommit,
};
const ids = (expression) =>
  manifest.files
    .map((file) => expression.exec(file.path)?.[1])
    .filter((value) => value !== undefined)
    .sort();
const fixture = {
  provenance: {
    module: `github.com/datatug/backend@${version}`,
    artifact: 'template4datatug/assets/shipping-component-v1.json',
  },
  current: { available, exists: false },
  installation: {
    ...available,
    actorId: 'fixture-actor',
    operationId: 'component-contract',
    installedAt: '2026-10-28T00:00:00Z',
    queryIds: ids(/^queries\/(.+)\.query\.json$/),
    checkIds: ids(/^checks\/(.+)\.json$/),
    entityIds: ids(/^entities\/([^/]+)\/[^/]+\.entity\.json$/),
    boardIds: ids(/^boards\/([^/]+)\/board\.json$/),
  },
};
writeFileSync(
  new URL(
    '../libs/datatug/main/src/lib/shipping/testdata/backend-shipping-component.json',
    import.meta.url,
  ),
  await format(JSON.stringify(fixture), { parser: 'json' }),
);
