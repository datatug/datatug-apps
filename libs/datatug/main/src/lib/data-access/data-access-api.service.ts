import { ControlledProductSessionService } from './controlled/controlled-product-session.service';
import { productIdentityMatches } from './controlled/product-authorization';
import { accessReadQuery } from './controlled/controlled-product-session.service';
import { HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, firstValueFrom, fromEvent, Observable, takeUntil } from 'rxjs';
import { isSharedProjectIdentifier } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  AccessAgent,
  AccessAgentList,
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
  private readonly controlled = inject(ControlledProductSessionService, {
    optional: true,
  });
  private product(project: AccessProject): boolean {
    return (
      !!this.controlled?.controls(project) &&
      this.controlled.mode() === 'product'
    );
  }
  private subject(project: AccessProject, value: unknown): void {
    if (this.product(project)) {
      const identity = this.controlled?.currentIdentity();
      if (!identity || !productIdentityMatches(value, identity))
        throw new Error('The product subject changed.');
    }
  }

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
    const checked = this.protectionView(value, project, connectionId);
    if (this.product(project) && (checked.canApprove || checked.canConfigure))
      throw new Error('Product credentials cannot review or configure access.');
    return checked;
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
      !(
        ['all', 'none'].includes(value.protection.readPosture) ||
        (value.protection.readPosture === 'exact-v1' &&
          !!this.controlled?.controls(project))
      ) ||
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
    value.grants.forEach((view) => {
      this.grant(view, protectionId);
      this.subject(project, view.grant.subject);
      if (this.product(project) && view.canApprove)
        throw new Error('Product credentials cannot approve access.');
    });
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
    this.subject(project, checked.grant.subject);
    this.subject(project, checked.grant.requestedBy);
    if (this.product(project) && checked.canApprove)
      throw new Error('Product credentials cannot approve access.');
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
    this.subject(project, checked.grant.subject);
    if (this.product(project) && checked.canApprove)
      throw new Error('Product credentials cannot approve access.');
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
    this.subject(project, value.subject);
    if (this.product(project)) {
      if (!Array.isArray(value.grants))
        throw new Error('The product access result is unsupported.');
      value.grants.forEach((grant) => this.subject(project, grant.subject));
    }
    return value;
  }

  /** The person's agents in this project (Perimeter D23). */
  async agents(
    project: AccessProject,
    connectionId: string,
    signal: AbortSignal,
  ): Promise<AccessAgentList> {
    const value = await this.read<AccessAgentList>(
      'agents',
      project,
      connectionId,
      signal,
    );
    if (
      !Array.isArray(value?.agents) ||
      !Number.isFinite(Date.parse(value.serverTime))
    )
      throw new Error('The agent list is unavailable.');
    value.agents.forEach((agent) => this.agent(agent));
    return value;
  }

  async registerAgent(
    project: AccessProject,
    name: string,
    signal: AbortSignal,
  ): Promise<AccessAgent> {
    return this.agent(
      await this.post<AccessAgent>('agents', { ...project, name }, signal),
    );
  }

  async disableAgent(
    project: AccessProject,
    agent: AccessAgent,
    signal: AbortSignal,
  ): Promise<AccessAgent> {
    if (!isSharedProjectIdentifier(agent.id)) throw new Error('Invalid agent.');
    const value = this.agent(
      await this.post<AccessAgent>(
        `agents/${agent.id}/disable`,
        { ...project, expectedRevision: agent.revision },
        signal,
      ),
    );
    if (value.id !== agent.id)
      throw new Error('The change returned another agent.');
    return value;
  }

  /** The person's inbox: their agents' requests on one connection (D25). */
  async agentRequests(
    project: AccessProject,
    catalogConnectionId: string,
    protectionId: string,
    signal: AbortSignal,
  ): Promise<AccessGrantList> {
    const value = await this.read<AccessGrantList>(
      'agent-requests',
      project,
      catalogConnectionId,
      signal,
    );
    if (
      !Array.isArray(value?.grants) ||
      !Number.isFinite(Date.parse(value.serverTime))
    )
      throw new Error("Your agents' requests are unavailable.");
    value.grants.forEach((view) => this.agentGrant(view, protectionId));
    return value;
  }

  /** Hands the agent's request on to approvers; only its user, once. */
  async forward(
    project: AccessProject,
    view: AccessGrantView,
    note: string,
    signal: AbortSignal,
  ): Promise<AccessGrantView> {
    if (!isSharedProjectIdentifier(view.grant.id))
      throw new Error('Invalid access request.');
    const expectedId = view.grant.id;
    const expectedScope = structuredClone(view.grant.scope);
    const value = await this.post<AccessGrantView>(
      `grants/${view.grant.id}/forward`,
      { ...project, expectedRevision: view.grant.revision, note },
      signal,
    );
    const checked = this.agentGrant(value, expectedScope.connection);
    if (
      checked.grant.id !== expectedId ||
      accessScopeKey(checked.grant.scope) !== accessScopeKey(expectedScope)
    )
      throw new Error('Forwarding changed this request. Refresh it.');
    return checked;
  }

  /** A decision on the person's own agent's request, from their inbox. */
  async decideForAgent(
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
      { ...project, expectedRevision: view.grant.revision, note },
      signal,
    );
    const checked = this.agentGrant(value, expectedScope.connection);
    if (
      checked.grant.id !== expectedId ||
      accessScopeKey(checked.grant.scope) !== accessScopeKey(expectedScope)
    )
      throw new Error('The decision changed this request. Refresh it.');
    return checked;
  }

  private agent(value: AccessAgent): AccessAgent {
    if (
      !value ||
      !isSharedProjectIdentifier(value.id) ||
      value.subject?.kind !== 'agent' ||
      value.subject.id !== value.id ||
      !validTime(value.createdAt) ||
      typeof value.name !== 'string' ||
      !['active', 'disabled'].includes(value.state) ||
      !Number.isSafeInteger(value.revision) ||
      value.revision <= 0
    )
      throw new Error('The agent did not match this project.');
    return value;
  }

  private agentGrant(
    view: AccessGrantView,
    protectionId: string,
  ): AccessGrantView {
    const checked = this.grant(view, protectionId);
    const grant = checked.grant;
    if (
      grant.subject?.kind !== 'agent' ||
      !grant.agentUser ||
      // The inbox holds only the signed-in person's own agents' requests.
      checked.forOwnAgent !== true ||
      (grant.decision && !validTime(grant.decision.at)) ||
      (grant.forwarded && !validTime(grant.forwarded.at)) ||
      (grant.effectiveAt !== undefined && !validTime(grant.effectiveAt)) ||
      (grant.lifetime !== undefined &&
        !['deadline', 'session'].includes(grant.lifetime))
    )
      throw new Error('The agent request is unsupported.');
    return checked;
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
    if (this.controlled?.controls(project)) {
      return this.controlled.request<T>(
        { ...project, connectionId },
        'GET',
        endpoint,
        undefined,
        signal,
      );
    }
    return this.result(
      () =>
        this.api.get<T>(
          `datatug/access/${endpoint}`,
          new HttpParams({
            fromObject: accessReadQuery(endpoint, { ...project, connectionId }),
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
    if (this.controlled?.controls(body)) {
      const connection = this.controlled.connection(body);
      if (!connection)
        throw new Error('Authorize this controlled connection first.');
      return this.controlled.request<T>(
        connection,
        'POST',
        endpoint,
        frozen,
        signal,
      );
    }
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

function validTime(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
