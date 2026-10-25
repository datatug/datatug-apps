import {
  Component,
  viewChild,
  provideZonelessChangeDetection,
  signal,
  AfterViewInit,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { BehaviorSubject } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import { CheckSummaryApiService } from './check-summary-api.service';
import {
  checkSummaryFragment,
  CHECK_SUMMARY_RETENTION_MS,
  type CheckSummary,
} from './check-summary-contract';
import {
  CheckSummaryLinkComponent,
  clearPendingCheckSummaryOnSignOut,
  PENDING_CHECK_SUMMARY_KEY,
} from './check-summary-link.component';
import fixture from './testdata/check-summary-v1.json';

const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'project' };
const overview = '/space/space/store/firestore/project/project/overview';
const link = { environment: 'demo', summaryId: fixture.response.summaryId };
const fragment = checkSummaryFragment(link, ref);
const signedIn = {
  status: 'authenticated',
  user: { uid: 'reader', isAnonymous: false },
} as unknown as ISneatAuthState;
const signedOut = { status: 'notAuthenticated' } as ISneatAuthState;
const project = signal<IProjectRef | undefined>(ref);
@Component({
  imports: [CheckSummaryLinkComponent],
  template: `<sneat-datatug-check-summary-link [projectRef]="ref()" />`,
})
class Overview implements AfterViewInit {
  readonly ref = project;
  private readonly panel = viewChild(CheckSummaryLinkComponent);
  ngAfterViewInit() {
    this.panel()?.enterView();
  }
}
@Component({ template: 'Login' })
class Login {}
@Component({ template: 'Existing project Checks' })
class Checks {}
interface PendingRead {
  readonly signal: AbortSignal;
  readonly resolve: (summary: CheckSummary) => void;
  readonly reject: (reason: unknown) => void;
}
const asSummary = (changes: Partial<CheckSummary> = {}): CheckSummary => {
  const createdAt = new Date(Date.now() - 1000).toISOString();
  return {
    ...fixture.response,
    createdAt,
    executedAt: createdAt,
    expiresAt: new Date(
      Date.parse(createdAt) + CHECK_SUMMARY_RETENTION_MS,
    ).toISOString(),
    ...changes,
  } as CheckSummary;
};
const content = (harness: RouterTestingHarness) =>
  (harness.routeNativeElement?.textContent || '').replace(/\s+/g, ' ');
