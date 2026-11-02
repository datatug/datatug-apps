import { By } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { ISneatUserState, SneatUserService } from '@sneat/auth-core';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { TeamsPageComponent } from './teams-page.component';
import { TeamPageComponent } from './team-page.component';
import { ProjectTeamsPageComponent } from './project-teams-page.component';
import { TeamProject, TeamsApiService } from './teams-api.service';
import { SpaceAccessApiService } from './space-access-api.service';

const signedIn = (
  uid = 'one',
  spaces = {
    a: { title: 'Analytics', type: 'team' },
    b: { title: 'Business', type: 'company' },
    home: { title: 'Household', type: 'family' },
  },
) =>
  ({
    status: 'authenticated',
    loadingPhase: 'ready',
    user: { uid },
    record: { title: uid, spaces },
    userRecordStatus: 'ready',
  }) as unknown as ISneatUserState;

describe('Teams pages', () => {
  let user: BehaviorSubject<ISneatUserState>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let teamProjects: ReturnType<typeof vi.fn>;
  let projectTeams: ReturnType<typeof vi.fn>;
  let setProjectTeam: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    user = new BehaviorSubject(signedIn());
    params = new BehaviorSubject(
      convertToParamMap({
        teamId: 'a',
        storeId: 'firestore',
        projectId: 'p',
        spaceId: 'owner_space',
      }),
    );
    teamProjects = vi.fn(() => new Subject());
    projectTeams = vi.fn(() => new Subject());
    setProjectTeam = vi.fn(() => new Subject());
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SneatUserService, useValue: { userState: user } },
        {
          provide: TeamsApiService,
          useValue: { teamProjects, projectTeams, setProjectTeam },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: of(convertToParamMap({})),
            snapshot: {
              paramMap: params.value,
              queryParamMap: convertToParamMap({}),
            },
          },
        },
      ],
    });
  });

  it.each(['admitted', 'blocked', 'suppressed'] as const)(
    'explicitly checks admission and only opens admitted projects (%s)',
    async (state) => {
      const response = new Subject<{ state: string }>();
      const admit = vi.fn(() => response);
      TestBed.configureTestingModule({
        providers: [{ provide: SpaceAccessApiService, useValue: { admit } }],
      });
      const project = {
        ref: { storeId: 'firestore', spaceID: 'owning', projectId: 'p' },
        title: 'Minimal project',
        accessRequired: true,
      };
      teamProjects.mockReturnValue(of({ projects: [project] }));
      const router = TestBed.inject(Router);
      const navigate = vi
        .spyOn(router, 'navigateByUrl')
        .mockResolvedValue(true);
      const fixture = TestBed.createComponent(TeamPageComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      const button = [
        ...fixture.nativeElement.querySelectorAll('ion-button'),
      ].find((node) =>
        (node as HTMLElement).textContent?.includes('Check access'),
      ) as HTMLElement;
      button.click();
      button.click();
      expect(admit).toHaveBeenCalledExactlyOnceWith('one', project.ref, 'a');
      response.next({ state });
      response.complete();
      await fixture.whenStable();
      expect(navigate).toHaveBeenCalledTimes(state === 'admitted' ? 1 : 0);
      if (state === 'suppressed')
        expect(fixture.nativeElement.textContent).toContain(
          'explicitly readmit',
        );
    },
  );

  it('never opens an old admission response after account synchronization starts', async () => {
    const response = new Subject<{ state: string }>();
    const admit = vi.fn(() => response);
    TestBed.configureTestingModule({
      providers: [{ provide: SpaceAccessApiService, useValue: { admit } }],
    });
    teamProjects.mockReturnValue(
      of({
        projects: [
          {
            ref: { storeId: 'firestore', spaceID: 'owning', projectId: 'p' },
            accessRequired: true,
          },
        ],
      }),
    );
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    (
      [...fixture.nativeElement.querySelectorAll('ion-button')].find((node) =>
        (node as HTMLElement).textContent?.includes('Check access'),
      ) as HTMLElement
    ).click();
    user.next({
      ...signedIn(),
      status: 'authenticating',
      loadingPhase: 'getting-token',
    });
    response.next({ state: 'admitted' });
    response.complete();
    await fixture.whenStable();
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).not.toContain('Check access');
  });

  it.each([
    ['teams', TeamsPageComponent],
    ['team projects', TeamPageComponent],
    ['project teams', ProjectTeamsPageComponent],
  ] as const)(
    'hides retained membership while account synchronization is pending on %s',
    async (_name, component) => {
      const fixture = TestBed.createComponent(component as Type<unknown>);
      fixture.detectChanges();
      await fixture.whenStable();
      const previousCalls =
        teamProjects.mock.calls.length + projectTeams.mock.calls.length;
      user.next({
        ...signedIn(),
        status: 'authenticating',
        loadingPhase: 'getting-token',
      });
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).not.toContain('Analytics');
      expect(fixture.nativeElement.textContent).toContain('Loading');
      user.next({ ...signedIn('two'), userRecordStatus: 'loading' });
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).not.toContain('Analytics');
      expect(
        teamProjects.mock.calls.length + projectTeams.mock.calls.length,
      ).toBe(previousCalls);
    },
  );

  it('renders only business teams after asynchronous membership arrives and clears on signout', async () => {
    user.next({
      status: 'authenticated',
      loadingPhase: 'ready',
      user: { uid: 'one' },
    } as unknown as ISneatUserState);
    const fixture = TestBed.createComponent(TeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Loading teams');
    user.next(signedIn());
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Analytics');
    expect(fixture.nativeElement.textContent).toContain('Business');
    expect(fixture.nativeElement.textContent).not.toContain('Household');
    user.next({
      status: 'notAuthenticated',
      user: null,
    } as unknown as ISneatUserState);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Sign in');
    expect(fixture.nativeElement.textContent).not.toContain('Analytics');
  });

  it('drops late responses from the previous account and supports retry', async () => {
    const old = new Subject<{ projects: readonly TeamProject[] }>();
    const current = new Subject<{ projects: readonly TeamProject[] }>();
    teamProjects.mockReturnValueOnce(old).mockReturnValueOnce(current);
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    user.next(signedIn('two'));
    old.next({
      projects: [
        {
          ref: { storeId: 'firestore', projectId: 'secret' },
          title: 'Old account secret',
        },
      ],
    });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Old account secret',
    );
    current.error(new Error('offline'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('could not be loaded');
    teamProjects.mockReturnValueOnce(of({ projects: [] }));
    (fixture.nativeElement.querySelector('ion-button') as HTMLElement).click();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('No projects');
  });

  it('reads the project from a cold route and displays the same project in multiple teams', async () => {
    const answer = new Subject<{ teamIDs: readonly string[] }>();
    projectTeams.mockReturnValueOnce(answer);
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(projectTeams).toHaveBeenCalledWith('one', {
      storeId: 'firestore',
      projectId: 'p',
      spaceID: 'owner_space',
    });
    answer.next({ teamIDs: ['a', 'b', 'home', 'inaccessible'] });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Analytics');
    expect(fixture.nativeElement.textContent).toContain('Business');
    expect(fixture.nativeElement.textContent).not.toContain('Household');
    user.next({
      status: 'notAuthenticated',
      user: null,
    } as unknown as ISneatUserState);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Analytics');
    expect(fixture.nativeElement.textContent).toContain('Sign in');
  });

  it('does not call the projects endpoint for a team outside the membership record', async () => {
    params.next(convertToParamMap({ teamId: 'home' }));
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(teamProjects).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('unavailable');
  });
  function renderedText(root: Element | ShadowRoot): string {
    return (
      (root.textContent ?? '') +
      Array.from(root.querySelectorAll('*'))
        .map((element) =>
          element.shadowRoot ? renderedText(element.shadowRoot) : '',
        )
        .join('')
    );
  }
  function action(root: HTMLElement, label: string): HTMLElement {
    const button = Array.from(
      root.querySelectorAll<HTMLElement>('ion-button'),
    ).find(
      (b) =>
        (b.getAttribute('aria-label') ??
          b.shadowRoot?.querySelector('button')?.getAttribute('aria-label')) ===
        label,
    );
    if (!button) throw new Error('Missing action: ' + label);
    return button;
  }

  it('links one project to two teams and removes one without replacing the other or its owning Space', async () => {
    projectTeams.mockReturnValueOnce(
      of({ teamIDs: [], manageableTeamIDs: ['a', 'b'] }),
    );
    setProjectTeam.mockImplementation(
      (_actor: string, _ref: unknown, teamID: string, linked: boolean) =>
        of({ teamID, linked }),
    );
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    action(root, 'Add team').click();
    await fixture.whenStable();
    action(root, 'Add Analytics').click();
    await fixture.whenStable();
    action(root, 'Add team').click();
    await fixture.whenStable();
    action(root, 'Add Business').click();
    await fixture.whenStable();
    expect(action(root, 'Remove from Analytics')).toBeTruthy();
    expect(action(root, 'Remove from Business')).toBeTruthy();
    action(root, 'Remove from Analytics').click();
    await fixture.whenStable();
    expect(root.querySelector('a[href="/team/a"]')).toBeNull();
    expect(action(root, 'Remove from Business')).toBeTruthy();
    expect(setProjectTeam.mock.calls).toEqual([
      [
        'one',
        { storeId: 'firestore', projectId: 'p', spaceID: 'owner_space' },
        'a',
        true,
      ],
      [
        'one',
        { storeId: 'firestore', projectId: 'p', spaceID: 'owner_space' },
        'b',
        true,
      ],
      [
        'one',
        { storeId: 'firestore', projectId: 'p', spaceID: 'owner_space' },
        'a',
        false,
      ],
    ]);
    expect(renderedText(root)).toContain('does not change who can access');
  });

  it('hides unlinked memberships until Add team and offers only manageable teams; Cancel writes nothing', async () => {
    const loaded = new Subject<{
      teamIDs: string[];
      manageableTeamIDs: string[];
    }>();
    projectTeams.mockReturnValueOnce(loaded);
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    loaded.next({ teamIDs: ['b'], manageableTeamIDs: ['a'] });
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(renderedText(root)).toContain('Business');
    expect(renderedText(root)).not.toContain('Analytics');
    action(root, 'Add team').click();
    await fixture.whenStable();
    expect(action(root, 'Add Analytics')).toBeTruthy();
    expect(
      root.querySelector('ion-list[aria-label="Available teams"]')?.textContent,
    ).not.toContain('Business');
    expect(renderedText(root)).not.toContain('Household');
    action(root, 'Cancel adding team').click();
    await fixture.whenStable();
    expect(renderedText(root)).not.toContain('Analytics');
    expect(setProjectTeam).not.toHaveBeenCalled();
  });

  it('keeps a failed add in the chooser for retry and closes it only after success', async () => {
    const loaded = new Subject<{
      teamIDs: string[];
      manageableTeamIDs: string[];
    }>();
    projectTeams.mockReturnValueOnce(loaded);
    const failed = new Subject<{ teamID: string; linked: boolean }>();
    setProjectTeam
      .mockReturnValueOnce(failed)
      .mockReturnValueOnce(of({ teamID: 'a', linked: true }));
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    loaded.next({ teamIDs: [], manageableTeamIDs: ['a'] });
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(renderedText(root)).toContain('No teams are linked');
    action(root, 'Add team').click();
    await fixture.whenStable();
    action(root, 'Add Analytics').click();
    failed.error(new Error('denied'));
    await fixture.whenStable();
    expect(renderedText(root)).toContain('Choose a team');
    expect(renderedText(root)).toContain('could not be saved');
    action(root, 'Add Analytics').click();
    await fixture.whenStable();
    expect(renderedText(root)).not.toContain('Choose a team');
    expect(action(root, 'Remove from Analytics')).toBeTruthy();
  });

  it('keeps the linked state after a denied save, disables duplicate requests and retries', async () => {
    projectTeams.mockReturnValueOnce(
      of({ teamIDs: ['a'], manageableTeamIDs: ['a'] }),
    );
    const denied = new Subject<{ teamID: string; linked: boolean }>();
    setProjectTeam
      .mockReturnValueOnce(denied)
      .mockReturnValueOnce(of({ teamID: 'a', linked: false }));
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    action(root, 'Remove from Analytics').click();
    action(root, 'Remove from Analytics').click();
    expect(setProjectTeam).toHaveBeenCalledTimes(1);
    denied.error(new Error('denied'));
    await fixture.whenStable();
    expect(action(root, 'Remove from Analytics')).toBeTruthy();
    expect(renderedText(root)).toContain('could not be saved');
    action(root, 'Remove from Analytics').click();
    await fixture.whenStable();
    expect(root.querySelector('a[href="/team/a"]')).toBeNull();
    expect(renderedText(root)).not.toContain('could not be saved');
  });

  it.each(['signout', 'pending', 'account', 'project'])(
    'ignores late mutations after %s changes',
    async (mode) => {
      projectTeams.mockReturnValue(
        of({ teamIDs: [], manageableTeamIDs: ['a'] }),
      );
      const old = new Subject<{ teamID: string; linked: boolean }>();
      setProjectTeam.mockReturnValueOnce(old);
      const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      action(root, 'Add team').click();
      await fixture.whenStable();
      action(root, 'Add Analytics').click();
      if (mode === 'signout')
        user.next({
          status: 'notAuthenticated',
          user: null,
        } as ISneatUserState);
      if (mode === 'pending')
        user.next({
          ...signedIn(),
          status: 'authenticating',
          loadingPhase: 'getting-token',
        });
      if (mode === 'account') user.next(signedIn('two'));
      if (mode === 'project')
        params.next(
          convertToParamMap({
            storeId: 'firestore',
            projectId: 'new',
            spaceId: 'new_owner',
          }),
        );
      await fixture.whenStable();
      old.next({ teamID: 'a', linked: true });
      old.error(new Error('old failure'));
      await fixture.whenStable();
      expect(renderedText(root)).not.toContain('could not be saved');
      expect(
        root.querySelector('[aria-label="Remove from Analytics"]'),
      ).toBeNull();
    },
  );

  it('explains unsupported local projects without reading or offering mutations', async () => {
    params.next(convertToParamMap({ storeId: 'local-agent', projectId: 'p' }));
    const fixture = TestBed.createComponent(ProjectTeamsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'provider cannot be organized',
    );
    expect(projectTeams).not.toHaveBeenCalled();
    expect(setProjectTeam).not.toHaveBeenCalled();
  });
  it('shows native list-only project metadata as access-required without a content navigation', async () => {
    const answer = new Subject<{ projects: readonly TeamProject[] }>();
    teamProjects.mockReturnValueOnce(answer);
    const fixture = TestBed.createComponent(TeamPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    answer.next({
      projects: [
        {
          ref: { storeId: 'firestore', spaceID: 'owning', projectId: 'listed' },
          title: 'Listed project',
          accessRequired: true,
        },
      ],
    });
    await fixture.whenStable();
    expect(renderedText(fixture.nativeElement)).toContain('Listed project');
    expect(renderedText(fixture.nativeElement)).toContain('Access required');
    const links = fixture.debugElement.queryAll(By.directive(RouterLink));
    expect(links).toHaveLength(1);
    expect(links[0].injector.get(RouterLink).urlTree).toBeNull();
    expect(projectTeams).not.toHaveBeenCalled();
    expect(setProjectTeam).not.toHaveBeenCalled();
  });
});
