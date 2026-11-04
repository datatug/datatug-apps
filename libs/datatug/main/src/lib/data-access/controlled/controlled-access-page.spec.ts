import {
  authorityBinding,
  authoritySource,
  authorityGrant,
} from './table.spec-helper';
import { decodeCurrentTableAuthority } from './table-authority';
import { sha256Hex } from '../../project/new-project/sha256-hex';
import { tableCommand } from './table-envelope';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject } from 'rxjs';
import { DataAccessPageComponent } from '../data-access-page.component';
import { DataAccessApiService } from '../data-access-api.service';
import { DatatugApiService } from '../../services/base/datatug-api.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import {
  accessProtectionFixture,
  accessGrantFixture,
} from '../data-access.spec-helper';
import {
  CONTROLLED_ACCESS_CONFIG,
  controlledConfig,
  PRODUCT_CLIENT,
  PRODUCT_FAMILY,
  PRODUCT_SCOPES,
} from './controlled-access-config';
import { ControlledProductSessionService } from './controlled-product-session.service';
import { beginProductAuthorization } from './product-authorization';
import {
  connection,
  profile,
  requiredFixture,
} from './controlled-access.spec-helper';

const returnPath =
  '/space/S1/store/firestore/project/P1/access?connectionId=C1';
describe('controlled Access page through the real scoped API and transport', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let catalog: ReturnType<typeof vi.fn>;
  let ordinary: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let session: ControlledProductSessionService;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  const response = (value: unknown) => new Response(JSON.stringify(value));
  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'https://datatug.app' });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.clear();
    params = new BehaviorSubject(
      convertToParamMap({
        spaceId: 'S1',
        storeId: 'firestore',
        projectId: 'P1',
      }),
    );
    query = new BehaviorSubject(convertToParamMap({ connectionId: 'C1' }));
    ordinary = { get: vi.fn(), post: vi.fn() };
    catalog = vi.fn(() => {
      throw new Error('No implicit Firebase catalogue is permitted.');
    });
    TestBed.configureTestingModule({
      imports: [DataAccessPageComponent],
      providers: [
        provideRouter([]),
        DataAccessApiService,
        ControlledProductSessionService,
        { provide: CONTROLLED_ACCESS_CONFIG, useValue: profile },
        {
          provide: ActivatedRoute,
          useValue: {
            pathFromRoot: [{ paramMap: params }],
            paramMap: params,
            queryParamMap: query,
            snapshot: { queryParamMap: query.value, data: {} },
          },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({
              status: 'authenticated',
              user: { uid: 'unrelated-global-user' },
            }),
          },
        },
        { provide: DatatugApiService, useValue: ordinary },
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: catalog },
        },
      ],
    });
    session = TestBed.inject(ControlledProductSessionService);
  });
  afterEach(() => {
    session.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function authorize() {
    const url = new URL(
      await beginProductAuthorization(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
        connection,
        returnPath,
        sessionStorage,
        crypto,
        Date.now(),
      ),
    );
    fetchMock.mockResolvedValueOnce(
      response({
        credential_family: PRODUCT_FAMILY,
        access_token: 'pd1_' + 'A'.repeat(43),
        token_type: 'Bearer',
        expires_in: 120,
        scope: PRODUCT_SCOPES.join(' '),
        aud: PRODUCT_CLIENT,
      }),
    );
    fetchMock.mockResolvedValueOnce(
      response({
        credential_family: PRODUCT_FAMILY,
        firebase_project: profile.firebaseProject,
        sub: 'product-subject',
        aud: PRODUCT_CLIENT,
        client_id: PRODUCT_CLIENT,
        product: 'datatug',
        scope: PRODUCT_SCOPES.join(' '),
        scopes: [...PRODUCT_SCOPES],
      }),
    );
    await session.ownCallback().complete({
      code: 'synthetic-code',
      state: requiredFixture(
        url.searchParams.get('state'),
        'authorization state',
      ),
    });
    fetchMock.mockClear();
  }
  function accessResponses() {
    const protection = accessProtectionFixture();
    const grant = accessGrantFixture();
    fetchMock.mockResolvedValueOnce(
      response({
        ...protection,
        connection: { ...protection.connection, space: 'S1' },
        catalogConnectionId: 'C1',
      }),
    );
    fetchMock.mockResolvedValueOnce(
      response({
        grants: [
          {
            ...grant,
            grant: {
              ...grant.grant,
              subject: {
                realm: profile.firebaseProject,
                kind: 'user',
                id: 'product-subject',
              },
            },
          },
        ],
        serverTime: protection.serverTime,
      }),
    );
  }
  it('renders explicit product/native entry without any catalogue, access or global-identity read before product authorization', async () => {
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Product sign-in');
    expect(fixture.nativeElement.textContent).toContain('Native review');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(catalog).not.toHaveBeenCalled();
    expect(ordinary.get).not.toHaveBeenCalled();
  });
  it('reads the exact connection with product headers and own subject, never auto-submits, and clears on leaving', async () => {
    await authorize();
    accessResponses();
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      fetchMock.mock.calls.map((call) => new URL(call[0]).pathname),
    ).toEqual(['/v0/datatug/access/protection', '/v0/datatug/access/requests']);
    expect(
      new URL(fetchMock.mock.calls[0][0]).searchParams.get('connectionId'),
    ).toBe('C1');
    expect(
      fetchMock.mock.calls.every((call) =>
        call[1].headers.Authorization.startsWith('Bearer pd1_'),
      ),
    ).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('product-subject');
    expect(fixture.nativeElement.textContent).toContain('Request access');
    expect(catalog).not.toHaveBeenCalled();
    expect(ordinary.get).not.toHaveBeenCalled();
    expect(ordinary.post).not.toHaveBeenCalled();
    fixture.componentInstance.ionViewWillLeave();
    await fixture.whenStable();
    expect(session.currentIdentity()).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('Product sign-in');
  });
  it('refuses a connection outside the configured tuple without falling back to unrelated global Firebase identity', async () => {
    query.next(convertToParamMap({ connectionId: 'foreign' }));
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(catalog).not.toHaveBeenCalled();
    expect(ordinary.get).not.toHaveBeenCalled();
  });
  it('rejects a product response claiming native configure/approve authority', async () => {
    await authorize();
    const value = accessProtectionFixture();
    fetchMock.mockResolvedValueOnce(
      response({
        ...value,
        connection: { ...value.connection, space: 'S1' },
        catalogConnectionId: 'C1',
        canConfigure: true,
      }),
    );
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[role=alert]')?.textContent,
    ).toContain('Could not complete this access action');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ordinary.get).not.toHaveBeenCalled();
  });
  it('reads an explicitly selected table through the real product transport, fresh authority, and rendered page; leaving purges bytes without Agent/global fallback', async () => {
    await authorize();
    const binding = {
      ...authorityBinding,
      subject: { ...authorityBinding.subject, id: 'product-subject' },
      operation: {
        object: { namespace: 'main', name: 'B' },
        maxRows: 20,
        maxBytes: 65536,
      },
    };
    const authority = await authoritySource(binding),
      settings = accessProtectionFixture();
    authority.grants.push(
      authorityGrant(
        'B-approved',
        authority.connection.id,
        'B',
        binding.subject,
      ),
    );
    fetchMock.mockResolvedValueOnce(
      response({
        ...settings,
        connection: authority.connection,
        protection: {
          ...settings.protection,
          id: authority.connection.id,
          readPosture: 'exact-v1',
        },
        catalogConnectionId: 'C1',
      }),
    );
    fetchMock.mockResolvedValueOnce(
      response({ grants: [], serverTime: authority.serverTime }),
    );
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Table preview');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Save access settings',
    );
    const payload = {
      columns: ['name'],
      rows: [['authorized B']],
      preview: { returnedRows: 1, hasMore: false, complete: true },
    };
    const digest = (
      await decodeCurrentTableAuthority(
        new TextEncoder().encode(JSON.stringify(authority)),
        binding,
      )
    ).digest;
    fetchMock.mockImplementationOnce(
      async (_url: string, init: RequestInit) => {
        const headers = init.headers as Record<string, string>,
          nonce = headers['X-DataTug-Result-Nonce'];
        expect(nonce).toMatch(/^[0-9a-f]{32}$/);
        expect(init.body).toBe(tableCommand(binding));
        return response({
          payload,
          lease: {
            version: 2,
            subject: binding.subject,
            connection: authority.connection,
            grantSetDigest: digest,
            nonce,
            requestSHA256: await sha256Hex(tableCommand(binding)),
            payloadSHA256: await sha256Hex(JSON.stringify(payload)),
            serverTime: '2026-11-03T18:00:00Z',
            expiresAt: '2026-11-03T18:01:00Z',
            profile: 'table-recordset/1',
            operation: binding.operation,
          },
        });
      },
    );
    fetchMock.mockResolvedValueOnce(response(authority));
    fixture.componentInstance['tableForm'].setValue({
      namespace: 'main',
      name: 'B',
    });
    await fixture.componentInstance['previewTable']();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        'table[aria-label="Authorized table preview"]',
      )?.textContent,
    ).toContain('authorized B');
    expect(
      fetchMock.mock.calls.slice(-2).map((call) => new URL(call[0]).pathname),
    ).toEqual(['/v0/datatug/access/table/read', '/v0/datatug/access/resolve']);
    expect(
      fetchMock.mock.calls
        .slice(-2)
        .every(
          (call) =>
            call[1].credentials === 'omit' &&
            call[1].redirect === 'error' &&
            call[1].cache === 'no-store',
        ),
    ).toBe(true);
    fixture.componentInstance.ionViewWillLeave();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('authorized B');
    expect(ordinary.get).not.toHaveBeenCalled();
    expect(ordinary.post).not.toHaveBeenCalled();
    expect(catalog).not.toHaveBeenCalled();
  });
});
