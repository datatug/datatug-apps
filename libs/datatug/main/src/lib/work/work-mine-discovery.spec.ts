import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import {
  ISneatUserState,
  SneatAuthStateService,
  SneatUserService,
} from '@sneat/auth-core';
import { BehaviorSubject, Subject, of } from 'rxjs';
import {
  DatatugUserService,
  IDatatugUserState,
} from '../services/base/datatug-user-service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { TeamsApiService, TeamProject } from '../teams/teams-api.service';
import { WorkApiService } from './work-api.service';
import { WorkPageComponent } from './work-page.component';
import { workPageFixture } from './work.spec-helper';

const actorState = () =>
  ({
    status: 'authenticated',
    loadingPhase: 'ready',
    user: { uid: 'actor' },
    userRecordStatus: 'ready',
    record: {
      title: 'Actor',
      spaces: {
        team: { title: 'Team', type: 'team' },
        home: { title: 'Home', type: 'family' },
      },
    },
  }) as unknown as ISneatUserState;
const indexState = () =>
  ({
    ...actorState(),
    record: {
      ...actorState().record,
      datatug: {
        stores: {
          firestore: {
            type: 'firestore',
            title: 'Cloud',
            projects: {
              key: { title: 'Direct', spaceID: 'owner', projectID: 'direct' },
            },
          },
        },
      },
    },
  }) as IDatatugUserState;

describe('My Work authorized project discovery', () => {
  let users: BehaviorSubject<ISneatUserState>;
  let index: BehaviorSubject<IDatatugUserState>;
  let auth: BehaviorSubject<{ status: string; user: { uid: string } | null }>;
  let teamProjects: ReturnType<typeof vi.fn>;
  let list: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    users = new BehaviorSubject(actorState());
    index = new BehaviorSubject(indexState());
    auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'actor' },
    } as { status: string; user: { uid: string } | null });
    teamProjects = vi.fn(() => of({ projects: [] }));
    list = vi
      .fn()
      .mockResolvedValue({ ...workPageFixture(), items: [], members: [] });
    const route = {
      paramMap: of(convertToParamMap({})),
      queryParamMap: of(convertToParamMap({})),
      snapshot: {
        data: { myWork: true },
        queryParamMap: convertToParamMap({}),
      },
      pathFromRoot: [],
    };
    TestBed.configureTestingModule({
      imports: [WorkPageComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: route },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: SneatUserService, useValue: { userState: users } },
        { provide: DatatugUserService, useValue: { datatugUserState: index } },
        { provide: TeamsApiService, useValue: { teamProjects } },
        { provide: WorkApiService, useValue: { list } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of(undefined) },
        },
      ],
    });
  });
  it('deduplicates exact authorized references and never loads content from access-required entries', async () => {
    teamProjects.mockReturnValueOnce(
      of({
        projects: [
          {
            ref: {
              storeId: 'firestore',
              spaceID: 'owner',
              projectId: 'direct',
            },
            title: 'Duplicate',
          },
          {
            ref: {
              storeId: 'firestore',
              spaceID: 'derived',
              projectId: 'inherited',
            },
            title: 'Derived',
          },
          {
            ref: {
              storeId: 'firestore',
              spaceID: 'no_access',
              projectId: 'listed',
            },
            title: 'List only',
            accessRequired: true,
          },
        ],
      }),
    );
    const fixture = TestBed.createComponent(WorkPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.loading()).toBe(false),
    );
    expect(teamProjects).toHaveBeenCalledWith('actor', 'team');
    expect(teamProjects).toHaveBeenCalledTimes(1);
    expect(list.mock.calls.map((call) => call[0])).toEqual([
      { spaceID: 'owner', projectID: 'direct' },
      { spaceID: 'derived', projectID: 'inherited' },
    ]);
    expect(fixture.componentInstance.covered()).toBe(2);
  });
  it('drops a pending discovery response during account synchronization and retains no prior data', async () => {
    const old = new Subject<{ projects: readonly TeamProject[] }>();
    teamProjects.mockReturnValueOnce(old);
    const fixture = TestBed.createComponent(WorkPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    auth.next({ status: 'authenticating', user: { uid: 'actor' } });
    users.next({
      ...actorState(),
      status: 'authenticating',
      loadingPhase: 'getting-token',
    });
    await fixture.whenStable();
    old.next({
      projects: [
        {
          ref: { storeId: 'firestore', spaceID: 'old', projectId: 'old' },
          title: 'Old account',
        },
      ],
    });
    await fixture.whenStable();
    expect(list).not.toHaveBeenCalled();
    expect(fixture.componentInstance.rows()).toEqual([]);
  });
  it('shows unsupported Cloud Work distinctly and never discovers raw documents as fallback', async () => {
    list.mockRejectedValueOnce({ status: 501 });
    const fixture = TestBed.createComponent(WorkPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.loading()).toBe(false),
    );
    expect(fixture.componentInstance.partial().join(' ')).toContain(
      'Work is not supported for this Cloud project yet',
    );
    expect(fixture.componentInstance.covered()).toBe(0);
    expect(fixture.componentInstance.rows()).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
