import { Subject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { afterEach, vi } from 'vitest';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
  GITHUB_TOKEN_OWNER_STORAGE_KEY,
  GITHUB_TOKEN_STORAGE_KEY,
  IGithubSignOutAuthState,
  captureGithubRedirectSignIn,
  forgetGithubTokenOnSignOut,
} from './github-redirect-capture';
import { tabStorage } from '@datatug/product-profiles';

const { getRedirectResultMock, credentialFromResultMock } = vi.hoisted(() => ({
  getRedirectResultMock: vi.fn(),
  credentialFromResultMock: vi.fn(),
}));

vi.mock('firebase/auth', () => ({
  GithubAuthProvider: class {
    public static credentialFromResult = credentialFromResultMock;
  },
  getRedirectResult: getRedirectResultMock,
}));

vi.mock('@sneat/app-auth', () => ({
  SNEAT_FIREBASE_AUTH: 'SNEAT_FIREBASE_AUTH',
}));

describe('forgetGithubTokenOnSignOut', () => {
  function watch() {
    const states = new Subject<IGithubSignOutAuthState>();
    const events: string[] = [];
    const target = { dispatchEvent: (event: Event) => { events.push(event.type); return true; } };
    forgetGithubTokenOnSignOut(states, () => sessionStorage, target);
    return { states, events };
  }
  /** What `GithubOAuthService.setToken` (or the redirect capture) stores. */
  const storeToken = (token: string, owner: string) => {
    sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
    sessionStorage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, owner);
  };
  const kept = () => sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY);
  afterEach(() => sessionStorage.clear());

  it('removes the token at sign-out and announces it', () => {
    const { states, events } = watch();
    storeToken('gho_u1', 'u1');
    states.next({ status: 'authenticating' });
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).toBe('gho_u1');
    states.next({ status: 'notAuthenticated' });
    expect(kept()).toBeNull();
    expect(sessionStorage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBeNull();
    expect(events).toEqual([GITHUB_SIGNED_OUT_EVENT]);
  });

  it('account switch, auth event first: the old token goes, the new one stored after it stays', () => {
    const { states } = watch();
    storeToken('gho_u1', 'u1');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    states.next({ status: 'authenticated', user: { uid: 'u2' } });
    expect(kept()).toBeNull();
    storeToken('gho_u2', 'u2');
    states.next({ status: 'authenticated', user: { uid: 'u2' } });
    expect(kept()).toBe('gho_u2');
  });

  it('account switch, token stored first: the new account keeps its own token', () => {
    const { states, events } = watch();
    storeToken('gho_u1', 'u1');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    storeToken('gho_u2', 'u2'); // popup sign-in as u2 stores its token before the auth event
    states.next({ status: 'authenticated', user: { uid: 'u2' } });
    expect(kept()).toBe('gho_u2');
    expect(events).toEqual([]);
  });

  it('removes a token kept with no owner, or for another user, at start-up', () => {
    const { states } = watch();
    sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, 'gho_legacy');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).toBeNull();
    storeToken('gho_u2', 'u2');
    states.next({ status: 'authenticated', user: { uid: 'u1' } });
    expect(kept()).toBeNull();
  });

  it('does nothing while auth is still deciding, or with no token', () => {
    const { states, events } = watch();
    storeToken('gho_u1', 'u1');
    states.next({ status: 'authenticating' });
    expect(kept()).toBe('gho_u1');
    sessionStorage.clear();
    states.next({ status: 'notAuthenticated' });
    expect(events).toEqual([]);
  });
});

