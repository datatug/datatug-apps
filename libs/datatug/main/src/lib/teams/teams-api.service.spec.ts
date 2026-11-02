import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { TeamsApiService } from './teams-api.service';

describe('TeamsApiService', () => {
  it('binds every request to the captured actor and preserves the entire provider identity', () => {
    const post = vi.fn(() => of({}));
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: { post } }],
    });
    const service = TestBed.inject(TeamsApiService);
    const ref = {
      storeId: 'github.com',
      projectId: 'repository@owner@folder',
      projectApi: 'cloud' as const,
      branch: 'release/one',
    };
    service.teamProjects('actor-one', 'a').subscribe();
    service.projectTeams('actor-one', ref).subscribe();
    service.setProjectTeam('actor-one', ref, 'b', true).subscribe();
    expect(post.mock.calls).toEqual([
      [
        'datatug/teams/team_projects',
        { expectedActor: 'actor-one', teamID: 'a' },
      ],
      [
        'datatug/teams/project_teams',
        { expectedActor: 'actor-one', projectRef: ref },
      ],
      [
        'datatug/teams/set_project_team',
        {
          expectedActor: 'actor-one',
          projectRef: ref,
          teamID: 'b',
          linked: true,
        },
      ],
    ]);
  });
});
