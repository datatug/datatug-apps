import { Subject } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { NavigationStart, provideRouter, Router } from '@angular/router';
import { ProductAuthCallbackComponent } from './product-auth-callback.component';
import { ControlledProductSessionService } from './controlled-product-session.service';
import {
  CONTROLLED_ACCESS_CONFIG,
  controlledConfig,
  PRODUCT_CLIENT,
  PRODUCT_FAMILY,
  PRODUCT_SCOPES,
} from './controlled-access-config';
import { beginProductAuthorization } from './product-authorization';
import {
  connection,
  profile,
  requiredFixture,
} from './controlled-access.spec-helper';
const path = '/space/S1/store/firestore/project/P1/access?connectionId=C1';
describe('private product callback consumer', () => {
  let session: ControlledProductSessionService;
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal('location', { origin: 'https://datatug.app' });
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    sessionStorage.clear();
    TestBed.configureTestingModule({
      imports: [ProductAuthCallbackComponent],
      providers: [
        provideRouter([]),
        ControlledProductSessionService,
        { provide: CONTROLLED_ACCESS_CONFIG, useValue: profile },
      ],
    });
    session = TestBed.inject(ControlledProductSessionService);
  });
  afterEach(() => {
    session.clear();
    delete window.__datatugTakeProductAuthorization;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  it('consumes the scrubbed callback through real PKCE/session code and only replaces back to the scoped page', async () => {
    const url = new URL(
      await beginProductAuthorization(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
        connection,
        path,
        sessionStorage,
        crypto,
        Date.now(),
      ),
    );
    window.__datatugTakeProductAuthorization = () => ({
      code: 'synthetic-code',
      state: requiredFixture(
        url.searchParams.get('state'),
        'authorization state',
      ),
    });
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            credential_family: PRODUCT_FAMILY,
            access_token: 'pd1_' + 'A'.repeat(43),
            token_type: 'Bearer',
            expires_in: 120,
            scope: PRODUCT_SCOPES.join(' '),
            aud: PRODUCT_CLIENT,
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            credential_family: PRODUCT_FAMILY,
            firebase_project: profile.firebaseProject,
            sub: 'product-subject',
            aud: PRODUCT_CLIENT,
            client_id: PRODUCT_CLIENT,
            product: 'datatug',
            scope: PRODUCT_SCOPES.join(' '),
            scopes: [...PRODUCT_SCOPES],
          }),
        ),
      );
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(path, {
      replaceUrl: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(window.__datatugTakeProductAuthorization).toBeUndefined();
    expect(session.currentIdentity()?.subject).toBe('product-subject');
  });
  async function handoff(subject = 'product-subject') {
    const url = new URL(
      await beginProductAuthorization(
        requiredFixture(controlledConfig(profile), 'controlled profile'),
        connection,
        path,
        sessionStorage,
        crypto,
        Date.now(),
      ),
    );
    window.__datatugTakeProductAuthorization = () => ({
      code: 'synthetic-code',
      state: requiredFixture(
        url.searchParams.get('state'),
        'authorization state',
      ),
    });
    return {
      credential_family: PRODUCT_FAMILY,
      firebase_project: profile.firebaseProject,
      sub: subject,
      aud: PRODUCT_CLIENT,
      client_id: PRODUCT_CLIENT,
      product: 'datatug',
      scope: PRODUCT_SCOPES.join(' '),
      scopes: [...PRODUCT_SCOPES],
    };
  }
  const tokenResponse = () =>
    new Response(
      JSON.stringify({
        credential_family: PRODUCT_FAMILY,
        access_token: 'pd1_' + 'A'.repeat(43),
        token_type: 'Bearer',
        expires_in: 120,
        scope: PRODUCT_SCOPES.join(' '),
        aud: PRODUCT_CLIENT,
      }),
    );
  it.each(['destroy', 'leave'])(
    'cancels its owned exchange on %s and cannot admit or navigate after a late userinfo response',
    async (boundary) => {
      const info = await handoff();
      let resolveInfo!: (response: Response) => void;
      fetchMock.mockResolvedValueOnce(tokenResponse()).mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveInfo = resolve;
          }),
      );
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigateByUrl')
        .mockResolvedValue(true);
      const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
      fixture.detectChanges();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const settled = fixture.whenStable();
      if (boundary === 'destroy') fixture.destroy();
      else fixture.componentInstance.ionViewWillLeave();
      resolveInfo(new Response(JSON.stringify(info)));
      await settled;
      expect(session.currentIdentity()).toBeUndefined();
      expect(navigate).not.toHaveBeenCalled();
    },
  );
  it('cancels on successor NavigationStart before destruction and does not dispatch userinfo after a held token resolves', async () => {
    await handoff();
    let resolveToken!: (response: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveToken = resolve;
        }),
    );
    const events = new Subject<NavigationStart>();
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'events', 'get').mockReturnValue(events);
    const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    events.next(new NavigationStart(1, '/elsewhere'));
    resolveToken(tokenResponse());
    await fixture.whenStable();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(session.currentIdentity()).toBeUndefined();
    expect(navigate).not.toHaveBeenCalled();
  });
  it('an old callback rejection, leave and destruction cannot clear a newer admitted attempt', async () => {
    const oldInfo = await handoff('old-subject');
    let resolveOld!: (response: Response) => void;
    fetchMock.mockResolvedValueOnce(tokenResponse()).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveOld = resolve;
        }),
    );
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const oldFixture = TestBed.createComponent(ProductAuthCallbackComponent);
    oldFixture.detectChanges();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const newInfo = await handoff('new-subject');
    fetchMock
      .mockResolvedValueOnce(tokenResponse())
      .mockResolvedValueOnce(new Response(JSON.stringify(newInfo)));
    const nextFixture = TestBed.createComponent(ProductAuthCallbackComponent);
    nextFixture.detectChanges();
    await vi.waitFor(() =>
      expect(session.currentIdentity()?.subject).toBe('new-subject'),
    );
    resolveOld(new Response(JSON.stringify(oldInfo)));
    await nextFixture.whenStable();
    oldFixture.componentInstance.ionViewWillLeave();
    oldFixture.destroy();
    expect(session.currentIdentity()?.subject).toBe('new-subject');
    expect(navigate).toHaveBeenCalledExactlyOnceWith(path, {
      replaceUrl: true,
    });
  });
  it('shows unavailable with an absent private profile and never exchanges even a syntactically valid handoff', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ProductAuthCallbackComponent],
      providers: [provideRouter([])],
    });
    window.__datatugTakeProductAuthorization = () => ({
      code: 'synthetic-code',
      state: 'synthetic-state',
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('unavailable here');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
  it('does not use a valid legacy SSO browser binding as product MODE/state or fall back to its exchange', async () => {
    sessionStorage.setItem(
      'sneat.sso.browser-binding.v1',
      'synthetic-legacy-binding',
    );
    sessionStorage.setItem(
      'sneat.sso.login-return-to.v1',
      '/space/S1/store/firestore/project/P1/access',
    );
    window.__datatugTakeProductAuthorization = () => ({
      code: 'synthetic-code',
      state: 'synthetic-state',
    });
    const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(session.currentIdentity()).toBeUndefined();
    expect(sessionStorage.getItem('sneat.sso.browser-binding.v1')).toBe(
      'synthetic-legacy-binding',
    );
  });
  it('never falls into legacy SSO exchange or a mutation when handoff is missing or state has already been consumed', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    const fixture = TestBed.createComponent(ProductAuthCallbackComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Nothing was submitted',
    );
  });
});
