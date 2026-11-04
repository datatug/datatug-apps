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
describe('ControlledProductSessionService', () => {
  let service: ControlledProductSessionService;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'https://datatug.app' });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        ControlledProductSessionService,
        { provide: CONTROLLED_ACCESS_CONFIG, useValue: profile },
      ],
    });
    service = TestBed.inject(ControlledProductSessionService);
  });
  afterEach(() => {
    service.clear();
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
