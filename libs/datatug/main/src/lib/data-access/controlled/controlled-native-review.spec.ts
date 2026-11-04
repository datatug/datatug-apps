import {
  controlledConfig,
  type ControlledNativeAuthInitializer,
} from './controlled-access-config';
import { ControlledNativeReview } from './controlled-native-review';
import { profile, requiredFixture } from './controlled-access.spec-helper';
const f = vi.hoisted(() => ({
  initializeApp: vi.fn(),
  initializeAuth: vi.fn(),
  connect: vi.fn(),
  signIn: vi.fn(),
  reauth: vi.fn(),
  observe: vi.fn(),
  deleteApp: vi.fn(),
}));
vi.mock('firebase/app', () => ({
  initializeApp: f.initializeApp,
  deleteApp: f.deleteApp,
}));
vi.mock('firebase/auth', () => ({
  initializeAuth: f.initializeAuth,
  connectAuthEmulator: f.connect,
  inMemoryPersistence: { type: 'NONE' },
  browserPopupRedirectResolver: {},
  GoogleAuthProvider: class {},
  signInWithPopup: f.signIn,
  reauthenticateWithPopup: f.reauth,
  onIdTokenChanged: f.observe,
}));
describe('isolated native review', () => {
  let review: ControlledNativeReview;
  let fetchMock: ReturnType<typeof vi.fn>;
  let user: { uid: string; getIdTokenResult: ReturnType<typeof vi.fn> };
  let auth: { currentUser: typeof user | null };
  beforeEach(() => {
    vi.resetAllMocks();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const now = Date.now();
    user = {
      uid: 'native-reviewer',
      getIdTokenResult: vi.fn(async () => ({
        token: 'synthetic-native',
        authTime: new Date(now).toISOString(),
        expirationTime: new Date(now + 3600000).toISOString(),
      })),
    };
    auth = { currentUser: null };
    f.initializeApp.mockReturnValue({ name: 'isolated' });
    f.initializeAuth.mockReturnValue(auth);
    f.signIn.mockImplementation(async () => {
      auth.currentUser = user;
      return { user };
    });
    f.reauth.mockImplementation(async () => ({ user }));
    f.observe.mockImplementation((_auth, callback) => {
      callback(auth.currentUser);
      return vi.fn();
    });
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            apiKey: 'public',
            authDomain: profile.firebaseProject + '.firebaseapp.com',
            projectId: profile.firebaseProject,
            appId: 'public-app',
            messagingSenderId: 'public-sender',
          }),
        ),
    );
    review = new ControlledNativeReview(vi.fn());
  });
  afterEach(async () => {
    await review.dispose();
    vi.unstubAllGlobals();
  });
  it('validates the realm before initializing an isolated memory-only Auth and gets fresh interactive proof', async () => {
    const identity = await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(f.initializeApp.mock.calls[0][0].projectId).toBe(
      profile.firebaseProject,
    );
    expect(f.initializeApp.mock.calls[0][1]).toMatch(
      /^datatug-controlled-review-/,
    );
    expect(f.initializeAuth.mock.calls[0][1].persistence).toEqual({
      type: 'NONE',
    });
    expect(f.signIn).toHaveBeenCalledOnce();
    expect(f.connect).not.toHaveBeenCalled();
    expect(identity.subject).toBe('native-reviewer');
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(f.reauth).toHaveBeenCalledWith(user, expect.anything());
    expect(user.getIdTokenResult).toHaveBeenLastCalledWith();
  });
  it('initializes the exact named Auth with its own module connector once before popup and token access', async () => {
    const initialize: ControlledNativeAuthInitializer = (received, connect) => {
      expect(received).toBe(auth);
      expect(connect).toBe(f.connect);
      connect(received, 'http://127.0.0.1:19199');
      return undefined;
    };
    const initialized = vi.fn(initialize);
    review = new ControlledNativeReview(vi.fn(), initialized);
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(initialized).toHaveBeenCalledOnce();
    expect(f.connect).toHaveBeenCalledWith(auth, 'http://127.0.0.1:19199');
    expect(f.initializeAuth.mock.invocationCallOrder[0]).toBeLessThan(
      initialized.mock.invocationCallOrder[0],
    );
    expect(f.connect.mock.invocationCallOrder[0]).toBeLessThan(
      f.signIn.mock.invocationCallOrder[0],
    );
    expect(f.signIn.mock.invocationCallOrder[0]).toBeLessThan(
      user.getIdTokenResult.mock.invocationCallOrder[0],
    );
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(initialized).toHaveBeenCalledOnce();
    expect(f.initializeAuth).toHaveBeenCalledOnce();
    expect(f.reauth).toHaveBeenCalledOnce();
  });

  it('fails closed on initializer failure and retries only with a freshly created named context', async () => {
    const firstApp = { name: 'failed-private-context' };
    const secondApp = { name: 'fresh-private-context' };
    f.initializeApp
      .mockReturnValueOnce(firstApp)
      .mockReturnValueOnce(secondApp);
    f.connect.mockImplementationOnce(() => {
      throw new Error('connector refused');
    });
    const initialize: ControlledNativeAuthInitializer = (received, connect) => {
      connect(received, 'http://127.0.0.1:19199');
      return undefined;
    };
    review = new ControlledNativeReview(vi.fn(), initialize);
    await expect(
      review.authenticate(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
      ),
    ).rejects.toThrow('connector refused');
    expect(f.deleteApp).toHaveBeenCalledExactlyOnceWith(firstApp);
    expect(f.signIn).not.toHaveBeenCalled();
    expect(user.getIdTokenResult).not.toHaveBeenCalled();
    expect(
      review.current({ realm: profile.firebaseProject, subject: user.uid }),
    ).toBe(false);
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(f.initializeAuth).toHaveBeenNthCalledWith(
      2,
      secondApp,
      expect.anything(),
    );
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(f.signIn).toHaveBeenCalledOnce();
    expect(f.deleteApp).toHaveBeenCalledTimes(1);
  });

  it('discards a context cancelled by initialization before popup and creates a fresh context on explicit retry', async () => {
    let cancel = true;
    const initialize: ControlledNativeAuthInitializer = () => {
      if (cancel) review.clear();
      return undefined;
    };
    review = new ControlledNativeReview(vi.fn(), initialize);
    await expect(
      review.authenticate(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
      ),
    ).rejects.toThrow('cancelled');
    expect(f.deleteApp).toHaveBeenCalledOnce();
    expect(f.signIn).not.toHaveBeenCalled();
    expect(user.getIdTokenResult).not.toHaveBeenCalled();
    cancel = false;
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(f.initializeApp).toHaveBeenCalledTimes(2);
    expect(f.signIn).toHaveBeenCalledOnce();
  });

  it('refuses a delayed replaced attempt without deleting or replacing the newer named context', async () => {
    let resolveResponse: ((value: Response) => void) | undefined;
    const pending = new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
    fetchMock.mockReturnValueOnce(pending);
    const first = review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    const rejected = expect(first).rejects.toThrow('cancelled');
    const latest = await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    requiredFixture(
      resolveResponse,
      'pending Firebase configuration',
    )(
      new Response(
        JSON.stringify({
          apiKey: 'public',
          authDomain: profile.firebaseProject + '.firebaseapp.com',
          projectId: profile.firebaseProject,
          appId: 'public-app',
          messagingSenderId: 'public-sender',
        }),
      ),
    );
    await rejected;
    expect(f.initializeApp).toHaveBeenCalledOnce();
    expect(f.deleteApp).not.toHaveBeenCalled();
    expect(review.current(latest)).toBe(true);
  });

  it('retires the old observer before interactive reauthentication emits and ignores queued old events', async () => {
    const first = await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    const oldCallback = f.observe.mock.calls[0][1],
      oldUnsubscribe = f.observe.mock.results[0].value;
    // Reauthentication really emits a token event; a queued prior observer may still run after unsubscribe.
    f.reauth.mockImplementation(async () => {
      oldCallback(user);
      return { user };
    });
    const second = await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(oldUnsubscribe).toHaveBeenCalledOnce();
    expect(first.subject).toBe(second.subject);
    expect(review.current(second)).toBe(true);
    oldCallback(user); // An obsolete delivery must not clear the replacement proof.
    expect(review.current(second)).toBe(true);
    f.observe.mock.calls[1][1](user); // The new observer still invalidates on a subsequent emission.
    expect(review.current(second)).toBe(false);
  });
  it('refuses an unexpected realm before any Firebase context or popup', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          apiKey: 'public',
          authDomain: 'foreign.firebaseapp.com',
          projectId: 'foreign',
          appId: 'public',
          messagingSenderId: 'public',
        }),
      ),
    );
    await expect(
      review.authenticate(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
      ),
    ).rejects.toThrow('realm');
    expect(f.initializeApp).not.toHaveBeenCalled();
    expect(f.signIn).not.toHaveBeenCalled();
  });
  it('invalidates proof on a subsequent token or account emission and never refreshes it silently', async () => {
    const identity = await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    const callback = f.observe.mock.calls[0][1];
    expect(review.current(identity)).toBe(true);
    callback(user);
    expect(review.current(identity)).toBe(false);
    expect(f.signIn).toHaveBeenCalledOnce();
    expect(f.reauth).not.toHaveBeenCalled();
  });
  it('rejects an account replacement during the interactive operation', async () => {
    f.signIn.mockImplementation(async () => {
      auth.currentUser = { ...user, uid: 'replacement' };
      return { user };
    });
    await expect(
      review.authenticate(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
      ),
    ).rejects.toThrow('identity changed');
    expect(user.getIdTokenResult).not.toHaveBeenCalled();
  });
});
