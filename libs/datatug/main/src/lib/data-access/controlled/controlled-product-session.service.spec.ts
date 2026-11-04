import { filter, firstValueFrom, take } from 'rxjs';
import { Component } from '@angular/core';
import { NavigationStart, provideRouter, Router } from '@angular/router';
import { ControlledNativeReview } from './controlled-native-review';
import { TestBed } from '@angular/core/testing';
import {
  CONTROLLED_ACCESS_CONFIG,
  controlledConfig,
  PRODUCT_CLIENT,
  PRODUCT_FAMILY,
  PRODUCT_ISSUER,
  PRODUCT_SCOPES,
} from './controlled-access-config';
import { ControlledProductSessionService } from './controlled-product-session.service';
import { beginProductAuthorization } from './product-authorization';
import {
  connection,
  profile,
  requiredFixture,
} from './controlled-access.spec-helper';

// Synthetic closed-protocol fixtures only. No issuer, Firebase, account or browser activation.
const path = '/space/S1/store/firestore/project/P1/access?connectionId=C1';
const token = () => ({
  credential_family: PRODUCT_FAMILY,
  access_token: 'pd1_' + 'A'.repeat(43),
  token_type: 'Bearer',
  expires_in: 120,
  scope: PRODUCT_SCOPES.join(' '),
  aud: PRODUCT_CLIENT,
});
const user = () => ({
  credential_family: PRODUCT_FAMILY,
  firebase_project: profile.firebaseProject,
  sub: 'subject-A',
  aud: PRODUCT_CLIENT,
  client_id: PRODUCT_CLIENT,
  product: 'datatug',
  scope: PRODUCT_SCOPES.join(' '),
  scopes: [...PRODUCT_SCOPES],
});
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
@Component({ template: '' })
class Destination {}
const tablePath =
  '/store/http-127.0.0.1:8989/project/owned/env/local/db/catalog/table/B?schema=main';
