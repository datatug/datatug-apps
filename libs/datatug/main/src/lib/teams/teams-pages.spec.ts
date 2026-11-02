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
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SneatUserService, useValue: { userState: user } },
        { provide: TeamsApiService, useValue: { teamProjects, projectTeams } },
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
    expect(projectTeams).toHaveBeenCalledWith({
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
});
