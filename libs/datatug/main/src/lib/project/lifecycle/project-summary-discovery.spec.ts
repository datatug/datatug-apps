import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { PrivateTokenStoreService } from '@sneat/auth-core';
import { of, Subject, firstValueFrom } from 'rxjs';
import { IProjectSummary } from '../../models/definition/project';
import { ProjectService } from '../../services/project/project.service';
import { ProjectEnvironmentStateService } from '../../services/project/project-environment-state.service';
import { DatatugStoreServiceFactory } from '../../services/repo/datatug-store-service-factory.service';
import { DatatugApiService } from '../../services/base/datatug-api.service';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';
import { ProjectItemVisibilityService } from './project-item-visibility.service';
import { activeProjectSummaryItems, annotateProjectSummaryDiscovery } from './project-summary-discovery';

it('keeps complete schemas and explicit model references while projecting verified active headers', () => {
  const model = {id: 'retained', schemas: [{id: 'main', tables: [{name: 'Table', columns: [{name: 'ID'}]}]}]};
  const summary: IProjectSummary = {id: 'p', title: 'Project', access: 'private', dbModels: [model, {id: 'active'}]};
  const annotated = annotateProjectSummaryDiscovery(summary, new Set([JSON.stringify(['data-model', 'retained'])]), 'ready');
  expect(activeProjectSummaryItems(annotated, annotated.dbModels).map(item => item.id)).toEqual(['active']);
  expect((annotated.dbModels?.find(item => item.id === 'retained') as typeof model).schemas).toBe(model.schemas);
  expect(summary.dbModels?.[0]).toBe(model);
  expect(model).not.toHaveProperty('archived');
  for (const state of ['pending', 'unavailable'] as const) {
    const unverified = annotateProjectSummaryDiscovery(summary, undefined, state);
    expect(activeProjectSummaryItems(unverified, unverified.dbModels)).toEqual([]);
    expect(unverified.dbModels?.[0]).toBe(model);
    expect(unverified.dbModels?.[0]).not.toHaveProperty('archived');
  }
});

it('keeps a raw GitHub summary readable while discovery fails, then refreshes active headers on retry', async () => {
  const ref = {storeId: 'github.com', projectId: 'repo@owner@datatug', branch: 'main'};
  const model = {id: 'legacy', schemas: [{id: 'main', tables: [{name: 'Customer'}]}]};
  const raw: IProjectSummary = {id: 'p', title: 'Project', access: 'private', dbModels: [model, {id: 'active'}], environments: [{id: 'dev'}]};
  const visibility = new Subject<ReadonlySet<string>>();
  const archived = vi.fn(() => visibility.asObservable());
  TestBed.configureTestingModule({providers: [ProjectService, provideMockErrorLogger(),
    {provide: HttpClient, useValue: {}}, {provide: PrivateTokenStoreService, useValue: {}}, {provide: DatatugApiService, useValue: {}},
    {provide: DatatugStoreServiceFactory, useValue: {getDatatugStoreService: () => ({getProjectSummary: () => of(raw)})}},
    {provide: ProjectEnvironmentStateService, useValue: {watchResult: () => of({status: 'ready', view: {items: raw.environments}})}},
    {provide: ProjectItemVisibilityService, useValue: {archived}},
  ]});
  const service = TestBed.inject(ProjectService);
  const received: (IProjectSummary | undefined)[] = [];
  const request = service.watchProjectSummary(ref).subscribe(summary => received.push(summary));
  expect(received.at(-1)?.archiveDiscoveryStatus).toBe('pending');
  expect(activeProjectSummaryItems(received.at(-1), received.at(-1)?.dbModels)).toEqual([]);
  visibility.error(new Error('Overlay unavailable'));
  const unavailable = received.at(-1);
  expect(unavailable?.archiveDiscoveryStatus).toBe('unavailable');
  expect(unavailable?.dbModels?.[0]).toBe(model);
  expect(unavailable?.dbModels?.[0]).not.toHaveProperty('archived');
  expect(await firstValueFrom(service.getSummary(ref, true))).toBe(raw);
  request.unsubscribe();
  archived.mockReturnValueOnce(of(new Set([JSON.stringify(['data-model', 'legacy'])])));
  const retry = service.watchProjectSummary(ref).subscribe(summary => received.push(summary));
  const ready = received.at(-1);
  expect(ready?.archiveDiscoveryStatus).toBe('ready');
  expect(activeProjectSummaryItems(ready, ready?.dbModels).map(item => item.id)).toEqual(['active']);
  expect((ready?.dbModels?.[0] as typeof model).schemas).toBe(model.schemas);
  retry.unsubscribe();
});
