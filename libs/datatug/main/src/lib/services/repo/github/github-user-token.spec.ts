import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_TOKEN_OWNER_STORAGE_KEY,
  GITHUB_TOKEN_STORAGE_KEY,
  rememberGithubUserToken,
  resetGithubTokenRejection,
} from './github-user-token';

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>();
  public throwOnKey: string | undefined;
  public throwOnRemove = false;
  public get length(): number {
    return this.values.size;
  }
  public clear(): void {
    this.values.clear();
  }
  public getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  public key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  public removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('denied');
    this.values.delete(key);
  }
  public setItem(key: string, value: string): void {
    if (this.throwOnKey === key) {
      this.throwOnKey = undefined;
      throw new Error('quota');
    }
    this.values.set(key, value);
  }
}

function watchEvents(): { readonly events: Event[]; stop: () => void } {
  const events: Event[] = [];
  const listener = (event: Event): void => {
    events.push(event);
  };
  globalThis.addEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
  return {
    events,
    stop: () => globalThis.removeEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener),
  };
}

describe('rememberGithubUserToken', () => {
  afterEach(() => {
    resetGithubTokenRejection();
    vi.unstubAllGlobals();
  });

  it('keeps the pair and announces a real replacement', () => {
    const storage = new MemoryStorage();
    vi.stubGlobal('sessionStorage', storage);
    const { events, stop } = watchEvents();
    try {
      expect(rememberGithubUserToken('gho_new', 'user-1')).toBe(true);
      expect(storage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_new');
      expect(storage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBe('user-1');
      expect(events.map((event) => event.type)).toEqual([
        GITHUB_AUTHORITY_CHANGED_EVENT,
      ]);
      // The event is detail-free: no token, owner or fingerprint.
      expect((events[0] as CustomEvent<unknown>).detail).toBeUndefined();
    } finally {
      stop();
    }
  });

  it('rolls a partial token-first write back to the previous complete pair and announces nothing', () => {
    const storage = new MemoryStorage();
    storage.values.set(GITHUB_TOKEN_STORAGE_KEY, 'gho_old');
    storage.values.set(GITHUB_TOKEN_OWNER_STORAGE_KEY, 'user-old');
    storage.throwOnKey = GITHUB_TOKEN_OWNER_STORAGE_KEY;
    vi.stubGlobal('sessionStorage', storage);
    const { events, stop } = watchEvents();
    try {
      expect(rememberGithubUserToken('gho_new', 'user-new')).toBe(false);
      // Complete rollback: readers still see the old, coherent credential.
      expect(storage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_old');
      expect(storage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBe('user-old');
      expect(events).toEqual([]);
    } finally {
      stop();
    }
  });

  it('rolls back a first-time partial write and announces nothing', () => {
    const storage = new MemoryStorage();
    storage.throwOnKey = GITHUB_TOKEN_OWNER_STORAGE_KEY;
    vi.stubGlobal('sessionStorage', storage);
    const { events, stop } = watchEvents();
    try {
      expect(rememberGithubUserToken('gho_new', 'user-1')).toBe(false);
      expect(storage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBeNull();
      expect(storage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBeNull();
      expect(events).toEqual([]);
    } finally {
      stop();
    }
  });

  it('announces the credential-free invalidation when the partial write cannot be rolled back', () => {
    const storage = new MemoryStorage();
    storage.throwOnKey = GITHUB_TOKEN_OWNER_STORAGE_KEY;
    // The token write already landed; a denied removal makes the effective
    // authority unprovable, so the new readable token must be invalidated.
    storage.throwOnRemove = true;
    vi.stubGlobal('sessionStorage', storage);
    const { events, stop } = watchEvents();
    try {
      expect(rememberGithubUserToken('gho_new', 'user-1')).toBe(false);
      expect(storage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_new');
      expect(events.map((event) => event.type)).toEqual([
        GITHUB_AUTHORITY_CHANGED_EVENT,
      ]);
      expect((events[0] as CustomEvent<unknown>).detail).toBeUndefined();
      expect(JSON.stringify(events[0]?.type)).not.toContain('gho_new');
    } finally {
      stop();
    }
  });

  it('does not write or announce when storage is blocked', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    const { events, stop } = watchEvents();
    try {
      expect(rememberGithubUserToken('gho_new', 'user-1')).toBe(false);
      expect(events).toEqual([]);
    } finally {
      stop();
      if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    }
  });
});
