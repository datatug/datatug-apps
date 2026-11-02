import { HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, firstValueFrom, fromEvent, Observable, takeUntil } from 'rxjs';
import { isSharedProjectIdentifier } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  AccessGrantList,
  AccessGrantView,
  AccessProject,
  AccessProtectionView,
  AccessProtectionChange,
  AccessRequest,
  AccessResolution,
} from './data-access.models';
import { accessScopeKey, supportedAccessScope } from './data-access-scope';

@Injectable({ providedIn: 'root' })
export class DataAccessApiService {
  private readonly api = inject(DatatugApiService);

  async protection(
    project: AccessProject,
    connectionId: string,
    signal: AbortSignal,
  ): Promise<AccessProtectionView> {
    const value = await this.read<AccessProtectionView>(
      'protection',
      project,
      connectionId,
      signal,
    );
    return this.protectionView(value, project, connectionId);
  }

  async configure(
    project: AccessProject,
    connectionId: string,
    change: AccessProtectionChange,
    signal: AbortSignal,
  ): Promise<AccessProtectionView> {
    if (!isSharedProjectIdentifier(connectionId))
      throw new Error('Choose a valid connection.');
    const value = await this.post<AccessProtectionView>(
      'protection',
      { ...project, connectionId, ...change },
      signal,
    );
    return this.protectionView(value, project, connectionId);
  }

  private protectionView(
    value: AccessProtectionView,
    project: AccessProject,
    connectionId: string,
  ): AccessProtectionView {
    if (
      value.connection?.space !== project.spaceID ||
      value.catalogConnectionId !== connectionId ||
      value.connection.id !== value.protection?.id ||
      !isSharedProjectIdentifier(value.connection.id) ||
      !['all', 'none', 'exact-v1'].includes(value.protection.readPosture) ||
      ![value.canRequest, value.canApprove, value.canConfigure].every(
        (flag) => typeof flag === 'boolean',
      ) ||
      !Array.isArray(value.allowedPermissions) ||
      !Number.isFinite(Date.parse(value.serverTime)) ||
      !Array.isArray(value.roleChoices) ||
      !Array.isArray(value.delegations) ||
      !value.allowedPermissions.includes('data.read') ||
      !Number.isSafeInteger(value.maxReadSeconds) ||
      value.maxReadSeconds <= 0 ||
      !Array.isArray(value.durationChoicesSeconds) ||
      value.durationChoicesSeconds.some(
        (seconds) =>
          !Number.isSafeInteger(seconds) ||
          seconds <= 0 ||
          seconds > value.maxReadSeconds,
      )
    ) {
      throw new Error(
        'The access settings did not match this connection. Refresh and try again.',
      );
    }
    if (value.objectScopes !== undefined) {
      const scopes = value.objectScopes;
      if (
        !Array.isArray(scopes) ||
        scopes.length === 0 ||
        scopes.length > 128 ||
        scopes.some(
          (scope) =>
            !supportedAccessScope(scope, value.connection.id) ||
            scope.objects?.length !== 1,
        ) ||
        new Set(scopes.map(accessScopeKey)).size !== scopes.length
      )
        throw new Error('The available access scopes are unsupported.');
    }
    return value;
  }

  async requests(
    project: AccessProject,
    catalogConnectionId: string,
    protectionId: string,
    signal: AbortSignal,
  ): Promise<AccessGrantList> {
    const value = await this.read<AccessGrantList>(
      'requests',
      project,
      catalogConnectionId,
      signal,
    );
    if (
      !Array.isArray(value.grants) ||
      !Number.isFinite(Date.parse(value.serverTime))
    )
      throw new Error('The access request list is unavailable.');
    value.grants.forEach((view) => this.grant(view, protectionId));
    return value;
  }

  async request(
    project: AccessProject,
    request: AccessRequest,
    signal: AbortSignal,
  ): Promise<AccessGrantView> {
    const expectedScope = structuredClone(request.scope);
    const value = await this.post<AccessGrantView>(
      'requests',
      { ...project, request },
      signal,
    );
    const checked = this.grant(value, expectedScope.connection);
    if (accessScopeKey(checked.grant.scope) !== accessScopeKey(expectedScope))
      throw new Error(
        'The returned access scope changed. Refresh this request.',
      );
    return checked;
  }

