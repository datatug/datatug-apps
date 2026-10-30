import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BOOTSTRAP_PATH,
  EXPECTED_METADATA_QUERY,
  LOCAL_API_ORIGIN,
  METADATA_PATH,
  classifyLocalApiRequest,
} from './account-api-guard.ts';

// The exact request the app makes, as recorded by the actual journey
// (journey-2.log:87/109). Rebuilt from the exported constants so the test names
// the same contract the guard enforces.
const metadataUrl = `${LOCAL_API_ORIGIN}${METADATA_PATH}?storage=${EXPECTED_METADATA_QUERY.storage}&project=${EXPECTED_METADATA_QUERY.project}`;
const bootstrapUrl = `${LOCAL_API_ORIGIN}${BOOTSTRAP_PATH}`;
const project = EXPECTED_METADATA_QUERY.project;

test('allows only the exact documented metadata read', () => {
  assert.equal(
    classifyLocalApiRequest('GET', metadataUrl),
    'metadata-unavailable',
  );
  // The same URL is the only allowed shape: not a POST, not another origin.
  assert.equal(classifyLocalApiRequest('POST', metadataUrl), 'unexpected');
  assert.equal(
    classifyLocalApiRequest(
      'GET',
      metadataUrl.replace(LOCAL_API_ORIGIN, 'http://127.0.0.1:8091'),
    ),
    'unexpected',
  );
});

test('refuses a different project, storage, extra or missing parameter', () => {
  for (const [name, url] of [
    [
      'another project',
      metadataUrl.replace(
        project,
        'datatug-demo-project@datatug@another-project',
      ),
    ],
    [
      'another storage',
      metadataUrl.replace('storage=github.com', 'storage=firestore'),
    ],
    ['a branch-qualified read', `${metadataUrl}&branch=feature`],
    ['no project', `${LOCAL_API_ORIGIN}${METADATA_PATH}?storage=github.com`],
    ['a duplicated parameter', `${metadataUrl}&project=${project}`],
  ] as const) {
    assert.equal(classifyLocalApiRequest('GET', url), 'unexpected', name);
  }
  // Parameter order is not part of the contract: the same exact pair still is.
  assert.equal(
    classifyLocalApiRequest(
      'GET',
      `${LOCAL_API_ORIGIN}${METADATA_PATH}?project=${project}&storage=github.com`,
    ),
    'metadata-unavailable',
  );
});

test('refuses every other path, including the shared query backend', () => {
  for (const path of [
    '/v0/datatug/environments/all_environments',
    '/v0/datatug/projects/query_activity_context',
    '/v0/datatug/work/actions',
    `${METADATA_PATH}/extra`,
    '/v0/users/init_user_record/extra',
  ]) {
    assert.equal(
      classifyLocalApiRequest(
        'GET',
        `${LOCAL_API_ORIGIN}${path}?storage=github.com&project=${project}`,
      ),
      'unexpected',
      path,
    );
  }
});

test('allows only the exact optional bootstrap POST and its preflight', () => {
  assert.equal(classifyLocalApiRequest('POST', bootstrapUrl), 'bootstrap');
  assert.equal(
    classifyLocalApiRequest('OPTIONS', bootstrapUrl),
    'bootstrap-preflight',
  );
  // The seeded user normally makes no bootstrap call, but if one is made it
  // must be exactly this request: no query, no other method, no other path.
  assert.equal(
    classifyLocalApiRequest('POST', `${bootstrapUrl}?redirect=/my`),
    'unexpected',
  );
  assert.equal(classifyLocalApiRequest('GET', bootstrapUrl), 'unexpected');
  assert.equal(classifyLocalApiRequest('PUT', bootstrapUrl), 'unexpected');
  assert.equal(classifyLocalApiRequest('OPTIONS', metadataUrl), 'unexpected');
});

test('a malformed URL is refused rather than answered', () => {
  assert.equal(classifyLocalApiRequest('GET', 'not a url'), 'unexpected');
});
