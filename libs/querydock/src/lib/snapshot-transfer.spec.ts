import { describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import vectors from './fixtures/snapshot-vectors.json';
import { exportSnapshot, validateSnapshot } from './snapshot-codec';
import { SNAPSHOT_MAX_BYTES } from './snapshot';
import {
  decodeSnapshotFragment,
  encodeSnapshotFragment,
  importTransferSnapshot,
  readBoundedTransfer,
  SNAPSHOT_FRAGMENT_MAX_CHARS,
  SNAPSHOT_COMPRESSED_MAX_BYTES,
} from './snapshot-transfer';
const fixture = () => validateSnapshot(vectors[0].snapshot);
const fragment = (bytes: Uint8Array) =>
  '#s=' + Buffer.from(bytes).toString('base64url');
function atLimit() {
  const base = { ...fixture(), schemaSql: '' };
  const overhead = new TextEncoder().encode(exportSnapshot(base)).byteLength;
  return { ...base, schemaSql: 'x'.repeat(SNAPSHOT_MAX_BYTES - overhead) };
}
describe('bounded complete snapshot transport', () => {
  it('roundtrips complete Unicode snapshots, every typed parameter, query order and all seed formats', async () => {
    for (const seed of [
      fixture().seed,
      {
        format: 'json',
        tables: [
          {
            table: '港',
            fileName: '港.json',
            columns: ['name', 'number'],
            content: '[{"name":"東京🍜","number":3}]',
          },
        ],
      },
      {
        format: 'csv',
        tables: [
          {
            table: '港',
            fileName: '港.csv',
            columns: ['name', 'number'],
            content: 'name,number\r\n東京🍜,3\r\n',
          },
        ],
      },
    ]) {
      const snapshot = validateSnapshot({ ...fixture(), title: '港 🍜', seed });
      const encoded = await encodeSnapshotFragment(snapshot);
      expect(encoded.kind).toBe('fragment');
      if (encoded.kind !== 'fragment') throw new Error('Expected fragment');
      expect(encoded.fragment.length).toBeLessThanOrEqual(
        SNAPSHOT_FRAGMENT_MAX_CHARS,
        SNAPSHOT_COMPRESSED_MAX_BYTES,
      );
      expect(await decodeSnapshotFragment(encoded.fragment)).toEqual(snapshot);
      expect(importTransferSnapshot(encoded.json)).toEqual(snapshot);
    }
  });
  it('admits exactly 512 KiB canonical JSON and keeps its downloaded JSON importable', async () => {
    const snapshot = atLimit(),
      encoded = await encodeSnapshotFragment(snapshot);
    expect(new TextEncoder().encode(encoded.json).byteLength).toBe(
      SNAPSHOT_MAX_BYTES,
    );
    expect(importTransferSnapshot(encoded.json)).toEqual(snapshot);
    expect(encoded.kind).toBe('fragment');
    if (encoded.kind !== 'fragment')
      throw new Error('Expected compressible fragment');
    expect(await decodeSnapshotFragment(encoded.fragment)).toEqual(snapshot);
    await expect(
      decodeSnapshotFragment(
        fragment(gzipSync(new TextEncoder().encode(encoded.json + ' '))),
      ),
    ).rejects.toThrow('512 KiB');
  });
  it('returns complete bounded JSON recovery for incompressible content without deadlocking or truncating', async () => {
    let state = 123456789;
    let sql = '';
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    for (let i = 0; i < 220000; i++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      sql += alphabet[(state >>> 0) % alphabet.length];
    }
    const snapshot = { ...fixture(), schemaSql: sql };
    const encoded = await encodeSnapshotFragment(snapshot);
    expect(encoded.kind).toBe('download');
    expect(importTransferSnapshot(encoded.json)).toEqual(snapshot);
    expect(encoded.json).toBe(exportSnapshot(snapshot));
  });
  it('bounds the exact encoded envelope before decoding or allocating compressed data and rejects alternate authority', async () => {
    const atob = vi.spyOn(globalThis, 'atob');
    for (const source of [
      '#s=' + 'A'.repeat(SNAPSHOT_FRAGMENT_MAX_CHARS),
      '#s=AA&url=https://evil.test',
      '#s=AA&s=AA',
      '#url=https://evil.test',
      '#s=AA=',
      '#s=AB',
      '#s=AAA%3D',
      '#s=A',
    ])
      await expect(decodeSnapshotFragment(source)).rejects.toThrow();
    expect(atob).not.toHaveBeenCalled();
    atob.mockRestore();
  });
  it('admits the largest canonical base64url envelope to gzip validation without exceeding either encoded bound', async () => {
    const encoded = fragment(new Uint8Array(SNAPSHOT_COMPRESSED_MAX_BYTES));
    expect(encoded.length).toBeLessThanOrEqual(SNAPSHOT_FRAGMENT_MAX_CHARS);
    expect(SNAPSHOT_FRAGMENT_MAX_CHARS - encoded.length).toBeLessThan(4);
    await expect(decodeSnapshotFragment(encoded)).rejects.toMatchObject({
      code: 'gzip',
    });
  });
  it('rejects corrupt/truncated/trailing/concatenated gzip and invalid UTF-8/JSON/schema/engine pins', async () => {
    const json = exportSnapshot(fixture()),
      good = gzipSync(json),
      badCrc = Buffer.from(good);
    badCrc[badCrc.length - 8] ^= 1;
    for (const bytes of [
      good.subarray(0, -1),
      good.subarray(0, -8),
      badCrc,
      Buffer.concat([good, Buffer.from('junk')]),
      Buffer.concat([gzipSync(''), good]),
      gzipSync(Uint8Array.from([0xc3, 0x28])),
      gzipSync('{invalid'),
      gzipSync(JSON.stringify({ ...fixture(), extra: true })),
      gzipSync(JSON.stringify({ ...fixture(), engineVersion: 'unsupported' })),
    ])
      await expect(decodeSnapshotFragment(fragment(bytes))).rejects.toThrow();
  });
  it('refuses a small compressed bomb while producing output, cancelling excess stream chunks', async () => {
    const bomb = gzipSync(new Uint8Array(SNAPSHOT_MAX_BYTES * 4).fill(65));
    expect(bomb.byteLength).toBeLessThan(10000);
    await expect(decodeSnapshotFragment(fragment(bomb))).rejects.toMatchObject({
      code: 'decoded-limit',
    });
    const cancel = vi.fn();
    let pulls = 0;
    await expect(
      readBoundedTransfer(
        new ReadableStream({
          pull(controller) {
            pulls++;
            controller.enqueue(new Uint8Array(16));
          },
          cancel,
        }),
        32,
        'decoded-limit',
      ),
    ).rejects.toMatchObject({ code: 'decoded-limit' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(pulls).toBeLessThanOrEqual(4);
  });
  it('cancels pending stream reads and refuses pre-aborted encode/decode work', async () => {
    const abort = new AbortController(),
      cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const read = readBoundedTransfer(
      stream,
      512,
      'decoded-limit',
      abort.signal,
    );
    abort.abort();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledOnce();
    await expect(
      encodeSnapshotFragment(fixture(), abort.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    await expect(
      decodeSnapshotFragment('#s=AA', abort.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('file admission shares exact bounds, JSON validation and pinned engines with fragments', () => {
    expect(() =>
      importTransferSnapshot(new Uint8Array(SNAPSHOT_MAX_BYTES + 1)),
    ).toThrow('512 KiB');
    expect(() =>
      importTransferSnapshot(
        JSON.stringify({ ...fixture(), engineVersion: 'unsupported' }),
      ),
    ).toThrow('Unsupported sqlite engine version');
    expect(() => importTransferSnapshot('{"format":1,"format":2}')).toThrow();
  });
});
