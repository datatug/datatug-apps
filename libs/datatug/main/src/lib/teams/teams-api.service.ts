import { Injectable, inject } from '@angular/core';
import { IProjectRef } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';

export interface TeamProject {
  readonly ref: IProjectRef;
  readonly title: string;
}

@Injectable({ providedIn: 'root' })
export class TeamsApiService {
  private readonly api = inject(DatatugApiService);

  teamProjects(teamID: string) {
    return this.api.post<{ readonly projects: readonly TeamProject[] }>(
      'datatug/teams/team_projects',
      { teamID },
    );
  }

  projectTeams(projectRef: IProjectRef) {
    return this.api.post<{ readonly teamIDs: readonly string[] }>(
      'datatug/teams/project_teams',
      { projectRef },
    );
  }
}
