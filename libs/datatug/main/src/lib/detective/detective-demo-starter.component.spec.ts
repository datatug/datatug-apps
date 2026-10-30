import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, NEVER, Subject, of, throwError } from 'rxjs';
import { DetectiveClientService } from './detective-client.service';
import {
  DetectiveDemoStarterComponent,
  demoStarterErrorMessage,
  isSignedInForDemo,
} from './detective-demo-starter.component';

describe('DetectiveDemoStarterComponent', () => {
  let fixture: ComponentFixture<DetectiveDemoStarterComponent>;
  let authState: BehaviorSubject<{ status: string; user?: { uid: string } }>;
  let router: { navigateByUrl: ReturnType<typeof vi.fn> };
  let privateDemo: { storeId: string; spaceID: string; projectId: string };
  let client: { demoProject: ReturnType<typeof vi.fn> };
  let auth: { authState: unknown; signInWith: ReturnType<typeof vi.fn> };
  const start = () =>
    (
      fixture.componentInstance as unknown as { start(): Promise<void> }
    ).start();
  const errorText = () =>
    (fixture.componentInstance as unknown as { error(): string }).error();

  beforeEach(async () => {
    authState = new BehaviorSubject({ status: 'notAuthenticated' });
    privateDemo = {
      storeId: 'firestore',
      spaceID: 'private-space',
      projectId: 'private-project',
    };
    router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
    client = { demoProject: vi.fn(() => of(privateDemo)) };
    auth = {
      authState: authState.asObservable(),
      signInWith: vi.fn(async () =>
        authState.next({ status: 'authenticated', user: { uid: 'user-1' } }),
      ),
    };
    await TestBed.configureTestingModule({
      imports: [DetectiveDemoStarterComponent],
      providers: [
        { provide: SneatAuthStateService, useValue: auth },
        { provide: DetectiveClientService, useValue: client },
        { provide: Router, useValue: router },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(DetectiveDemoStarterComponent);
  });

  it.each([['new-board', 'boards/new'], ['new-meaning', 'meanings/new-entity']])('opens %s in the returned private project', async (destination, path) => {
    fixture.componentRef.setInput('destination', destination);
    const opened = vi.fn();
    fixture.componentInstance.opened.subscribe(opened);
    fixture.detectChanges();
    await start();
    expect(router.navigateByUrl).toHaveBeenCalledWith(`/space/private-space/store/firestore/project/private-project/${path}?environment=demo`);
    expect(opened).toHaveBeenCalledOnce();
  });

  it('does not create or navigate after cancellation while sign-in is pending', async () => {
    let finish!: () => void;
    auth.signInWith.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    fixture.detectChanges();
    const pending = start();
    fixture.componentInstance.cancel();
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    finish();
    await pending;
    expect(client.demoProject).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it.each(['cancel', 'destroy'])('unsubscribes and does not navigate after %s during project creation', async (action) => {
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    const response = new Subject<typeof privateDemo>();
    client.demoProject.mockReturnValue(response);
    fixture.detectChanges();
    const pending = start();
    expect(response.observed).toBe(true);
    if (action === 'cancel') fixture.componentInstance.cancel(); else fixture.destroy();
    expect(response.observed).toBe(false);
    response.next(privateDemo);
    await pending;
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('signs in, creates a private demo, and opens its Sessions destination', async () => {
    fixture.componentRef.setInput('destination', 'sessions');
    fixture.detectChanges();
    await (
      fixture.componentInstance as unknown as { start(): Promise<void> }
    ).start();

    expect(client.demoProject).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalledWith(
      '/space/private-space/store/firestore/project/private-project/sessions',
    );
  });

  it('keeps the existing Detective destination for incident authoring', async () => {
    fixture.componentRef.setInput('destination', 'detective');
    fixture.detectChanges();
    await (
      fixture.componentInstance as unknown as { start(): Promise<void> }
    ).start();

    expect(router.navigateByUrl).toHaveBeenCalledWith(
      '/space/private-space/store/firestore/project/private-project/detective',
    );
  });

  it('shows a demo-specific message, not the editor wording, when the server answers 409', async () => {
    client.demoProject.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'conflict' } },
          }),
      ),
    );
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    fixture.detectChanges();
    await start();

    expect(errorText()).toBe(
      'Your private Detective demo could not be opened. Try again; if it keeps failing, contact support.',
    );
    expect(errorText()).not.toContain('definition changed');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(
      demoStarterErrorMessage(new HttpErrorResponse({ status: 403 })),
    ).not.toContain('could not be opened');
  });

  it('treats an anonymous session as signed out and signs in before creating the demo', async () => {
    authState.next({
      status: 'authenticated',
      user: { uid: 'anon-1', isAnonymous: true },
    } as never);
    fixture.componentRef.setInput('destination', 'detective');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'Sign in to start Detective demo',
    );
    await start();

    expect(auth.signInWith).toHaveBeenCalledWith('google.com');
    expect(client.demoProject).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalled();
  });

  it('does not sign in again for a real signed-in account and says so on the button', async () => {
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'Open private Detective demo',
    );
    await start();
    expect(auth.signInWith).not.toHaveBeenCalled();
    expect(client.demoProject).toHaveBeenCalledOnce();
  });

  it('waits for the token before calling the server (an authenticating user is not ready)', () => {
    expect(
      isSignedInForDemo({ status: 'authenticating', user: { uid: 'u' } }),
    ).toBe(false);
    expect(
      isSignedInForDemo({ status: 'authenticated', user: { uid: 'u' } }),
    ).toBe(true);
    expect(isSignedInForDemo(undefined)).toBe(false);
  });

  it('shows words, not a library code, when the popup is closed or blocked', async () => {
    auth.signInWith.mockRejectedValueOnce({
      code: 'auth/popup-closed-by-user',
    });
    fixture.detectChanges();
    await start();
    expect(errorText()).toBe(
      'Sign-in was cancelled. Try again to start the demo.',
    );
    expect(client.demoProject).not.toHaveBeenCalled();
    expect(demoStarterErrorMessage({ code: 'auth/popup-blocked' })).toContain(
      'Allow pop-ups',
    );
  });

  it('reports a hanging server request instead of spinning forever, and can be retried', async () => {
    vi.useFakeTimers();
    try {
      authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
      client.demoProject.mockReturnValueOnce(NEVER);
      fixture.detectChanges();
      const pending = start();
      await vi.advanceTimersByTimeAsync(31000);
      await pending;
      expect(errorText()).toContain('took too long');
      const busy = (
        fixture.componentInstance as unknown as { busy(): boolean }
      ).busy();
      expect(busy).toBe(false);
      await start();
      expect(router.navigateByUrl).toHaveBeenCalledOnce();
      // The retry reuses the operation id so the server creates one demo, not two.
      expect(client.demoProject.mock.calls[0][1]).toBe(
        client.demoProject.mock.calls[1][1],
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects a server reply that is not a shared project reference', async () => {
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    client.demoProject.mockReturnValueOnce(
      of({ storeId: 'firestore', projectId: 'x' }),
    );
    fixture.detectChanges();
    await start();
    expect(errorText()).toContain('invalid demo project reference');
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('treats a cancelled navigation (null) like a refused one', async () => {
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    router.navigateByUrl.mockResolvedValueOnce(null);
    fixture.detectChanges();
    await start();
    expect(errorText()).toContain('could not be opened');
  });

  it('says so when the created project cannot be opened', async () => {
    authState.next({ status: 'authenticated', user: { uid: 'user-1' } });
    router.navigateByUrl.mockResolvedValueOnce(false);
    fixture.detectChanges();
    await start();
    expect(errorText()).toContain('could not be opened');
  });
});
