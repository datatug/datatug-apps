import { controlledConfig } from './controlled-access-config';
import { ControlledNativeReview } from './controlled-native-review';
import { profile, requiredFixture } from './controlled-access.spec-helper';
const f = vi.hoisted(() => ({
  initializeApp: vi.fn(),
  initializeAuth: vi.fn(),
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
    fetchMock.mockResolvedValue(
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
    expect(identity.subject).toBe('native-reviewer');
    await review.authenticate(
      requiredFixture(controlledConfig(profile), 'controlled profile'),
    );
    expect(f.reauth).toHaveBeenCalledWith(user, expect.anything());
    expect(user.getIdTokenResult).toHaveBeenLastCalledWith();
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
