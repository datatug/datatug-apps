import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SNEAT_FIREBASE_AUTH } from '@sneat/core';
import { Auth, User } from 'firebase/auth';
import { DeviceConsentComponent } from './device-consent.component';

describe('local device consent', () => {
  const code = 'ABCD-EFGH';
  let user: User;
  let auth: {
    currentUser: User | null;
    app: { options: { projectId: string } };
    onAuthStateChanged: ReturnType<typeof vi.fn>;
  };
  let changeUser: (user: User | null) => void;
  let fetcher: ReturnType<typeof vi.fn>;
  const preview = () => ({
    user_code: code,
    client: { id: 'datatug-cli', name: 'DataTug CLI', product: 'datatug' },
    scopes: ['openid', 'datatug:projects:read'],
    expires_at: new Date(Date.now() + 60000).toISOString(),
  });
  beforeEach(async () => {
    user = {
      uid: 'owner',
      email: 'owner@example.test',
      isAnonymous: false,
      getIdToken: vi.fn().mockResolvedValue('native.header.signature'),
    } as unknown as User;
    auth = {
      currentUser: user,
      app: { options: { projectId: 'demo-datatug-access' } },
      onAuthStateChanged: vi.fn((callback: typeof changeUser) => {
        changeUser = callback;
        return vi.fn();
      }),
    };
    fetcher = vi
      .fn()
      .mockImplementation(async () => new Response(JSON.stringify(preview())));
    vi.stubGlobal('fetch', fetcher);
    await TestBed.configureTestingModule({
      imports: [DeviceConsentComponent],
      providers: [
        provideRouter([]),
        { provide: SNEAT_FIREBASE_AUTH, useValue: auth as unknown as Auth },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap({ user_code: code }) },
          },
        },
      ],
    }).compileComponents();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });
  const create = () => TestBed.createComponent(DeviceConsentComponent);

  it('renders the actual preview after async loading and sends only an explicit native-user decision', async () => {
    const fixture = create();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Enter the code');
    expect(fetcher).not.toHaveBeenCalled();
    let resolve!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r;
        }),
    );
    const loading = fixture.componentInstance.review();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('ion-spinner')).not.toBeNull();
    resolve(new Response(JSON.stringify(preview())));
    await loading;
    await fixture.whenStable(); // No manual detectChanges after the async write.
    expect(fixture.nativeElement.textContent).toContain('DataTug CLI');
    expect(fixture.nativeElement.textContent).toContain(
      'datatug:projects:read',
    );
    expect(fixture.nativeElement.textContent).toContain(code);
    expect(user.getIdToken).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockResolvedValueOnce(new Response('{"decision":"approve"}'));
    const approve = [
      ...fixture.nativeElement.querySelectorAll('ion-button'),
    ].find((button: Element) =>
      button.textContent?.includes('Approve sign-in'),
    );
    approve.click();
    await fixture.whenStable();
    expect(user.getIdToken).toHaveBeenCalledExactlyOnceWith(false);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/product-delegation/v1/oauth/device/decision',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer native.header.signature',
        },
        body: JSON.stringify({ user_code: code, decision: 'approve' }),
      }),
    );
    expect(fixture.nativeElement.textContent).toContain('Sign-in approved.');
    expect(fixture.nativeElement.textContent).not.toContain(
      'native.header.signature',
    );
    expect(fixture.nativeElement.querySelector('a').getAttribute('href')).toBe(
      '/',
    );
    await fixture.componentInstance.decide('approve');
    await fixture.componentInstance.review();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.error()).toContain('already sent');
  });

  it('aborts account changes before or during token retrieval, including switching back', async () => {
    const fixture = create();
    const component = fixture.componentInstance;
    await component.review();
    const other = { uid: 'other' } as User;
    auth.currentUser = other;
    await component.decide('approve');
    expect(user.getIdToken).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledOnce();
    auth.currentUser = user;
    await component.review();
    let resolve!: (token: string) => void;
    vi.mocked(user.getIdToken).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const deciding = component.decide('approve');
    await component.decide('approve');
    component.setCode('ZZZZ-ZZZZ');
    expect(component.code()).toBe(code);
    auth.currentUser = other;
    changeUser(other);
    auth.currentUser = user;
    changeUser(user);
    resolve('native.header.signature');
    await deciding;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(component.preview()).toBeNull();
    expect(component.outcome()).toBe('');
  });

  it('does not replay an uncertain deny and invalidates a decision after an account change', async () => {
    const component = create().componentInstance;
    await component.review();
    fetcher.mockRejectedValueOnce(new Error('private server body'));
    await component.decide('deny');
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
      user_code: code,
      decision: 'deny',
    });
    expect(component.error()).not.toContain('private server body');
    await component.review();
    await component.decide('deny');
    expect(fetcher).toHaveBeenCalledTimes(2);
    component.setCode('WXYZ-1234');
    fetcher.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...preview(), user_code: 'WXYZ-1234' })),
    );
    await component.review();
    fetcher.mockImplementationOnce(async () => {
      auth.currentUser = null;
      changeUser(null);
      return new Response('{}');
    });
    await component.decide('approve');
    expect(component.outcome()).toBe('');
    expect(component.error()).toContain('could not be confirmed');
  });

  it('fails closed on missing native identity, wrong realm, bad code, expired or malformed preview', async () => {
    const component = create().componentInstance;
    component.setCode('invalid');
    await component.review();
    expect(fetcher).not.toHaveBeenCalled();
    component.setCode(code);
    for (const current of [null, { ...user, isAnonymous: true } as User]) {
      auth.currentUser = current;
      await component.review();
      expect(component.preview()).toBeNull();
    }
    auth.currentUser = user;
    auth.app.options.projectId = 'production-project';
    await component.review();
    expect(fetcher).not.toHaveBeenCalled();
    auth.app.options.projectId = 'demo-datatug-access';
    for (const response of [
      new Response('', { status: 403 }),
      new Response('{'),
      new Response('x'.repeat(65537)),
      new Response(JSON.stringify({ ...preview(), user_code: 'OTHER' })),
      new Response(JSON.stringify({ ...preview(), expires_at: '2000-01-01' })),
      new Response(JSON.stringify({ ...preview(), scopes: [4] })),
    ]) {
      fetcher.mockResolvedValueOnce(response);
      await component.review();
      expect(component.preview()).toBeNull();
      expect(component.error()).toBeTruthy();
    }
  });

  it('withholds a delayed preview after identity changes or destruction', async () => {
    const fixture = create();
    let resolve!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const reviewing = fixture.componentInstance.review();
    await fixture.componentInstance.review();
    expect(fetcher).toHaveBeenCalledOnce();
    auth.currentUser = null;
    changeUser(null);
    resolve(new Response(JSON.stringify(preview())));
    await reviewing;
    expect(fixture.componentInstance.preview()).toBeNull();
    auth.currentUser = user;
    await fixture.componentInstance.review();
    let resolveToken!: (token: string) => void;
    vi.mocked(user.getIdToken).mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveToken = r;
        }),
    );
    const deciding = fixture.componentInstance.decide('approve');
    fixture.destroy();
    resolveToken('native.header.signature');
    await deciding;
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('confirms deny only with a matching server acknowledgment and never exposes failed responses', async () => {
    const component = create().componentInstance;
    await component.review();
    fetcher.mockResolvedValueOnce(new Response('{"decision":"deny"}'));
    await component.decide('deny');
    expect(component.outcome()).toBe('Sign-in denied.');
    for (const [code, response] of [
      ['WXYZ-1234', new Response('{"decision":"deny"}')],
      ['ABCD-1234', new Response('{"private":"server data"}', { status: 403 })],
      ['WXYZ-EFGH', new Response('{')],
    ] as const) {
      component.setCode(code);
      fetcher.mockResolvedValueOnce(
        new Response(JSON.stringify({ ...preview(), user_code: code })),
      );
      await component.review();
      fetcher.mockResolvedValueOnce(response);
      await component.decide('approve');
      expect(component.outcome()).toBe('');
      expect(component.error()).toContain('could not be confirmed');
      expect(component.error()).not.toContain('server data');
    }
  });
});
