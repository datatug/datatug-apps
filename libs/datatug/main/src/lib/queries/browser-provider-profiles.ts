import { Injectable } from '@angular/core';
import {
  browserProviderScopeKey,
  isBrowserProviderProfileId,
  normalizeBrowserProviderProfile,
  validateBrowserProviderScope,
  type BrowserProviderProfile,
  type BrowserProviderProfileDefinition,
  type BrowserProviderScope,
} from './browser-provider-profile';
import { QueryDispatchError } from './query-dispatch';

export interface StoredBrowserProviderProfile {
  readonly profile: BrowserProviderProfile;
  readonly revision: number;
}

interface StoredRecord {
  key: string;
  scope: string;
  profile: BrowserProviderProfile;
  revision: number;
}

const DATABASE = 'datatug-browser-provider-profiles';
const STORE = 'profiles';

const recordKey = (scopeKey: string, id: string): string => `${scopeKey}:${id}`;

/**
 * Device-local, non-secret provider configuration. Credentials are never part
 * of a saved record; reopening a profile only restores what may be shown and
 * the adapter factory must be given its secret again for the new page session.
 */
@Injectable({ providedIn: 'root' })
export class DeviceBrowserProviderProfiles {
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onblocked = () =>
        reject(
          new Error(
            'Browser provider profile storage is busy in another tab. Close that tab and retry.',
          ),
        );
      request.onsuccess = () => {
        request.result.onversionchange = () => request.result.close();
        resolve(request.result);
      };
      request.onerror = () =>
        reject(
          new Error('Browser provider profiles could not be opened on this device.'),
        );
    });
  }

  async list(scope: BrowserProviderScope): Promise<readonly StoredBrowserProviderProfile[]> {
    validateBrowserProviderScope(scope);
    const scopeKey = browserProviderScopeKey(scope);
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      tx.oncomplete = () => {
        db.close();
        try {
          const items = (request.result as StoredRecord[])
            .filter((item) => item.scope === scopeKey)
            .map((item) => ({
              profile: normalizeBrowserProviderProfile(item.profile, item.profile.createdAt),
              revision: item.revision,
            }));
          resolve(items);
        } catch (error) {
          reject(
            error instanceof Error
              ? error
              : new Error('Stored browser provider profiles are invalid.'),
          );
        }
      };
      tx.onabort = () => {
        db.close();
        reject(new Error('Browser provider profiles could not be read.'));
      };
    });
  }

  async read(scope: BrowserProviderScope, id: string): Promise<StoredBrowserProviderProfile> {
    const found = (await this.list(scope)).find((item) => item.profile.id === id);
    if (!found)
      throw new Error('This browser provider profile is unavailable on this device.');
    return found;
  }

  async save(
    scope: BrowserProviderScope,
    definition: BrowserProviderProfileDefinition,
    expectedRevision: number,
  ): Promise<StoredBrowserProviderProfile> {
    validateBrowserProviderScope(scope);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      throw new QueryDispatchError('The browser provider profile revision is invalid.');
    const normalized = normalizeBrowserProviderProfile(definition);
    if (!isBrowserProviderProfileId(normalized.id))
      throw new QueryDispatchError('Invalid browser provider profile identity.');
    const scopeKey = browserProviderScopeKey(scope);
    const key = recordKey(scopeKey, normalized.id);
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(key);
      let conflict = false;
      let saved: StoredRecord = {
        key,
        scope: scopeKey,
        profile: normalized,
        revision: expectedRevision + 1,
      };
      request.onsuccess = () => {
        const existing = request.result as StoredRecord | undefined;
        // A supplied creation instant is never trusted on create; an edit keeps the stored one.
        const createdAt = existing ? existing.profile.createdAt : new Date().toISOString();
        const profile = normalizeBrowserProviderProfile(normalized, createdAt);
        saved = {
          key,
          scope: scopeKey,
          profile,
          revision: expectedRevision + 1,
        };
        if (
          existing?.revision === expectedRevision + 1 &&
          JSON.stringify(existing.profile) === JSON.stringify(profile)
        ) {
          saved = existing;
          return;
        }
        if ((existing?.revision ?? 0) !== expectedRevision) {
          conflict = true;
          tx.abort();
          return;
        }
        store.put(saved);
      };
      tx.oncomplete = () => {
        db.close();
        resolve({ profile: saved.profile, revision: saved.revision });
      };
      tx.onabort = () => {
        db.close();
        reject(
          new Error(
            conflict
              ? 'This browser provider profile changed in another tab. Reload before saving.'
              : 'The browser provider profile was not saved.',
          ),
        );
      };
    });
  }

  async remove(
    scope: BrowserProviderScope,
    id: string,
    expectedRevision: number,
  ): Promise<void> {
    validateBrowserProviderScope(scope);
    const scopeKey = browserProviderScopeKey(scope);
    const key = recordKey(scopeKey, id);
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.get(key);
      let conflict = false;
      request.onsuccess = () => {
        const existing = request.result as StoredRecord | undefined;
        if (!existing) {
          tx.abort();
          return;
        }
        if (existing.revision !== expectedRevision) {
          conflict = true;
          tx.abort();
          return;
        }
        store.delete(key);
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        reject(
          new Error(
            conflict
              ? 'This browser provider profile changed in another tab. Reload before removing.'
              : 'The browser provider profile was not removed.',
          ),
        );
      };
    });
  }
}
