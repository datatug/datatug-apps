import { inject, Injectable, InjectionToken } from '@angular/core';
import { openDB } from 'idb';
import { map, Observable, throwError } from 'rxjs';
import { IProjectRef, isLocalProjectRef, projectRefToString } from '../../core/project-context';
import { EnvironmentMutation, EnvironmentOperationResult, EnvironmentScope } from '../../models/definition/environment-state';
import { ProjectQueryApiService } from './project-query-api.service';

export interface PublicOvdbConnectionState {
  readonly contract: 'public-ovdb-connection-state/1';
  readonly scope: EnvironmentScope;
  readonly scopeBinding: string;
  readonly revision: string;
  readonly environmentId: string;
  readonly databaseId: string;
  readonly connectionId: string;
  readonly canAdd: boolean;
  readonly reason?: string;
}
export interface PublicOvdbConnectionWrite extends EnvironmentMutation {
  readonly environmentId: string;
  readonly databaseId: string;
}
export interface PublicOvdbConnectionResult extends Omit<EnvironmentOperationResult, 'kind'> {
  readonly kind: 'create-public-ovdb-connection';
  readonly environmentId: string;
  readonly databaseId: string;
  readonly connectionId: string;
}
export interface PendingPublicOvdbConnection {
  readonly identity: string;
  readonly request: PublicOvdbConnectionWrite;
  readonly connectionId: string;
}
export interface PublicOvdbConnectionRecoveryStore {
  read(key: string): Promise<PendingPublicOvdbConnection | undefined>;
  write(key: string, pending: PendingPublicOvdbConnection): Promise<void>;
  remove(key: string, operationId: string): Promise<void>;
}
export const PUBLIC_OVDB_CONNECTION_RECOVERY = new InjectionToken<PublicOvdbConnectionRecoveryStore>('Public OVDB connection recovery', {
  providedIn: 'root', factory: () => {
    const database = openDB('datatug-public-ovdb-connection-operations', 1, {upgrade: db => { db.createObjectStore('pending'); }});
    return {
      read: async key => (await database).get('pending', key),
      write: async (key, value) => {
        const tx = (await database).transaction('pending', 'readwrite');
        const old = await tx.store.get(key);
        if (old && JSON.stringify(old) !== JSON.stringify(value)) {
          tx.abort(); await tx.done.catch(() => undefined);
          throw new Error('Another connection operation is awaiting confirmation. Reopen Add connection to recover it.');
        }
        await tx.store.put(value, key); await tx.done;
      },
      remove: async (key, operationId) => {
        const tx = (await database).transaction('pending', 'readwrite');
        const old = await tx.store.get(key);
        if (old?.request?.operationId === operationId) await tx.store.delete(key);
        await tx.done;
      },
    };
  },
});
export const publicOvdbRecoveryKey = (ref: IProjectRef, environment: string) => JSON.stringify(['public-ovdb-connection/1', projectRefToString(ref), environment]);

@Injectable({providedIn: 'root'})
export class PublicOvdbConnectionService {
  private readonly api = inject(ProjectQueryApiService);
  read(ref: IProjectRef, environment: string, database: string, connection: string): Observable<PublicOvdbConnectionState> {
    if (!isLocalProjectRef(ref)) return throwError(() => new Error('Open this project with a local DataTug agent to add a connection.'));
    return this.api.publicOvdbConnectionState<PublicOvdbConnectionState>(ref, environment, database).pipe(map(state => {
      const expected = this.api.environmentReference(ref), scope = state?.scope;
      if (state?.contract !== 'public-ovdb-connection-state/1' || !scope ||
          scope.storeId !== expected.storeId || scope.projectId !== expected.projectId || scope.branch !== expected.branch ||
          scope.projectApi !== expected.projectApi || scope.spaceID !== expected.spaceID || !scope.authorityId ||
          !/^[a-f0-9]{64}$/.test(state.scopeBinding) || !state.revision || state.environmentId !== environment ||
          state.databaseId !== database || state.connectionId !== connection || typeof state.canAdd !== 'boolean' ||
          (state.reason !== undefined && typeof state.reason !== 'string')) throw new Error('The connection scope could not be verified. Reload this environment and retry.');
      return state;
    }));
  }
  create(ref: IProjectRef, request: PublicOvdbConnectionWrite): Observable<PublicOvdbConnectionResult> {
    if (!isLocalProjectRef(ref)) return throwError(() => new Error('This connection writer is available only through a local DataTug agent.'));
    return this.api.environmentOperation(ref, 'connections/create_public_ovdb', request);
  }
  status(ref: IProjectRef, request: PublicOvdbConnectionWrite): Observable<PublicOvdbConnectionResult> {
    if (!isLocalProjectRef(ref)) return throwError(() => new Error('Connection recovery requires the original local DataTug agent.'));
    return this.api.environmentOperation(ref, 'environments/operation_status', {scope: request.scope, operationId: request.operationId});
  }
}

export function matchesPublicOvdbConnectionResult(result: PublicOvdbConnectionResult, pending: PendingPublicOvdbConnection): boolean {
  return result?.kind === 'create-public-ovdb-connection' && result.operationId === pending.request.operationId &&
    result.environmentId === pending.request.environmentId && result.databaseId === pending.request.databaseId &&
    result.connectionId === pending.connectionId && result.status === 'committed' &&
    /^[a-f0-9]{64}$/.test(result.payloadDigest) && /^[a-f0-9]{64}$/.test(result.afterStateDigest);
}
