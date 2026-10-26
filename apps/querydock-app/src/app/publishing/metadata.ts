import { PUBLIC_ID, receipt } from './api';
import type {
  PublicationMetadata,
  PublicationMetadataRepository,
} from './contracts';
import { importSnapshot, SNAPSHOT_MAX_BYTES } from '@datatug/querydock';
/** Separate local database: never extends or exports the portable snapshot format. */
export class IndexedDbPublicationMetadata implements PublicationMetadataRepository {
  #database: Promise<IDBDatabase> | undefined;
  #closed = false;
  #open(): Promise<IDBDatabase> {
    if (this.#closed)
      return Promise.reject(new Error('Publication storage closed.'));
    return (this.#database ??= new Promise((yes, no) => {
      let failed = false;
      const request = indexedDB.open('querydock-publications', 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore('metadata');
      request.onerror = () => {
        failed = true;
        no(new Error('Could not open publication recovery storage.'));
      };
      request.onblocked = () => {
        failed = true;
        no(
          new Error(
            'Publication recovery storage blocked. Close other tabs and retry.',
          ),
        );
      };
      request.onsuccess = () => {
        const db = request.result;
        if (this.#closed || failed) {
          db.close();
          no(new Error('Publication storage closed.'));
          return;
        }
        db.onversionchange = () => db.close();
        yes(db);
      };
    }));
  }
  async load(): Promise<Readonly<Record<string, PublicationMetadata>>> {
    const db = await this.#open();
    return new Promise((yes, no) => {
      const tx = db.transaction('metadata', 'readonly'),
        store = tx.objectStore('metadata');
      const keys = store.getAllKeys(),
        values = store.getAll();
      tx.oncomplete = () => {
        try {
          const result: Record<string, PublicationMetadata> =
            Object.create(null);
          if (keys.result.length > 512)
            throw new Error('Too many publication recovery records.');
          keys.result.forEach((key, index) => {
            if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key))
              throw new Error('Invalid publication recovery key.');
            result[key] = validateMetadata(values.result[index]);
          });
          yes(result);
        } catch (error) {
          no(error);
        }
      };
      tx.onerror = () =>
        no(new Error('Could not restore publication recovery metadata.'));
      tx.onabort = () => no(new Error('Publication recovery read aborted.'));
    });
  }
  async put(
    localId: string,
    value: PublicationMetadata,
    expected?: PublicationMetadata,
  ): Promise<void> {
    const valid = validateMetadata(value),
      db = await this.#open();
    await new Promise<void>((yes, no) => {
      const tx = db.transaction('metadata', 'readwrite'),
        store = tx.objectStore('metadata');
      let conflict = false;
      const current = store.get(localId);
      current.onsuccess = () => {
        // Compare in the write transaction: stale tabs must not erase pending
        // cleanup or idempotency receipts. Never silently merge authority.
        if (JSON.stringify(current.result) !== JSON.stringify(expected)) {
          conflict = true;
          tx.abort();
          return;
        }
        store.put(valid, localId);
      };
      tx.oncomplete = () => yes();
      tx.onerror = () =>
        no(
          new Error(
            'Could not store publication recovery metadata; online action stopped.',
          ),
        );
      tx.onabort = () =>
        no(
          new Error(
            conflict
              ? 'Publication recovery metadata changed in another tab. Download your edits before reloading this page.'
              : 'Publication recovery write failed; online action stopped.',
          ),
        );
    });
  }
  close(): void {
    this.#closed = true;
    void this.#database?.then(
      (db) => db.close(),
      () => undefined,
    );
  }
}
export function validateMetadata(value: unknown): PublicationMetadata {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid publication recovery metadata.');
  const data = value as PublicationMetadata;
  if (
    !data.receipts ||
    typeof data.receipts !== 'object' ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(data.receipts)) ||
    Array.isArray(data.receipts) ||
    !Array.isArray(data.attempts) ||
    !Array.isArray(data.deletions) ||
    data.attempts.length > 128 ||
    data.deletions.length > 128
  )
    throw new Error('Invalid publication recovery metadata.');
  const receipts: Record<string, ReturnType<typeof receipt>> = Object.create(
    null,
  );
  for (const [uid, saved] of Object.entries(data.receipts)) {
    if (!uid || uid.length > 128) throw new Error('Invalid stored owner.');
    receipts[uid] = receipt(saved);
  }
  for (const attempt of data.attempts) {
    if (
      typeof attempt.uid !== 'string' ||
      !attempt.uid ||
      attempt.uid.length > 128 ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(attempt.key) ||
      !/^[a-f0-9]{64}$/.test(attempt.digest) ||
      typeof attempt.body !== 'string' ||
      new TextEncoder().encode(attempt.body).length > SNAPSHOT_MAX_BYTES ||
      !/^\/api\/querydock\/fiddles(?:\/[A-Za-z0-9_-]{16,128}\/revisions)?$/.test(
        attempt.path,
      )
    )
      throw new Error('Invalid stored save attempt.');
    const body = JSON.parse(attempt.body);
    if (body.idempotencyKey !== attempt.key || body.digest !== attempt.digest)
      throw new Error('Stored save request mismatch.');
    importSnapshot(JSON.stringify(body.snapshot));
  }
  for (const item of data.deletions)
    if (
      typeof item.uid !== 'string' ||
      !item.uid ||
      item.uid.length > 128 ||
      typeof item.id !== 'string' ||
      !PUBLIC_ID.test(item.id)
    )
      throw new Error('Invalid pending deletion.');
  if (data.publications !== undefined) {
    if (!Array.isArray(data.publications) || data.publications.length > 4096)
      throw new Error('Invalid recovered publications.');
    for (const value of data.publications) {
      if (typeof value.uid !== 'string' || !value.uid || value.uid.length > 128)
        throw new Error('Invalid recovered owner.');
      receipt(value.receipt);
    }
  }
  if (
    data.forkedFrom &&
    (typeof data.forkedFrom.id !== 'string' ||
      !PUBLIC_ID.test(data.forkedFrom.id) ||
      !Number.isSafeInteger(data.forkedFrom.revision) ||
      data.forkedFrom.revision < 1)
  )
    throw new Error('Invalid fork provenance.');
  return {
    ...data,
    receipts,
    attempts: [...data.attempts],
    deletions: [...data.deletions],
    ...(data.source ? { source: receipt(data.source) } : {}),
  };
}
