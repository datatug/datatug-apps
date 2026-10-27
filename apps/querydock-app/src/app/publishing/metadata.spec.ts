import { describe, it, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { IndexedDbPublicationMetadata, validateMetadata } from './metadata';
import { emptyMetadata } from './contracts';
describe('separate publication recovery metadata', () => {
  it('round trips owner-bound pending cleanup across repository reopen without snapshot changes', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const repository = new IndexedDbPublicationMetadata(),
      value = {
        ...emptyMetadata(),
        deletions: [{ uid: 'owner', id: 'published_abcdefghijklmnop' }],
      };
    await repository.put('local', value);
    repository.close();
    const reopened = new IndexedDbPublicationMetadata();
    expect(await reopened.load()).toEqual({ local: value });
    reopened.close();
  });
  it('rejects corrupt metadata instead of resetting it to an empty successful receipt', () => {
    expect(() =>
      validateMetadata({
        receipts: {},
        attempts: [],
        deletions: [{ uid: 'owner', id: '../bad' }],
      }),
    ).toThrow();
    expect(() =>
      validateMetadata({
        ...emptyMetadata(),
        attempts: [
          {
            uid: 'owner',
            key: 'one',
            digest: 'a'.repeat(64),
            path: 'https://attacker.test',
            body: '{}',
          },
        ],
      }),
    ).toThrow();
  });
  it('closed storage fails explicit writes and never silently reports persistence', async () => {
    const repository = new IndexedDbPublicationMetadata();
    repository.close();
    await expect(repository.put('local', emptyMetadata())).rejects.toThrow(
      /closed/,
    );
  });
});

it('stale cross-tab writes cannot erase persisted owner-bound pending cleanup', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const a = new IndexedDbPublicationMetadata(),
    b = new IndexedDbPublicationMetadata();
  await a.load();
  await b.load();
  const pending = {
    ...emptyMetadata(),
    deletions: [{ uid: 'owner', id: 'published_abcdefghijklmnop' }],
  };
  await a.put('local', pending);
  await expect(b.put('local', emptyMetadata())).rejects.toThrow(/another tab/);
  expect((await b.load()).local.deletions).toEqual(pending.deletions);
  a.close();
  b.close();
});

it('corrupt owner types and non-record receipt maps cannot silently become valid recovery data', () => {
  expect(() =>
    validateMetadata({ ...emptyMetadata(), receipts: new Date() }),
  ).toThrow();
  expect(() =>
    validateMetadata({
      ...emptyMetadata(),
      deletions: [{ uid: 123, id: 'published_abcdefghijklmnop' }],
    }),
  ).toThrow();
});
