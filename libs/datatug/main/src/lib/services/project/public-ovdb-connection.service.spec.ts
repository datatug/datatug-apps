import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import { ProjectQueryApiService } from './project-query-api.service';
import { PublicOvdbConnectionService, PublicOvdbConnectionState } from './public-ovdb-connection.service';

describe('native public OVDB connection scope validation', () => {
  const ref = {storeId: 'http-localhost:8989', projectId: 'project', branch: 'main', projectApi: 'local' as const};
  const state: PublicOvdbConnectionState = {contract: 'public-ovdb-connection-state/1', scope: {storeId: 'local', projectId: 'project', branch: 'main', projectApi: 'local', authorityId: 'authority'}, scopeBinding: 'a'.repeat(64), revision: 'r1', environmentId: 'dev', databaseId: 'music', connectionId: 'music-public', canAdd: true};
  const read = vi.fn(), write = vi.fn();
  beforeEach(() => {
    read.mockReset().mockReturnValue(of(state)); write.mockReset().mockReturnValue(of({}));
    TestBed.configureTestingModule({providers: [{provide: ProjectQueryApiService, useValue: {
      publicOvdbConnectionState: read, environmentReference: () => ({storeId: 'local', projectId: 'project', branch: 'main', projectApi: 'local'}), environmentOperation: write,
    }}]});
  });
  it('reads and creates through the exact native scope with no source URL in the request', async () => {
    const service = TestBed.inject(PublicOvdbConnectionService);
    expect(await firstValueFrom(service.read(ref, 'dev', 'music', 'music-public'))).toEqual(state);
    const request = {scope: state.scope, ifRevision: 'r1', operationId: `${state.scopeBinding}.12345678-1234-4123-8123-123456789abc`, environmentId: 'dev', databaseId: 'music'};
    await firstValueFrom(service.create(ref, request)); await firstValueFrom(service.status(ref, request));
    expect(write.mock.calls).toEqual([[ref, 'connections/create_public_ovdb', request], [ref, 'environments/operation_status', {scope: state.scope, operationId: request.operationId}]]);
  });
  it.each([
    {...state, environmentId: 'prod'}, {...state, databaseId: 'other'}, {...state, connectionId: 'other'},
    {...state, scope: {...state.scope, branch: 'other'}}, {...state, scope: {...state.scope, authorityId: ''}},
    {...state, scopeBinding: 'unknown'}, {...state, canAdd: undefined},
  ])('rejects unverified identity or capability metadata', async invalid => {
    read.mockReturnValue(of(invalid));
    await expect(firstValueFrom(TestBed.inject(PublicOvdbConnectionService).read(ref, 'dev', 'music', 'music-public'))).rejects.toThrow('could not be verified');
  });
  it('never fabricates a GitHub writer', async () => {
    const service = TestBed.inject(PublicOvdbConnectionService);
    await expect(firstValueFrom(service.read({storeId: 'github.com', projectId: 'repo@owner@folder'}, 'dev', 'music', 'music-public'))).rejects.toThrow('local DataTug agent');
    expect(read).not.toHaveBeenCalled();
  });
});
