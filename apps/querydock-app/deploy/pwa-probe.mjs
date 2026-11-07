/** Fail before browser journeys if the owned real edge/App bridge cannot serve its package. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (stage, status) => {
  throw new Error(
    `PWA front-door readiness failed: ${stage}; status=${status}`,
  );
};
async function boundedBody(response) {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks);
      bytes += value.byteLength;
      if (bytes > 2 * 1024 ** 2)
        throw new Error('PWA readiness response exceeded its byte bound');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}
export async function verifyPwaFrontDoor(origin, directory, fetcher = fetch) {
  const url = new URL(origin);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error('PWA readiness requires its owned loopback listener');
  const signal = AbortSignal.timeout(10_000);
  const request = (path) =>
    fetcher(origin + path, { redirect: 'manual', signal });
  const alias = await request('/en/');
  await boundedBody(alias);
  if (alias.status !== 308 || alias.headers.get('location') !== origin + '/')
    fail('canonical-alias', alias.status);
  const html = await request('/sql/');
  const documentBytes = await boundedBody(html);
  const document = documentBytes.toString('utf8');
  const expectedDocument = await readFile(
    join(directory, 'assets/sql/index.html'),
  );
  if (
    html.status !== 200 ||
    !/^text\/html(?:;|$)/i.test(html.headers.get('content-type') ?? '') ||
    hash(documentBytes) !== hash(expectedDocument) ||
    !document.includes('<querydock-root') ||
    !/name="querydock-offline-version" content="[a-f0-9]{64}"/.test(document)
  )
    fail('app-document', html.status);
  const controls = [
    ['/ngsw.json', 'application/json'],
    ['/ngsw-worker.js', 'text/javascript'],
    ['/safety-worker.js', 'text/javascript'],
  ];
  for (const [path, mime] of controls) {
    const expected = await readFile(join(directory, 'assets', path.slice(1)));
    const response = await request(path);
    const bytes = await boundedBody(response);
    if (
      response.status !== 200 ||
      response.headers.get('content-type')?.split(';')[0].toLowerCase() !==
        mime ||
      hash(bytes) !== hash(expected)
    )
      fail('official-control', response.status);
    if (
      response.headers.get('cache-control') !== 'no-cache' ||
      !response.headers
        .get('content-security-policy')
        ?.includes("worker-src 'none'")
    )
      fail('control-policy', response.status);
  }
  return {
    canonicalAlias: 308,
    appDocument: 200,
    exactControls: controls.length,
  };
}
