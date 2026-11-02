import { Injectable, inject } from '@angular/core';
import { IProjectRef } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';

export interface TeamProject {
  readonly ref: IProjectRef;
  readonly title: string;
  readonly accessRequired?: boolean;
}

@Injectable({ providedIn: 'root' })
export class TeamsApiService {
  private readonly api = inject(DatatugApiService);

  teamProjects(expectedActor: string, teamID: string) {
    return this.api.post<{ readonly projects: readonly TeamProject[] }>(
      'datatug/teams/team_projects',
      { expectedActor, teamID },
    );
  }

  projectTeams(expectedActor: string, projectRef: IProjectRef) {
    return this.api.post<{
      readonly teamIDs: readonly string[];
      readonly manageableTeamIDs: readonly string[];
    }>('datatug/teams/project_teams', { expectedActor, projectRef });
  }
  setProjectTeam(
    expectedActor: string,
    projectRef: IProjectRef,
    teamID: string,
    linked: boolean,
  ) {
    return this.api.post<{ readonly teamID: string; readonly linked: boolean }>(
      'datatug/teams/set_project_team',
      { expectedActor, projectRef, teamID, linked },
    );
  }
}
