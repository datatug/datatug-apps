import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { firstValueFrom, filter, of } from 'rxjs';
import { ProjectMetadataSearchService } from './project-metadata-search.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { ProjectItemVisibilityService } from '../project/lifecycle/project-item-visibility.service';

it('does not discover tables beneath an archived GitHub model, including a model absent from manifest headers', async () => {
  const directory = vi.fn((_project: string, path: string) => of(({
    dbmodels: ['hidden', 'active'], 'dbmodels/active': ['main'], 'dbmodels/active/main/tables': ['Customer'], 'dbmodels/active/main/views': [],
  } as Record<string, string[]>)[path]?.map(name => ({name, type: 'dir'})) ?? []));
  TestBed.configureTestingModule({providers: [ProjectMetadataSearchService,
    {provide: SneatAuthStateService, useValue: {authState: of({status: 'authenticated', user: {uid: 'owner'}})}},
    {provide: ProjectService, useValue: {watchProjectSummary: () => of({id: 'p', title: 'Project', access: 'private', dbModels: []})}},
    {provide: QueriesService, useValue: {getQueriesFolder: () => of({id: '~'})}},
    {provide: GithubProjectReaderService, useValue: {listDirectory: directory}},
    {provide: ProjectItemVisibilityService, useValue: {archived: () => of(new Set([JSON.stringify(['data-model', 'hidden'])]))}},
  ]});
  const state = await firstValueFrom(TestBed.inject(ProjectMetadataSearchService).metadata({storeId: 'github.com', projectId: 'repo@owner@datatug'}).pipe(filter(state => !state.loading)));
  expect(state.items.filter(item => item.kind === 'table').map(item => item.id)).toEqual(['active/main/Customer']);
  expect(directory.mock.calls.some(call => call[1].startsWith('dbmodels/hidden'))).toBe(false);
});
