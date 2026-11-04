import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { ProjectForkDialogComponent } from './project-fork-dialog.component';
import { ProjectForkReadService } from './project-fork-read.service';
import { GithubOAuthService } from '../../services/repo/github/github-oauth.service';

describe('native GitHub project fork flow', () => {
  const router = {
    url: '/project/source',
    navigateByUrl: vi.fn(async (url: string) => Boolean(url)),
  };
  const dismiss = vi.fn<
      (data?: unknown, role?: string, id?: string) => Promise<boolean>
    >(async () => true),
    verify = vi.fn(async (): Promise<void> => undefined);
  const signIn = vi.fn(async () => 'test-token');
  beforeEach(() => {
    vi.clearAllMocks();
    router.url = '/project/source';
    verify.mockResolvedValue(undefined);
    signIn.mockResolvedValue('test-token');
    TestBed.configureTestingModule({
      imports: [ProjectForkDialogComponent],
      providers: [
        { provide: Router, useValue: router },
        { provide: ModalController, useValue: { dismiss } },
        { provide: ProjectForkReadService, useValue: { verify } },
        { provide: GithubOAuthService, useValue: { signIn } },
      ],
    }).overrideComponent(ProjectForkDialogComponent, {
      set: { template: '', imports: [] },
    });
  });
  function component(
    projectId = 'repo@upstream@projects/reporting@feature/reports',
  ) {
    const c = TestBed.createComponent(
      ProjectForkDialogComponent,
    ).componentInstance;
    c.projectRef = { storeId: 'github.com', projectId };
    c.ngOnInit();
    c.owner = 'my-account';
    return c;
  }
  it('links to GitHub native fork, verifies it, and opens the same project folder and ref', async () => {
    const c = component();
    expect(c.forkHref()).toBe('https://github.com/upstream/repo/fork');
    await c.openFork();
    expect(verify).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalledWith(
      expect.stringContaining('/my-account/repo/projects/reporting'),
    );
    expect(
      new URL(
        router.navigateByUrl.mock.calls[0][0],
        'https://datatug.app',
      ).searchParams.get('ref'),
    ).toBe('feature/reports');
    expect(dismiss).toHaveBeenCalledWith(
      undefined,
      'opened',
      'project-fork-dialog',
    );
  });
  it('supports repository-root projects without an object-copy API', async () => {
    const c = component('private@upstream@');
    await c.openFork();
    expect(c.forkHref()).toBe('https://github.com/upstream/private/fork');
    expect(router.navigateByUrl).toHaveBeenCalledWith(
      '/project/github.com/my-account/private',
    );
  });
  it('refuses the original repository and unverified forks', async () => {
    const c = component();
    c.owner = 'upstream';
    await c.openFork();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(c.error()).toContain('different from the original');
    c.owner = 'my-account';
    verify.mockRejectedValueOnce(new Error('not found'));
    await c.openFork();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(c.error()).toContain('could not verify');
  });
  it('does not navigate after switching projects', async () => {
    const c = component();
    router.url = '/home';
    await c.openFork();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
  it('does not navigate after canceling a pending verification', async () => {
    let done!: () => void;
    verify.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          done = resolve;
        }),
    );
    const c = component();
    const pending = c.openFork();
    await c.cancel();
    done();
    await pending;
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
  it('does not begin verification after the parent scope changes before effects run', async () => {
    const c = component();
    c.scopeCurrent = () => false;
    await c.openFork();
    await c.connectGithub();
    expect(verify).not.toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
  it.each(['scope', 'external-dismiss'] as const)(
    'ignores delayed verification after %s while Ionic keeps the child alive',
    async (invalidation) => {
      let complete!: () => void;
      verify.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            complete = resolve;
          }),
      );
      const c = component();
      let current = true;
      c.scopeCurrent = () => current;
      const destroyed = vi.spyOn(c, 'ngOnDestroy');
      const pending = c.openFork();
      if (invalidation === 'scope') current = false;
      await dismiss(undefined, 'scope-changed', 'project-fork-dialog');
      if (invalidation === 'external-dismiss') {
        const modal = document.createElement('ion-modal');
        modal.id = 'project-fork-dialog';
        document.body.appendChild(modal);
        modal.dispatchEvent(
          new CustomEvent('ionModalWillDismiss', { bubbles: true }),
        );
        modal.remove();
      }
      complete();
      await pending;
      expect(destroyed).not.toHaveBeenCalled();
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(dismiss).toHaveBeenCalledExactlyOnceWith(
        undefined,
        'scope-changed',
        'project-fork-dialog',
      );
    },
  );
  it('does not invalidate verification when a different modal is dismissed', async () => {
    const c = component();
    const modal = document.createElement('ion-modal');
    modal.id = 'another-dialog';
    document.body.appendChild(modal);
    modal.dispatchEvent(
      new CustomEvent('ionModalWillDismiss', { bubbles: true }),
    );
    modal.remove();
    await c.openFork();
    expect(router.navigateByUrl).toHaveBeenCalledOnce();
  });
  it('discards a late GitHub sign-in notice after its parent scope changes', async () => {
    let complete!: (value: string) => void;
    signIn.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          complete = resolve;
        }),
    );
    const c = component();
    let current = true;
    c.scopeCurrent = () => current;
    const pending = c.connectGithub();
    current = false;
    complete('token');
    await pending;
    expect(c.notice()).toBe('');
    expect(verify).not.toHaveBeenCalled();
  });
  it('allows connecting GitHub for a private fork without starting a provider write', async () => {
    const c = component('private@upstream@');
    c.error.set('Fork unavailable');
    await c.connectGithub();
    expect(signIn).toHaveBeenCalledOnce();
    expect(c.notice()).toContain('GitHub connected');
    expect(c.error()).toBe('');
    expect(verify).not.toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
});
