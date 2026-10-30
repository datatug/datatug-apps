import { describe, expect, it, vi } from 'vitest';
import vectors from './fixtures/snapshot-vectors.json';
import { snapshotDigest, validateSnapshot } from './snapshot-codec';
import {
  boundedJson,
  readPinnedPublication,
  type PinnedPublicationReference,
} from './public-reader';
const id = 'public_abcdefghijklmnop';
async function example() {
  const snapshot = validateSnapshot(vectors[0].snapshot);
  const digest = await snapshotDigest(snapshot);
  return {
    snapshot,
    reference: { id, revision: 2, digest },
    body: { id, revision: 2, digest, snapshot },
  };
}
describe('pure immutable public reader', () => {
  it('reads only the fixed first-party pinned revision without credentials or redirects', async () => {
    const { reference, body, snapshot } = await example();
    const fetcher = vi.fn(async () => Response.json(body));
    expect((await readPinnedPublication(reference, fetcher)).snapshot).toEqual(
      snapshot,
    );
    expect(fetcher.mock.calls).toEqual([
      [
        `https://querydock.run/api/querydock/fiddles/${id}/revisions/2`,
        expect.objectContaining({
          method: 'GET',
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        }),
      ],
    ]);
  });
  it('rejects unsafe IDs, revisions, digests and extra authority before fetching', async () => {
    const { reference } = await example(),
      fetcher = vi.fn();
    for (const value of [
      { ...reference, id: '../bad' },
      { ...reference, revision: 0 },
      { ...reference, revision: Number.MAX_SAFE_INTEGER + 1 },
      { ...reference, digest: 'A'.repeat(64) },
      { ...reference, digest: '0'.repeat(63) },
      { ...reference, url: 'https://evil.test' },
    ]) {
      await expect(
        readPinnedPublication(value as PinnedPublicationReference, fetcher),
      ).rejects.toMatchObject({ kind: 'invalid' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('verifies response identity and complete canonical content, not its receipt alone', async () => {
    const { reference, body } = await example();
    for (const value of [
      { ...body, id: 'wrong_abcdefghijklmnop' },
      { ...body, revision: 3 },
      { ...body, digest: '0'.repeat(64) },
      { ...body, snapshot: { ...body.snapshot, title: 'changed' } },
      {
        ...body,
        snapshot: {
          ...body.snapshot,
          seed: { format: 'sql', sql: 'SELECT 123;' },
        },
      },
      { ...body, token: 'unexpected' },
      { ...body, snapshot: { ...body.snapshot, url: 'https://evil.test' } },
    ])
      await expect(
        readPinnedPublication(reference, async () => Response.json(value)),
      ).rejects.toMatchObject({ kind: 'corrupt' });
    await expect(
      readPinnedPublication(
        { ...reference, digest: '0'.repeat(64) },
        async () => Response.json(body),
      ),
    ).rejects.toMatchObject({ kind: 'corrupt' });
  });
  it('rejects unsupported engine pins even with an otherwise matching canonical digest', async () => {
    const { reference, body } = await example(),
      snapshot = { ...body.snapshot, engineVersion: 'unsupported' };
    const digest = await snapshotDigest(snapshot);
    await expect(
      readPinnedPublication({ ...reference, digest }, async () =>
        Response.json({ ...body, digest, snapshot }),
      ),
    ).rejects.toMatchObject({ kind: 'unsupported' });
  });
  it('distinguishes redacted not-found/deleted responses, outages and corrupt JSON without reflecting API content', async () => {
    const { reference } = await example();
    for (const status of [404, 410, 429, 503]) {
      await expect(
        readPinnedPublication(reference, async () =>
          Response.json(
            { error: { code: 'not_found', action: 'private_sql_marker' } },
            { status },
          ),
        ),
      ).rejects.toMatchObject({
        kind: status === 404 || status === 410 ? 'missing' : 'unavailable',
      });
    }
    await expect(
      readPinnedPublication(reference, async () => {
        throw new TypeError('private_sql_marker');
      }),
    ).rejects.toMatchObject({ kind: 'unavailable' });
    for (const source of ['not json', '{"id":"first","id":"second"}'])
      await expect(
        readPinnedPublication(reference, async () => new Response(source)),
      ).rejects.toMatchObject({ kind: 'corrupt' });
  });
  it('cancels excess response bytes while streaming rather than buffering an unbounded response', async () => {
    const cancel = vi.fn();
    let pulls = 0;
    const body = new ReadableStream({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(65536));
      },
      cancel,
    });
    await expect(boundedJson(new Response(body))).rejects.toThrow('too large');
    expect(cancel).toHaveBeenCalledOnce();
    expect(pulls).toBeLessThan(12);
  });
  it('aborts a pending body read and fences a transport that replies after cancellation', async () => {
    const abort = new AbortController(),
      cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{'));
      },
      cancel,
    });
    const pending = boundedJson(new Response(body), abort.signal);
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
    const { reference, body: response } = await example(),
      late = new AbortController();
    let complete!: (response: Response) => void;
    const deferred = new Promise<Response>((resolve) => {
      complete = resolve;
    });
    const read = readPinnedPublication(reference, () => deferred, late.signal);
    late.abort();
    complete(Response.json(response));
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
  });
});
