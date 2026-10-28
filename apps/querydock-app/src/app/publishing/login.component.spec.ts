import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { describe, it, expect, vi, beforeEach } from 'vitest';
const sdk = vi.hoisted(() => ({
  auth: {
    currentUser: null as unknown,
    authStateReady: vi.fn(async () => undefined),
  },
  popup: vi.fn(),
  token: vi.fn(async () => 'token'),
}));
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  initializeAuth: vi.fn(() => sdk.auth),
  browserLocalPersistence: {},
  browserPopupRedirectResolver: {},
  onAuthStateChanged: vi.fn(),
  signOut: vi.fn(async () => undefined),
  signInWithPopup: sdk.popup,
  GoogleAuthProvider: class {},
  GithubAuthProvider: class {},
  FacebookAuthProvider: class {},
  OAuthProvider: class {
    constructor(readonly providerId: string) {}
  },
}));
import { QueryDockLoginComponent } from './login.component';
async function mounted() {
  const dismiss = vi.fn(async () => true);
  await TestBed.configureTestingModule({
    imports: [QueryDockLoginComponent],
    providers: [
      provideZonelessChangeDetection(),
      { provide: ModalController, useValue: { dismiss } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(QueryDockLoginComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, component: fixture.componentInstance, dismiss };
}
beforeEach(() => {
  history.replaceState({}, '', '/');
  sdk.auth.currentUser = null;
  sdk.popup.mockReset();
  sdk.token.mockClear();
});
describe('lazy Firebase-only login presentation', () => {
  it('renders real provider buttons without automatic popup/token/login action', async () => {
    const { component, fixture } = await mounted();
    expect(component.ready()).toBe(true);
    expect(sdk.popup).not.toHaveBeenCalled();
    expect(sdk.token).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelectorAll(
        'sneat-auth-provider-buttons ion-item',
      ),
    ).toHaveLength(5);
  });
  it('fresh provider selection calls loaded SDK immediately; busy blocks duplicate clicks', async () => {
    sdk.popup.mockReturnValue(new Promise(() => undefined));
    const { component } = await mounted();
    component.select('google.com');
    expect(sdk.popup).toHaveBeenCalledOnce();
    expect(component.busy()).toBe('google.com');
    component.select('github.com');
    expect(sdk.popup).toHaveBeenCalledOnce();
  });
  it('rechecks a changed URL on the fresh provider click and current-account action', async () => {
    const { component, dismiss } = await mounted();
    history.replaceState({}, '', '/?private=query#s=pending');
    component.select('google.com');
    sdk.auth.currentUser = { uid: 'owner', isAnonymous: false };
    await component.useCurrent();
    expect(sdk.popup).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    expect(component.error()).toContain('Sign-in paused');
    expect(location.search + location.hash).toBe('?private=query#s=pending');
  });
  it('popup cancellation produces feedback and no token/dismissal', async () => {
    sdk.popup.mockRejectedValue({ code: 'auth/popup-closed-by-user' });
    const { component, fixture, dismiss } = await mounted();
    component.select('google.com');
    await fixture.whenStable();
    expect(component.error()).toContain('Sign-in cancelled');
    expect(component.busy()).toBeUndefined();
    expect(dismiss).not.toHaveBeenCalled();
    expect(sdk.token).not.toHaveBeenCalled();
  });
  it('closing the modal fences a late popup success and preserves cancellation', async () => {
    let finish!: (value: unknown) => void;
    sdk.popup.mockReturnValue(
      new Promise((yes) => {
        finish = yes;
      }),
    );
    const { component, fixture, dismiss } = await mounted();
    let settled = false;
    component.onPopupStarted = (pending) => {
      void pending.then(() => {
        settled = true;
      });
    };
    component.select('google.com');
    await component.cancel();
    expect(settled).toBe(false);
    const user = { uid: 'owner', isAnonymous: false, getIdToken: sdk.token };
    sdk.auth.currentUser = user;
    finish({ user });
    await fixture.whenStable();
    expect(settled).toBe(true);
    expect(dismiss).toHaveBeenCalledExactlyOnceWith(null, 'cancel');
    expect(sdk.token).not.toHaveBeenCalled();
  });
});

it('checks anonymous/captured-user authority both before and after getIdToken', async () => {
  const { publicationSession } = await import('./firebase-session');
  let resolve!: (value: string) => void;
  const token = vi.fn(
    () =>
      new Promise<string>((yes) => {
        resolve = yes;
      }),
  );
  const user = { uid: 'owner', isAnonymous: false, getIdToken: token };
  sdk.auth.currentUser = user;
  const session = publicationSession(user as import('firebase/auth').User);
  const pending = session.token();
  user.isAnonymous = true;
  resolve('must-not-escape');
  await expect(pending).rejects.toThrow(/anonymous/);
  await expect(session.token()).rejects.toThrow(/anonymous/);
  expect(token).toHaveBeenCalledOnce();
});