describe('ControlledProductSessionService', () => {
  let service: ControlledProductSessionService;
  let fetchMock: ReturnType<typeof vi.fn>;
  let destinationAllowed: boolean | Promise<boolean> = true;
  beforeEach(() => {
    destinationAllowed = true;
    vi.stubGlobal('location', { origin: 'https://datatug.app' });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'space/S1/store/firestore/project/P1/access/redirect',
            redirectTo: '/unrelated',
          },
          {
            path: '**',
            component: Destination,
            canActivate: [() => destinationAllowed],
          },
        ]),
        ControlledProductSessionService,
        { provide: CONTROLLED_ACCESS_CONFIG, useValue: profile },
      ],
    });
    service = TestBed.inject(ControlledProductSessionService);
  });
  afterEach(() => {
    service.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function callback(previousSubject?: string) {
    const url = new URL(
      await beginProductAuthorization(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
        connection,
        path,
        sessionStorage,
        crypto,
        Date.now(),
        previousSubject,
      ),
    );
    return {
      code: 'synthetic-code',
      state: requiredFixture(
        url.searchParams.get('state'),
        'authorization state',
      ),
    };
  }
  async function signIn() {
    fetchMock
      .mockResolvedValueOnce(reply(token()))
      .mockResolvedValueOnce(reply(user()));
    expect(await service.ownCallback().complete(await callback())).toBe(path);
  }
  it('uses exact prefix and form exchange, verifies userinfo, and sends no cookies or shared credential', async () => {
    await signIn();
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      PRODUCT_ISSUER + '/oauth/token',
      PRODUCT_ISSUER + '/oauth/userinfo',
    ]);
    const exchange = fetchMock.mock.calls[0][1];
    expect(exchange.body.get('grant_type')).toBe('authorization_code');
    expect(exchange.body.get('code')).toBe('synthetic-code');
    expect(exchange.body.get('client_id')).toBe(PRODUCT_CLIENT);
    expect([...exchange.body.keys()].sort()).toEqual([
      'client_id',
      'code',
      'code_verifier',
      'grant_type',
      'redirect_uri',
    ]);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.credentials).toBe('omit');
      expect(options.redirect).toBe('error');
      expect(options.referrerPolicy).toBe('no-referrer');
    }
    expect(service.currentIdentity()).toEqual({
      realm: profile.firebaseProject,
      subject: 'subject-A',
    });
    expect(service.signedIn({ ...connection, connectionId: 'foreign' })).toBe(
      false,
    );
  });
  it.each(['realm', 'subject', 'aud', 'client', 'product', 'scopes'])(
    'refuses a foreign %s without admitting a session',
    async (field) => {
      const value: Record<string, unknown> = user();
      const fields: Record<string, string> = {
        realm: 'firebase_project',
        subject: 'sub',
        aud: 'aud',
        client: 'client_id',
        product: 'product',
        scopes: 'scopes',
      };
      const key = fields[field];
      value[key] =
        field === 'scopes'
          ? ['openid']
          : field === 'subject'
            ? 'subject-B'
            : 'foreign';
      fetchMock
        .mockResolvedValueOnce(reply(token()))
        .mockResolvedValueOnce(reply(value));
      await expect(
        service.ownCallback().complete(await callback('subject-A')),
      ).rejects.toThrow();
      expect(service.currentIdentity()).toBeUndefined();
    },
  );
  it('does not retry an exchange or fall back on a rejected family or denied endpoint', async () => {
    fetchMock.mockResolvedValueOnce(
      reply({ ...token(), credential_family: 'firebase' }),
    );
    await expect(
      service.ownCallback().complete(await callback()),
    ).rejects.toThrow('unsupported');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockReset();
    await signIn();
    fetchMock.mockClear();
    fetchMock.mockResolvedValueOnce(reply({}, 403));
    await expect(
      service.request(
        connection,
        'GET',
        'protection',
        undefined,
        new AbortController().signal,
      ),
    ).rejects.toThrow('denied');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('refuses native decisions and any wrong connection before network dispatch', async () => {
    await signIn();
    fetchMock.mockClear();
    for (const endpoint of [
      'decision/protection',
      'protection',
      'grants/G1/approve',
      'grants/G1/refuse',
    ])
      await expect(
        service.request(
          connection,
          'POST',
          endpoint,
          {},
          new AbortController().signal,
        ),
      ).rejects.toThrow('native');
    await expect(
      service.request(
        { ...connection, projectId: 'foreign' },
        'GET',
        'requests',
        undefined,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('keeps a same-connection Access detail journey but clears actual identity on an unrelated SPA destination', async () => {
    await signIn();
    const transport = service.productTableContext(connection);
    const revision = service.revision();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(
      '/space/S1/store/firestore/project/P1/access/G1?connectionId=C1',
    );
    expect(service.signedIn(connection)).toBe(true);
    expect(service.revision()).toBe(revision);
    expect(transport.current()).toBe(true);
    await router.navigateByUrl('/unrelated');
    expect(service.currentIdentity()).toBeUndefined();
    expect(transport.current()).toBe(false);
  });
  it('blocks privileged transport for a table candidate until current destination discovery confirms the exact connection', async () => {
    await signIn();
    const old = service.productTableContext(connection);
    fetchMock.mockClear();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(tablePath);
    expect(service.signedIn(connection)).toBe(false);
    expect(old.current()).toBe(false);
    expect(() => service.productTableContext(connection)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    const owner = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, owner);
    expect(service.signedIn(connection)).toBe(true);
    const current = service.productTableContext(connection);
    fetchMock.mockResolvedValueOnce(reply({ resolved: true }));
    await current.request(
      'resolve',
      JSON.stringify(connection),
      new AbortController().signal,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await router.navigateByUrl('/unrelated');
    expect(service.currentIdentity()).toBeUndefined();
    expect(current.current()).toBe(false);
  });
  it.each([
    'mismatch',
    'failed discovery',
    'leave',
    'qualified route',
    'canceled navigation',
  ])(
    'clears actual credentials for a table destination %s',
    async (failure) => {
      await signIn();
      const router = TestBed.inject(Router);
      if (failure === 'canceled navigation') destinationAllowed = false;
      await router.navigateByUrl(tablePath);
      const owner = service.ownTableDestination(tablePath);
      if (failure === 'mismatch')
        service.confirmTableDestination(
          tablePath,
          { ...connection, connectionId: 'foreign' },
          owner,
        );
      else if (failure === 'failed discovery')
        service.confirmTableDestination(tablePath, undefined, owner);
      else if (failure === 'leave')
        service.cancelTableDestination(tablePath, owner);
      else if (failure === 'qualified route')
        await router.navigateByUrl(tablePath + '&branch=foreign');
      expect(service.currentIdentity()).toBeUndefined();
      expect(service.signedIn(connection)).toBe(false);
    },
  );
  it('does not let the old table reclaim ownership between NavigationStart and the new URL commit', async () => {
    await signIn();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(tablePath);
    const oldOwner = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, oldOwner);
    const nextPath = tablePath.replace('/table/B?', '/table/A?');
    let finishNavigation: ((value: boolean) => void) | undefined;
    destinationAllowed = new Promise<boolean>((resolve) => {
      finishNavigation = resolve;
    });
    const started = firstValueFrom(
      router.events.pipe(
        filter(
          (event) => event instanceof NavigationStart && event.url === nextPath,
        ),
        take(1),
      ),
    );
    const navigation = router.navigateByUrl(nextPath);
    await started;
    expect(router.url).toBe(tablePath);
    expect(service.ownTableDestination(tablePath, oldOwner)).toBeUndefined();
    service.cancelTableDestination(tablePath, oldOwner);
    expect(service.currentIdentity()?.subject).toBe('subject-A');
    expect(service.signedIn(connection)).toBe(false);
    requiredFixture(finishNavigation, 'queued route guard')(true);
    expect(await navigation).toBe(true);
    const nextOwner = service.ownTableDestination(nextPath);
    expect(nextOwner).toBeDefined();
    service.confirmTableDestination(nextPath, connection, nextOwner);
    expect(service.signedIn(connection)).toBe(true);
    service.cancelTableDestination(tablePath, oldOwner);
    expect(service.signedIn(connection)).toBe(true);
  });
  it('does not let an outgoing table reclaim ownership during a deferred same-connection Access navigation', async () => {
    await signIn();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(tablePath);
    const oldOwner = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, oldOwner);
    let finishNavigation: ((value: boolean) => void) | undefined;
    destinationAllowed = new Promise<boolean>((resolve) => {
      finishNavigation = resolve;
    });
    const started = firstValueFrom(
      router.events.pipe(
        filter(
          (event) => event instanceof NavigationStart && event.url === path,
        ),
        take(1),
      ),
    );
    const navigation = router.navigateByUrl(path);
    await started;
    expect(router.url).toBe(tablePath);
    expect(service.ownTableDestination(tablePath, oldOwner)).toBeUndefined();
    service.cancelTableDestination(tablePath, oldOwner);
    expect(service.signedIn(connection)).toBe(true);
    requiredFixture(finishNavigation, 'queued Access route guard')(true);
    expect(await navigation).toBe(true);
    expect(service.signedIn(connection)).toBe(true);
    expect(service.currentIdentity()?.subject).toBe('subject-A');
  });
  it('clears admission when a deferred same-connection Access transfer is canceled', async () => {
    await signIn();
    const router = TestBed.inject(Router);
    await router.navigateByUrl(tablePath);
    const oldOwner = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, oldOwner);
    const oldTransport = service.productTableContext(connection);
    let finishNavigation: ((value: boolean) => void) | undefined;
    destinationAllowed = new Promise<boolean>((resolve) => {
      finishNavigation = resolve;
    });
    const started = firstValueFrom(
      router.events.pipe(
        filter(
          (event) => event instanceof NavigationStart && event.url === path,
        ),
        take(1),
      ),
    );
    const navigation = router.navigateByUrl(path);
    await started;
    expect(router.url).toBe(tablePath);
    expect(service.ownTableDestination(tablePath, oldOwner)).toBeUndefined();
    requiredFixture(finishNavigation, 'canceled Access route guard')(false);
    expect(await navigation).toBe(false);
    expect(service.currentIdentity()).toBeUndefined();
    expect(oldTransport.current()).toBe(false);
    // A remaining component can own cleanup again, but no credential is restored.
    const replacementOwner = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, replacementOwner);
    service.cancelTableDestination(tablePath, oldOwner);
    expect(service.currentIdentity()).toBeUndefined();
    expect(service.signedIn(connection)).toBe(false);
    expect(() => service.productTableContext(connection)).toThrow();
  });
  it('clears an allowed Access start redirected to an unrelated final destination', async () => {
    await signIn();
    await TestBed.inject(Router).navigateByUrl(
      '/space/S1/store/firestore/project/P1/access/redirect?connectionId=C1',
    );
    expect(service.currentIdentity()).toBeUndefined();
    expect(service.signedIn(connection)).toBe(false);
  });
  it('invalidates a successfully transferred owner but ignores a stale owner after a new visit owns the session', async () => {
    await signIn();
    await TestBed.inject(Router).navigateByUrl(tablePath);
    const old = service.ownTableDestination(tablePath);
    service.confirmTableDestination(tablePath, connection, old);
    const oldTransport = service.productTableContext(connection);
    service.cancelTableDestination(tablePath, old);
    expect(service.currentIdentity()).toBeUndefined();
    expect(oldTransport.current()).toBe(false);
    await signIn();
    const currentOwner = service.ownTableDestination(tablePath);
    expect(currentOwner).not.toBe(old);
    service.confirmTableDestination(tablePath, connection, currentOwner);
    const currentTransport = service.productTableContext(connection);
    service.cancelTableDestination(tablePath, old);
    expect(service.signedIn(connection)).toBe(true);
    expect(currentTransport.current()).toBe(true);
    service.cancelTableDestination(tablePath, currentOwner);
    expect(service.currentIdentity()).toBeUndefined();
    expect(currentTransport.current()).toBe(false);
  });
  it('keeps the callback explicit release handoff to its same-connection Access destination', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(token()))
      .mockResolvedValueOnce(reply(user()));
    const owner = service.ownCallback();
    const destination = await owner.complete(await callback());
    owner.release();
    await TestBed.inject(Router).navigateByUrl(destination);
    owner.cancel();
    expect(service.signedIn(connection)).toBe(true);
    expect(service.currentIdentity()?.subject).toBe('subject-A');
  });
  it('retains an already admitted native proof without another popup and clears it on foreign navigation', async () => {
    const identity = {
      realm: profile.firebaseProject,
      subject: 'native-subject',
    };
    const authenticate = vi
      .spyOn(ControlledNativeReview.prototype, 'authenticate')
      .mockResolvedValueOnce(identity);
    vi.spyOn(ControlledNativeReview.prototype, 'current').mockImplementation(
      (value) => value === identity,
    );
    await service.review(connection);
    const revision = service.revision();
    service.cancelPendingAuthorization(connection);
    expect(service.signedIn(connection)).toBe(true);
    expect(service.revision()).toBe(revision);
    expect(service.currentIdentity()).toBe(identity);
    expect(authenticate).toHaveBeenCalledTimes(1);
    await TestBed.inject(Router).navigateByUrl('/unrelated');
    expect(service.currentIdentity()).toBeUndefined();
    expect(service.signedIn(connection)).toBe(false);
  });
  it('does not extend the original product expiry when retaining a live connection', async () => {
    vi.useFakeTimers();
    try {
      await signIn();
      service.cancelPendingAuthorization(connection);
      expect(service.signedIn(connection)).toBe(true);
      await vi.advanceTimersByTimeAsync(120_001);
      expect(service.currentIdentity()).toBeUndefined();
      expect(service.signedIn(connection)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('clears a table candidate that never obtains current destination discovery by its bounded deadline', async () => {
    vi.useFakeTimers();
    try {
      await signIn();
      await TestBed.inject(Router).navigateByUrl(tablePath);
      expect(service.currentIdentity()).toBeDefined();
      expect(service.signedIn(connection)).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(service.currentIdentity()).toBeUndefined();
      expect(service.signedIn(connection)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  it('preserves only a live exact-connection admission, and explicit clear still revokes it', async () => {
    await signIn();
    const transport = service.productTableContext(connection);
    service.cancelPendingAuthorization(connection);
    expect(service.signedIn(connection)).toBe(true);
    expect(transport.current()).toBe(true);
    service.cancelPendingAuthorization({
      ...connection,
      connectionId: 'foreign',
    });
    expect(service.currentIdentity()).toBeUndefined();
    expect(transport.current()).toBe(false);
    await signIn();
    service.cancelPendingAuthorization(connection);
    service.clear();
    expect(service.signedIn(connection)).toBe(false);
  });
  it('cancels a pending product exchange on leave and cannot replace a newer live session', async () => {
    let finish: ((value: Response) => void) | undefined;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const owner = service.ownCallback();
    const pending = owner.complete(await callback());
    const rejected = expect(pending).rejects.toThrow('cancelled');
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal;
    service.cancelPendingAuthorization(connection);
    expect(signal.aborted).toBe(true);
    expect(owner.current()).toBe(false);
    await signIn();
    requiredFixture(finish, 'pending token response')(reply(token()));
    await rejected;
    expect(service.signedIn(connection)).toBe(true);
    expect(service.currentIdentity()?.subject).toBe('subject-A');
  });
  it('cancels pending native review without allowing its late result to clear a replacement session', async () => {
    let finish:
      ((value: { realm: string; subject: string }) => void) | undefined;
    vi.spyOn(
      ControlledNativeReview.prototype,
      'authenticate',
    ).mockImplementationOnce(
      () =>
        new Promise<{ realm: string; subject: string }>((resolve) => {
          finish = resolve;
        }),
    );
    const pending = service.review(connection);
    const rejected = expect(pending).rejects.toThrow('cancelled');
    service.cancelPendingAuthorization(connection);
    await signIn();
    const revision = service.revision();
    requiredFixture(
      finish,
      'pending native result',
    )({
      realm: profile.firebaseProject,
      subject: 'native-subject',
    });
    await rejected;
    expect(service.revision()).toBe(revision);
    expect(service.signedIn(connection)).toBe(true);
    expect(service.currentIdentity()?.subject).toBe('subject-A');
  });
  it('freezes a mutation and rejects a late response after cancellation/session replacement', async () => {
    await signIn();
    fetchMock.mockClear();
    let finish!: (value: Response) => void;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    const body = {
      spaceID: 'S1',
      projectId: 'P1',
      request: { reason: 'captured' },
    };
    const pending = service.request(
      connection,
      'POST',
      'requests',
      body,
      new AbortController().signal,
    );
    body.request.reason = 'edited';
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).request.reason).toBe(
      'captured',
    );
    service.clear();
    finish(reply({ grant: {} }));
    await expect(pending).rejects.toThrow('changed');
    expect(service.currentIdentity()).toBeUndefined();
  });
  it('keeps table/resolve requests product-only, exact-tuple scoped and streamed-bound, with one nonce and no credential fallback', async () => {
    await signIn();
    fetchMock.mockClear();
    const context = service.productTableContext(connection),
      signal = new AbortController().signal;
    const body = JSON.stringify({
      ...connection,
      operation: {
        object: { namespace: 'main', name: 'B' },
        maxRows: 1,
        maxBytes: 1024,
      },
    });
    fetchMock.mockResolvedValueOnce(reply({ closed: 'bytes' }));
    const result = await context.request(
      'table/read',
      body,
      signal,
      'a'.repeat(32),
    );
    expect(new TextDecoder().decode(result)).toBe('{"closed":"bytes"}');
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(profile.accessApiOrigin + '/v0/datatug/access/table/read');
    expect(options.headers).toEqual({
      Authorization: 'Bearer pd1_' + 'A'.repeat(43),
      'Content-Type': 'application/json',
      'X-DataTug-Result-Nonce': 'a'.repeat(32),
    });
    expect(options.credentials).toBe('omit');
    expect(options.redirect).toBe('error');
    expect(options.cache).toBe('no-store');
    fetchMock.mockClear();
    await expect(
      context.request(
        'table/read',
        body.replace('P1', 'other'),
        signal,
        'a'.repeat(32),
      ),
    ).rejects.toThrow();
    await expect(context.request('table/read', body, signal)).rejects.toThrow();
    await expect(
      context.request(
        'resolve',
        JSON.stringify({ ...connection, extra: true }),
        signal,
      ),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(reply({}, 403));
    await expect(
      context.request('table/read', body, signal, 'a'.repeat(32)),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).not.toContain('/agent/');
    service.clear();
    expect(context.current()).toBe(false);
    await expect(
      context.request('resolve', JSON.stringify(connection), signal),
    ).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