  async decide(
    project: AccessProject,
    view: AccessGrantView,
    action: 'approve' | 'refuse' | 'revoke',
    note: string,
    signal: AbortSignal,
  ): Promise<AccessGrantView> {
    if (!isSharedProjectIdentifier(view.grant.id))
      throw new Error('Invalid access request.');
    const expectedId = view.grant.id;
    const expectedScope = structuredClone(view.grant.scope);
    const value = await this.post<AccessGrantView>(
      `grants/${view.grant.id}/${action}`,
      {
        ...project,
        expectedRevision: view.grant.revision,
        note,
      },
      signal,
    );
    const checked = this.grant(value, expectedScope.connection);
    if (checked.grant.id !== expectedId)
      throw new Error('The decision returned another request.');
    if (accessScopeKey(checked.grant.scope) !== accessScopeKey(expectedScope))
      throw new Error(
        'The decision changed the access scope. Refresh this request.',
      );
    return checked;
  }

  async resolve(
    project: AccessProject,
    connectionId: string,
    protectionId: string,
    signal: AbortSignal,
  ): Promise<AccessResolution> {
    const value = await this.post<AccessResolution>(
      'resolve',
      { ...project, connectionId },
      signal,
    );
    if (
      value.connection?.space !== project.spaceID ||
      value.connection.id !== protectionId ||
      !Number.isFinite(Date.parse(value.serverTime)) ||
      !Number.isFinite(Date.parse(value.validUntil))
    ) {
      throw new Error('The access check did not match this connection.');
    }
    return value;
  }

  private grant(view: AccessGrantView, protectionId: string): AccessGrantView {
    if (
      !view?.grant ||
      view.grant.scope?.connection !== protectionId ||
      !supportedAccessScope(view.grant.scope, protectionId) ||
      typeof view.canApprove !== 'boolean' ||
      typeof view.canRevoke !== 'boolean' ||
      typeof view.canRequestAgain !== 'boolean' ||
      !Array.isArray(view.grant.permissions) ||
      view.grant.permissions.length !== 1 ||
      view.grant.permissions[0] !== 'data.read' ||
      !isSharedProjectIdentifier(view.grant.id) ||
      !Number.isSafeInteger(view.grant.revision) ||
      view.grant.revision <= 0 ||
      !Number.isFinite(Date.parse(view.grant.expiresAt)) ||
      ![
        'requested',
        'approved',
        'refused',
        'withdrawn',
        'revoked',
        'expired',
      ].includes(view.effectiveState)
    ) {
      throw new Error('The access request did not match this connection.');
    }
    return view;
  }

  private read<T>(
    endpoint: string,
    project: AccessProject,
    connectionId: string,
    signal: AbortSignal,
  ): Promise<T> {
    this.validateProject(project);
    if (!isSharedProjectIdentifier(connectionId))
      throw new Error('Choose a valid connection.');
    return this.result(
      () =>
        this.api.get<T>(
          `datatug/access/${endpoint}`,
          new HttpParams({
            fromObject: { ...project, connectionId },
          }),
        ),
      signal,
    );
  }

  private post<T>(
    endpoint: string,
    body: AccessProject & Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<T> {
    this.validateProject(body);
    const frozen = structuredClone(body);
    // A mutation must never be replayed with a different signed-in identity.
    return this.result(
      () =>
        this.api.post<T>(`datatug/access/${endpoint}`, frozen, {
          retryUnauthorizedOnce: false,
        }),
      signal,
    );
  }

  private validateProject(project: AccessProject): void {
    if (![project.spaceID, project.projectId].every(isSharedProjectIdentifier))
      throw new Error('Open access from a Space project.');
  }

  private result<T>(
    request: () => Observable<T>,
    signal: AbortSignal,
  ): Promise<T> {
    return firstValueFrom(
      defer(() => {
        signal.throwIfAborted();
        return request();
      }).pipe(takeUntil(fromEvent(signal, 'abort'))),
    );
  }
}
