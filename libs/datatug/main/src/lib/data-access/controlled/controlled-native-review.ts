import type { FirebaseApp } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import {
  ControlledAccessConfig,
  type ControlledNativeAuthInitializer,
  exactKeys,
  PRODUCT_ISSUER,
} from './controlled-access-config';
import { ProductIdentity } from './product-authorization';

/** Private, named, in-memory Firebase context. Never the application's default Auth. */
export class ControlledNativeReview {
  constructor(
    private readonly invalidated: () => void,
    private readonly initializeNativeAuth?: ControlledNativeAuthInitializer,
  ) {}
  private expiry?: ReturnType<typeof setTimeout>;
  private app?: FirebaseApp;
  private auth?: Auth;
  private generation = 0;
  private token?: {
    value: string;
    identity: ProductIdentity;
    expiresAt: number;
  };
  private controller = new AbortController();
  private unsubscribe?: () => void;
  clear(): void {
    this.generation++;
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = undefined;
    unsubscribe?.();
    const admitted = !!this.token;
    this.token = undefined;
    clearTimeout(this.expiry);
    if (admitted) this.invalidated();
    this.controller.abort();
    this.controller = new AbortController();
  }
  async authenticate(config: ControlledAccessConfig): Promise<ProductIdentity> {
    this.clear();
    const generation = this.generation,
      signal = this.controller.signal;
    if (!this.auth) {
      const response = await fetch(PRODUCT_ISSUER + '/oauth/firebase-config', {
        signal,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      });
      if (!response.ok) throw new Error('Native review is unavailable.');
      const text = await response.text();
      if (text.length > 4096) throw new Error('Native review is unavailable.');
      const value: unknown = JSON.parse(text);
      if (
        !exactKeys(value, [
          'apiKey',
          'authDomain',
          'projectId',
          'appId',
          'messagingSenderId',
        ]) ||
        value['projectId'] !== config.firebaseProject ||
        ['apiKey', 'appId', 'messagingSenderId'].some(
          (key) =>
            typeof value[key] !== 'string' ||
            !value[key] ||
            (value[key] as string).length > 512,
        ) ||
        value['authDomain'] !== config.firebaseProject + '.firebaseapp.com'
      )
        throw new Error('Native review realm is unavailable.');
      const [
        { initializeApp, deleteApp },
        {
          initializeAuth,
          inMemoryPersistence,
          browserPopupRedirectResolver,
          connectAuthEmulator,
        },
      ] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
      if (signal.aborted || generation !== this.generation)
        throw new Error('Native review was cancelled.');
      const app = initializeApp(
        {
          apiKey: value['apiKey'] as string,
          authDomain: value['authDomain'] as string,
          projectId: config.firebaseProject,
          appId: value['appId'] as string,
          messagingSenderId: value['messagingSenderId'] as string,
        },
        'datatug-controlled-review-' + crypto.randomUUID(),
      );
      try {
        const auth = initializeAuth(app, {
          persistence: inMemoryPersistence,
          popupRedirectResolver: browserPopupRedirectResolver,
        });
        this.initializeNativeAuth?.(auth, connectAuthEmulator);
        if (signal.aborted || generation !== this.generation)
          throw new Error('Native review was cancelled.');
        this.app = app;
        this.auth = auth;
      } catch (error) {
        try {
          await deleteApp(app);
        } catch {
          // Preserve the original initialization failure; never retain this context.
        }
        throw error;
      }
    }
    const {
      GoogleAuthProvider,
      reauthenticateWithPopup,
      signInWithPopup,
      onIdTokenChanged,
    } = await import('firebase/auth');
    const auth = this.auth;
    if (signal.aborted || generation !== this.generation || !auth)
      throw new Error('Native review was cancelled.');
    const previous = auth.currentUser;
    const result = previous
      ? await reauthenticateWithPopup(previous, new GoogleAuthProvider())
      : await signInWithPopup(auth, new GoogleAuthProvider());
    if (
      signal.aborted ||
      generation !== this.generation ||
      result.user !== auth.currentUser ||
      (previous &&
        (result.user !== previous || result.user.uid !== previous.uid))
    )
      throw new Error('Native review identity changed.');
    const receipt = await result.user.getIdTokenResult();
    const expiresAt = Date.parse(receipt.expirationTime);
    const authTime = Date.parse(receipt.authTime);
    if (
      signal.aborted ||
      generation !== this.generation ||
      auth.currentUser !== result.user ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now() ||
      !Number.isFinite(authTime) ||
      authTime > Date.now() + 30_000 ||
      Date.now() - authTime > 5 * 60_000
    )
      throw new Error('Fresh native review is required.');
    const identity = Object.freeze({
      realm: config.firebaseProject,
      subject: result.user.uid,
    });
    this.token = {
      value: receipt.token,
      identity,
      expiresAt: Math.min(expiresAt, Date.now() + 5 * 60_000),
    };
    const accepted = this.token;
    this.expiry = setTimeout(() => {
      if (generation === this.generation && this.token === accepted)
        this.clear();
    }, this.token.expiresAt - Date.now());
    // Ignore only the registration's initial snapshot. Every later token/user emission revokes this proof.
    let initial = true;
    const unsubscribe = onIdTokenChanged(auth, (user) => {
      if (generation !== this.generation || this.token !== accepted) return;
      if (initial && user === result.user) {
        initial = false;
        return;
      }
      initial = false;
      this.clear();
    });
    if (generation === this.generation && this.token === accepted)
      this.unsubscribe = unsubscribe;
    else unsubscribe();
    return identity;
  }
  current(identity: ProductIdentity): boolean {
    return (
      !!this.token &&
      this.token.expiresAt > Date.now() &&
      this.auth?.currentUser?.uid === identity.subject &&
      this.token.identity.realm === identity.realm &&
      this.token.identity.subject === identity.subject
    );
  }
  async request<T>(
    config: ControlledAccessConfig,
    identity: ProductIdentity,
    method: 'GET' | 'POST',
    endpoint: string,
    body: unknown,
    query: URLSearchParams | undefined,
    signal: AbortSignal,
  ): Promise<T> {
    const token = this.token;
    if (!token || !this.current(identity))
      throw new Error('Fresh native review is required.');
    const generation = this.generation;
    const url =
      config.accessApiOrigin +
      '/v0/datatug/access/' +
      endpoint +
      (query ? '?' + query.toString() : '');
    const response = await fetch(url, {
      method,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, this.controller.signal]),
      headers: {
        Authorization: 'Bearer ' + token.value,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST'
        ? { body: JSON.stringify(structuredClone(body)) }
        : {}),
    });
    if (!response.ok)
      throw Object.assign(
        new Error(
          response.status === 403
            ? 'Access was denied.'
            : 'Native review is unavailable.',
        ),
        { status: response.status },
      );
    const text = await response.text();
    if (
      text.length > 131072 ||
      signal.aborted ||
      generation !== this.generation ||
      !this.current(identity)
    )
      throw new Error('Native review changed.');
    return JSON.parse(text) as T;
  }
  async dispose(): Promise<void> {
    this.clear();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    const app = this.app;
    this.app = undefined;
    this.auth = undefined;
    if (app) {
      const { deleteApp } = await import('firebase/app');
      await deleteApp(app);
    }
  }
}
