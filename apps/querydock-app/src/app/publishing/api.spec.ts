import { describe, it, expect, vi } from 'vitest';
import { snapshotDigest } from '@datatug/querydock';
import { SAMPLE_SNAPSHOT } from '../sample';
import {
  boundedJson,
  readPublication,
  receipt,
  PublicationApiError,
} from './api';
const id = 'public_abcdefghijklmnop';
describe('publication public API boundary', () => {
  it('loads pinned/latest credentiallessly and verifies exact canonical digest', async () => {
    const digest = await snapshotDigest(SAMPLE_SNAPSHOT);
    const fetcher = vi.fn(async () =>
      Response.json({ id, revision: 3, digest, snapshot: SAMPLE_SNAPSHOT }),
    );
    const pinned = await readPublication(id, 3, fetcher);
    expect(pinned.snapshot).toEqual(SAMPLE_SNAPSHOT);
    expect(fetcher.mock.calls[0]).toEqual([
      `/api/querydock/fiddles/${id}/revisions/3`,
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
        redirect: 'error',
        method: 'GET',
      }),
    ]);
    await readPublication(id, undefined, fetcher);
    expect(fetcher.mock.calls[1][0]).toBe(`/api/querydock/fiddles/${id}`);
  });
  it('rejects unavailable, mismatched revision/digest, malformed snapshots and hostile receipt URLs', async () => {
    const digest = await snapshotDigest(SAMPLE_SNAPSHOT);
    for (const data of [
      { id, revision: 2, digest, snapshot: SAMPLE_SNAPSHOT },
      { id, revision: 1, digest: '0'.repeat(64), snapshot: SAMPLE_SNAPSHOT },
      {
        id,
        revision: 1,
        digest,
        snapshot: { ...SAMPLE_SNAPSHOT, unexpected: true },
      },
    ])
      await expect(
        readPublication(id, 1, async () => Response.json(data)),
      ).rejects.toThrow();
    await expect(
      readPublication(id, 1, async () =>
        Response.json({ error: { code: 'not_found' } }, { status: 404 }),
      ),
    ).rejects.toBeInstanceOf(PublicationApiError);
    expect(() =>
      receipt({ id, revision: 1, digest, canonicalUrl: 'javascript:alert(1)' }),
    ).toThrow();
  });
  it('bounded streaming response rejects excess bytes and cancels its reader', async () => {
    const cancel = vi.fn();
    let pulls = 0;
    const body = new ReadableStream({
      pull(controller) {
        pulls++;
        controller.enqueue(new Uint8Array(65536));
      },
      cancel,
    });
    await expect(boundedJson(new Response(body))).rejects.toThrow(/too large/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(pulls).toBeLessThan(12);
  });
});