async function settle(harness: RouterTestingHarness) {
  await Promise.resolve();
  await Promise.resolve();
  await harness.fixture.whenStable();
}
function button(harness: RouterTestingHarness, label: string): HTMLElement {
  const result = [
    ...(harness.routeNativeElement?.querySelectorAll('ion-button') || []),
  ].find((element) => element.textContent?.includes(label));
  if (!result) throw new Error('Missing button ' + label);
  return result as HTMLElement;
}
describe('Check summary link lifecycle', () => {
  let auth: BehaviorSubject<ISneatAuthState | undefined>;
  let pending: PendingRead[];
  let read: ReturnType<typeof vi.fn>;
  async function open(
    url = overview + '#' + fragment,
    state: ISneatAuthState | undefined = signedIn,
  ) {
    auth = new BehaviorSubject<ISneatAuthState | undefined>(state);
    pending = [];
    read = vi.fn(
      (_ref: IProjectRef, _link: unknown, signal: AbortSignal) =>
        new Promise<CheckSummary>((resolve, reject) =>
          pending.push({ signal, resolve, reject }),
        ),
    );
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([
          {
            path: 'space/:s/store/:st/project/:p/overview',
            component: Overview,
          },
          { path: 'space/:s/store/:st/project/:p/checks', component: Checks },
          {
            path: 'space/:s/store/:st/project/:p/checks/:checkId',
            component: Checks,
          },
          { path: 'login', component: Login },
        ]),
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: CheckSummaryApiService, useValue: { read } },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url);
    await settle(harness);
    return harness;
  }
  beforeEach(() => project.set(ref));
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('renders asynchronous reported results zonelessly, with actual expiry, escaped data and existing Check navigation', async () => {
    const harness = await open();
    expect(content(harness)).toContain('Checking current summary access');
    expect(read).toHaveBeenCalledExactlyOnceWith(
      ref,
      link,
      expect.any(AbortSignal),
    );
    pending[0].resolve(asSummary());
    await settle(harness);
    // No manual detectChanges after the deferred API result.
    expect(content(harness)).toContain('Client-reported summary');
    expect(content(harness)).toContain('not server-attested evidence');
    expect(content(harness)).toContain('shipping-request-received');
    expect(content(harness)).toContain('completed · pass');
    expect(content(harness)).toContain('Expires');
    expect(content(harness)).toContain('seven-day retention');
    expect(
      harness.routeNativeElement?.querySelector(
        'ion-card > ion-item-divider[color="light"]',
      ),
    ).toBeTruthy();
    expect(
      harness.routeNativeElement?.querySelector('ion-card ion-card'),
    ).toBeNull();
    const anchor = harness.routeNativeElement?.querySelector(
      'a',
    ) as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe(
      '/space/space/store/firestore/project/project/checks/shipping-request-received',
    );
    anchor.click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe(
      '/space/space/store/firestore/project/project/checks/shipping-request-received',
    );
    expect(pending[0].signal.aborted).toBe(true);
  });
  it('has no summary panel or API request without a link', async () => {
    const harness = await open(overview);
    expect(content(harness)).toBe('');
    expect(read).not.toHaveBeenCalled();
  });
  it('waits for scope and authentication; invalid/foreign links never read', async () => {
    project.set(undefined);
    const harness = await open();
    expect(content(harness)).toContain('Checking this link');
    expect(read).not.toHaveBeenCalled();
    project.set(ref);
    auth.next({ status: 'authenticating' } as ISneatAuthState);
    await settle(harness);
    expect(read).not.toHaveBeenCalled();
    auth.next(signedIn);
    await settle(harness);
    expect(read).toHaveBeenCalledOnce();
    project.set({ ...ref, storeId: 'github' });
    await settle(harness);
    expect(pending[0].signal.aborted).toBe(true);
    expect(content(harness)).toContain(
      "This Check summary link can't be opened",
    );
    await harness.navigateByUrl(overview + '#check-summary=malicious');
    await settle(harness);
    expect(read).toHaveBeenCalledOnce();
  });
  it('shows no data to anonymous visitors and keeps only a tab-local validated sign-in return', async () => {
    const harness = await open(undefined, signedOut);
    expect(content(harness)).toContain('Sign in to open this Check summary');
    expect(read).not.toHaveBeenCalled();
    button(harness, 'Sign in to open').click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe(
      '/login?returnTo=' + encodeURIComponent(overview),
    );
    expect(TestBed.inject(Router).url).not.toContain('check-summary');
    expect(
      JSON.parse(sessionStorage.getItem(PENDING_CHECK_SUMMARY_KEY) || '{}'),
    ).toMatchObject({ path: overview, fragment });
    auth.next(signedIn);
    await harness.navigateByUrl(overview);
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe(overview + '#' + fragment);
    expect(sessionStorage.getItem(PENDING_CHECK_SUMMARY_KEY)).toBeNull();
    expect(read).toHaveBeenCalledOnce();
  });
  it.each([
    ['foreign path', { path: '/foreign', fragment, createdAt: Date.now() }],
    ['expired return', { path: overview, fragment, createdAt: 0 }],
    [
      'future return',
      { path: overview, fragment, createdAt: Date.now() + 1000000 },
    ],
    [
      'malicious fragment',
      { path: overview, fragment: 'check-summary=bad', createdAt: Date.now() },
    ],
    [
      'unrelated fragment',
      { path: overview, fragment: 'token=secret', createdAt: Date.now() },
    ],
    [
      'non-string fragment',
      { path: overview, fragment: 1, createdAt: Date.now() },
    ],
    ['invalid date', { path: overview, fragment, createdAt: 'bad' }],
  ])('drops a pending %s safely', async (_name, value) => {
    sessionStorage.setItem(PENDING_CHECK_SUMMARY_KEY, JSON.stringify(value));
    await open(overview);
    expect(TestBed.inject(Router).url).toBe(overview);
    expect(sessionStorage.getItem(PENDING_CHECK_SUMMARY_KEY)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
  it('drops unreadable storage and still signs in if storage writes fail', async () => {
    sessionStorage.setItem(PENDING_CHECK_SUMMARY_KEY, '{invalid');
    await open(overview);
    expect(read).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const harness = await open(undefined, signedOut);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    button(harness, 'Sign in to open').click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toContain('/login?returnTo=');
  });
  it('clears pending sign-in returns on sign-out from any page', () => {
    const state = new BehaviorSubject<ISneatAuthState | undefined>(signedIn);
    TestBed.configureTestingModule({
      providers: [
        { provide: SneatAuthStateService, useValue: { authState: state } },
      ],
    });
    TestBed.runInInjectionContext(clearPendingCheckSummaryOnSignOut);
    sessionStorage.setItem(PENDING_CHECK_SUMMARY_KEY, 'private');
    state.next({ status: 'authenticating' } as ISneatAuthState);
    expect(sessionStorage.getItem(PENDING_CHECK_SUMMARY_KEY)).toBe('private');
    state.next(signedOut);
    expect(sessionStorage.getItem(PENDING_CHECK_SUMMARY_KEY)).toBeNull();
  });
  it('cancels and hides old results on actor/scope/environment changes, ignoring a late response', async () => {
    const harness = await open();
    const first = pending[0];
    auth.next({
      ...signedIn,
      user: { ...signedIn.user, uid: 'another-reader' },
    } as ISneatAuthState);
    await settle(harness);
    expect(first.signal.aborted).toBe(true);
    first.resolve(asSummary());
    await settle(harness);
    expect(content(harness)).not.toContain('shipping-request-received');
    expect(pending).toHaveLength(2);
    pending[1].resolve(asSummary());
    await settle(harness);
    expect(content(harness)).toContain('shipping-request-received');
    project.set({ ...ref, spaceID: 'other-space' });
    await settle(harness);
    expect(pending[1].signal.aborted).toBe(true);
    expect(content(harness)).not.toContain('shipping-request-received');
    expect(read.mock.calls[2][0].spaceID).toBe('other-space');
    const secondLink = checkSummaryFragment(
      { ...link, environment: 'production' },
      project(),
    );
    await harness.navigateByUrl(overview + '#' + secondLink);
    await settle(harness);
    expect(pending[2].signal.aborted).toBe(true);
    expect(read.mock.calls[3][1].environment).toBe('production');
    auth.next(signedOut);
    await settle(harness);
    expect(pending[3].signal.aborted).toBe(true);
    expect(content(harness)).toContain('Sign in to open');
  });
  it.each([401, 403, 404, 410, 500])(
    'shows a constant safe state for HTTP %i without raw errors',
    async (status) => {
      const harness = await open();
      pending[0].reject({
        status,
        message: '<img src=x onerror=alert(1)> SQL password secret',
      });
      await settle(harness);
      expect(content(harness)).toContain('This Check summary is unavailable');
      expect(content(harness)).not.toMatch(/password|<img|SQL/u);
      expect(harness.routeNativeElement?.querySelector('img')).toBeNull();
    },
  );
  it('rechecks current access on focus, clears held content, and respects revocation', async () => {
    const harness = await open();
    pending[0].resolve(asSummary());
    await settle(harness);
    window.dispatchEvent(new Event('focus'));
    await settle(harness);
    expect(pending[0].signal.aborted).toBe(true);
    expect(content(harness)).not.toContain('shipping-request-received');
    pending[1].reject({ status: 403 });
    await settle(harness);
    expect(content(harness)).toContain('no longer have access');
    button(harness, 'Retry access check').click();
    await settle(harness);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('clears a background tab and rechecks when visible or when the same actor refreshes authentication', async () => {
    const harness = await open();
    pending[0].resolve(asSummary());
    await settle(harness);
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle(harness);
    expect(pending[0].signal.aborted).toBe(true);
    expect(content(harness)).not.toContain('shipping-request-received');
    expect(read).toHaveBeenCalledOnce();
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle(harness);
    expect(read).toHaveBeenCalledTimes(2);
    auth.next(signedIn);
    await settle(harness);
    expect(pending[1].signal.aborted).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
  });
  it('tolerates blocked site storage and an absent optional auth service', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('blocked');
      },
    });
    try {
      const harness = await open(undefined, signedOut);
      button(harness, 'Sign in to open').click();
      await settle(harness);
      expect(TestBed.inject(Router).url).toContain('/login?returnTo=');
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [provideZonelessChangeDetection()],
      });
      expect(() =>
        TestBed.runInInjectionContext(clearPendingCheckSummaryOnSignOut),
      ).not.toThrow();
    } finally {
      if (original) Object.defineProperty(window, 'sessionStorage', original);
    }
  });
  it('clears content at actual expiry and when the summary closes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const harness = await open();
    pending[0].resolve(
      asSummary({ expiresAt: new Date(Date.now() + 1000).toISOString() }),
    );
    await settle(harness);
    expect(content(harness)).toContain('shipping-request-received');
    vi.advanceTimersByTime(1000);
    await settle(harness);
    expect(content(harness)).not.toContain('shipping-request-received');
    expect(content(harness)).toContain('may have expired');
    button(harness, 'Close').click();
    await settle(harness);
    expect(TestBed.inject(Router).url).toBe(overview);
    expect(content(harness)).toBe('');
    expect(pending[0].signal.aborted).toBe(true);
  });
  it('escapes even an unexpected malicious display value supplied by a broken API implementation', async () => {
    const harness = await open();
    pending[0].resolve(
      asSummary({
        checks: [
          {
            ...fixture.response.checks[0],
            checkId: '<img src=x onerror=alert(1)>',
          },
        ] as CheckSummary['checks'],
      }),
    );
    await settle(harness);
    expect(content(harness)).toContain('<img src=x onerror=alert(1)>');
    expect(harness.routeNativeElement?.querySelector('img')).toBeNull();
  });
});
