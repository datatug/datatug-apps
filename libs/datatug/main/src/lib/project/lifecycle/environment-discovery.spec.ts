import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { firstValueFrom, of, throwError } from 'rxjs';
import { ProjectEnvironmentStateService } from '../../services/project/project-environment-state.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectItemVisibilityService } from './project-item-visibility.service';

it.each([
  {storeId: 'http-localhost:8989', projectId: 'p', projectApi: 'local' as const, branch: 'main'},
  {storeId: 'github.com', projectId: 'repo@owner@datatug', projectApi: 'cloud' as const, branch: 'main'},
  {storeId: 'firestore', projectId: 'p', spaceID: 'space'},
])('projects verified environment archives for active lists while retaining complete state and restore: %j', async ref => {
  const native = ref.storeId === 'http-localhost:8989';
  const scope = {storeId: native ? 'local' : ref.storeId, projectId: ref.projectId, projectApi: ref.projectApi, branch: ref.branch, spaceID: ref.spaceID, authorityId: 'owner', ...(native ? {resolvedBranch: ref.branch} : {})};
  const response = {contract: 'environment-state/1', scope, scopeBinding: 'a'.repeat(64), revision: 'revision', environments: [{id: 'dev', title: 'Development'}, {id: 'retained', title: 'Production'}], savedOrder: ['retained', 'dev'], order: ['retained', 'dev'], needsRepair: false, capabilities: {canReadOrder: true, canWriteOrder: true, canCreateEnvironment: true}};
  let archived = new Set([JSON.stringify(['environment', 'retained'])]);
  const overlay = vi.fn(() => of(archived));
  const active = vi.fn(() => of(response.environments.filter(item => !archived.has(JSON.stringify(['environment', item.id])))));
  TestBed.configureTestingModule({providers: [
    {provide: SneatAuthStateService, useValue: {authState: of({status: 'authenticated', user: {uid: 'owner'}})}},
    {provide: ProjectQueryApiService, useValue: {environmentState: () => of(response), environmentReference: () => scope, environments: active}},
    {provide: ProjectItemVisibilityService, useValue: {archived: overlay}},
  ]});
  const service = TestBed.inject(ProjectEnvironmentStateService), legacy = vi.fn(() => of([]));
  const view = await firstValueFrom(service.view(ref, legacy));
  expect(view.items.filter(item => !item.archived).map(item => item.id)).toEqual(['dev']);
  expect(view.state?.environments.map(item => item.id)).toEqual(['retained', 'dev']);
  expect(view.state?.environments[0]).not.toHaveProperty('archived');
  expect(view.state?.order).toEqual(['retained', 'dev']);
  expect(view.state?.revision).toBe('revision');
  if (native) {
    expect(active).toHaveBeenCalledExactlyOnceWith(ref);
    expect(overlay).not.toHaveBeenCalled();
  } else {
    expect(overlay).toHaveBeenCalledWith(ref, {required: true});
    expect(active).not.toHaveBeenCalled();
  }
  expect(legacy).not.toHaveBeenCalled();
  archived = new Set();
  const restored = await firstValueFrom(service.view(ref, legacy));
  expect(restored.items.filter(item => !item.archived).map(item => item.id)).toEqual(['retained', 'dev']);
  (native ? active : overlay).mockReturnValueOnce(throwError(() => ({status: 403})));
  await expect(firstValueFrom(service.view(ref, legacy))).rejects.toEqual({status: 403});
  expect(legacy).not.toHaveBeenCalled();
  expect((await firstValueFrom(service.read(ref))).environments.map(item => item.id)).toEqual(['retained', 'dev']);
});