describe('captureGithubRedirectSignIn', () => {
  afterEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
  });

  it('captures a bootstrap redirect credential and announces a credential-authority change', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: 'SNEAT_FIREBASE_AUTH', useValue: { id: 'fake-auth' } },
      ],
    });
    getRedirectResultMock.mockResolvedValue({ user: { uid: 'u1' } });
    credentialFromResultMock.mockReturnValue({ accessToken: 'gho_boot' });
    const events: string[] = [];
    const listener = (event: Event): void => {
      events.push(event.type);
    };
    globalThis.addEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    try {
      await TestBed.runInInjectionContext(captureGithubRedirectSignIn);
    } finally {
      globalThis.removeEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    }
    expect(sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_boot');
    expect(sessionStorage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBe('u1');
    // Bootstrap replacement is an authority change even though the app user
    // identity did not change, so readers and an opened training page clear.
    expect(events).toEqual([GITHUB_AUTHORITY_CHANGED_EVENT]);
  });

  it('rolls a bootstrap token-first/owner-second failure back and announces nothing', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: 'SNEAT_FIREBASE_AUTH', useValue: { id: 'fake-auth' } },
      ],
    });
    sessionStorage.setItem(GITHUB_TOKEN_STORAGE_KEY, 'gho_old');
    sessionStorage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, 'u0');
    getRedirectResultMock.mockResolvedValue({ user: { uid: 'u1' } });
    credentialFromResultMock.mockReturnValue({ accessToken: 'gho_new' });
    const events: string[] = [];
    const listener = (event: Event): void => {
      events.push(event.type);
    };
    globalThis.addEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    const original = sessionStorage.setItem.bind(sessionStorage);
    const setItem = vi
      .spyOn(sessionStorage, 'setItem')
      .mockImplementation((key: string, value: string): void => {
        if (key === GITHUB_TOKEN_OWNER_STORAGE_KEY && value === 'u1') {
          throw new Error('quota');
        }
        original(key, value);
      });
    try {
      await TestBed.runInInjectionContext(captureGithubRedirectSignIn);
    } finally {
      setItem.mockRestore();
      globalThis.removeEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    }
    expect(sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_old');
    expect(sessionStorage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY)).toBe('u0');
    expect(events).toEqual([]);
  });

  it('announces a credential-free invalidation when the bootstrap partial write cannot be rolled back', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: 'SNEAT_FIREBASE_AUTH', useValue: { id: 'fake-auth' } },
      ],
    });
    getRedirectResultMock.mockResolvedValue({ user: { uid: 'u1' } });
    credentialFromResultMock.mockReturnValue({ accessToken: 'gho_new' });
    const events: string[] = [];
    const listener = (event: Event): void => {
      events.push(event.type);
    };
    globalThis.addEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    const originalSet = sessionStorage.setItem.bind(sessionStorage);
    const originalRemove = sessionStorage.removeItem.bind(sessionStorage);
    const setItem = vi
      .spyOn(sessionStorage, 'setItem')
      .mockImplementation((key: string, value: string): void => {
        if (key === GITHUB_TOKEN_OWNER_STORAGE_KEY && value === 'u1') {
          throw new Error('quota');
        }
        originalSet(key, value);
      });
    const removeItem = vi
      .spyOn(sessionStorage, 'removeItem')
      .mockImplementation((key: string): void => {
        if (key === GITHUB_TOKEN_STORAGE_KEY) throw new Error('denied');
        originalRemove(key);
      });
    try {
      await TestBed.runInInjectionContext(captureGithubRedirectSignIn);
    } finally {
      setItem.mockRestore();
      removeItem.mockRestore();
      globalThis.removeEventListener(GITHUB_AUTHORITY_CHANGED_EVENT, listener);
    }
    // The token write landed and cannot be removed: readers must be invalidated.
    expect(sessionStorage.getItem(GITHUB_TOKEN_STORAGE_KEY)).toBe('gho_new');
    expect(events).toEqual([GITHUB_AUTHORITY_CHANGED_EVENT]);
  });
});

describe('with storage blocked by the browser', () => {
  /** Reading `sessionStorage` throws, as it does when site data is blocked. */
  function blockStorage() {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    return () => {
      if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    };
  }

  it('tabStorage is undefined instead of throwing', () => {
    const restore = blockStorage();
    try {
      expect(tabStorage()).toBeUndefined();
    } finally {
      restore();
    }
  });

  it('the sign-out watch starts and follows auth states without throwing (no token, no owner)', () => {
    const restore = blockStorage();
    try {
      const states = new Subject<IGithubSignOutAuthState>();
      const events: string[] = [];
      const target = { dispatchEvent: (event: Event) => { events.push(event.type); return true; } };
      expect(() => forgetGithubTokenOnSignOut(states, undefined, target)).not.toThrow();
      expect(() => {
        states.next({ status: 'authenticated', user: { uid: 'u1' } });
        states.next({ status: 'notAuthenticated' });
      }).not.toThrow();
      expect(events).toEqual([]);
    } finally {
      restore();
    }
  });

  it('storage whose methods throw is no token either', () => {
    const states = new Subject<IGithubSignOutAuthState>();
    const throwing = { getItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
    forgetGithubTokenOnSignOut(states, () => throwing, { dispatchEvent: () => true });
    expect(() => states.next({ status: 'notAuthenticated' })).not.toThrow();
  });
});
