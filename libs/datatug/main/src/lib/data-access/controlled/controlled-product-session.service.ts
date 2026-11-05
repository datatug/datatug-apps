import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';
import { managedTableReturn } from '../managed-table/managed-table-return';
import { tableCommand } from './table-envelope';
import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
  ControlledConnection,
  CONTROLLED_ACCESS_CONFIG,
  CONTROLLED_NATIVE_AUTH_INITIALIZER,
  controlledConfig,
  exactKeys,
  connectionKey,
  containsConnection,
  PRODUCT_CLIENT,
  PRODUCT_FAMILY,
  PRODUCT_ISSUER,
  PRODUCT_REDIRECT,
  sameScopes,
} from './controlled-access-config';
import { ControlledNativeReview } from './controlled-native-review';
import {
  accessReturnPath,
  beginProductAuthorization,
  consumeProductAuthorization,
  ProductCallback,
  ProductIdentity,
} from './product-authorization';

interface Session {
  readonly token: string;
  readonly identity: ProductIdentity;
  readonly expiresAt: number;
  readonly connection: ControlledConnection;
}
/** Private opt-in transport. No default provider, shared auth bridge, token persistence or refresh. */
@Injectable()
export class ControlledProductSessionService {
  readonly config = controlledConfig(inject(CONTROLLED_ACCESS_CONFIG));
  private readonly identityValue = signal<ProductIdentity | undefined>(
    undefined,
  );
  readonly currentIdentity = this.identityValue.asReadonly();
  private readonly revisionValue = signal(0);
  readonly revision = this.revisionValue.asReadonly();
  readonly mode = signal<'product' | 'native'>('product');
  private readonly native = new ControlledNativeReview(
    () => {
      this.nativeIdentity = undefined;
      this.nativeConnection = undefined;
      this.identityValue.set(undefined);
      this.controller.abort();
      this.controller = new AbortController();
      this.revisionValue.update((value) => value + 1);
    },
    inject(CONTROLLED_NATIVE_AUTH_INITIALIZER, { optional: true }) ?? undefined,
  );
  private nativeIdentity?: ProductIdentity;
  private nativeConnection?: ControlledConnection;
  private readonly router = inject(Router, { optional: true });
  private readonly destination = signal<
    | {
        readonly id: number;
        readonly path: string;
        readonly connection: ControlledConnection;
        readonly navigated: boolean;
        readonly confirmed: boolean;
      }
    | undefined
  >(undefined);
  private tableOwner?: { readonly path: string; readonly owner: object };
  private navigationTarget?: { readonly id: number; readonly path: string };
  private destinationExpiry?: ReturnType<typeof setTimeout>;
  constructor() {
    const destroy = inject(DestroyRef);
    this.router?.events.pipe(takeUntilDestroyed(destroy)).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.navigationTarget = { id: event.id, path: event.url };
        this.tableOwner = undefined;
        if (this.destination()) {
          this.clear();
          return;
        }
        const connection = this.admittedConnection();
        if (!connection) {
          this.cancelPendingAuthorization();
          return;
        }
        if (managedTableReturn(event.url)) {
          // A URL is intent only: suspend every privileged transport until the
          // actual destination's current discovery proves this exact connection.
          this.destination.set({
            id: event.id,
            path: event.url,
            connection,
            navigated: false,
            confirmed: false,
          });
          this.revisionValue.update((value) => value + 1);
          this.destinationExpiry = setTimeout(() => this.clear(), 10_000);
        } else if (!accessReturnPath(event.url, connection)) {
          this.clear();
        }
      } else if (
        event instanceof NavigationCancel ||
        event instanceof NavigationError
      ) {
        if (this.navigationTarget?.id === event.id) {
          this.navigationTarget = undefined;
          this.clear();
        }
      } else if (event instanceof NavigationEnd) {
        if (this.navigationTarget?.id === event.id)
          this.navigationTarget = undefined;
        const pending = this.destination();
        if (!pending) {
          const connection = this.admittedConnection();
          if (
            connection &&
            (managedTableReturn(event.urlAfterRedirects) ||
              !accessReturnPath(event.urlAfterRedirects, connection))
          )
            this.clear();
          return;
        }
        if (
          event.id !== pending.id ||
          event.urlAfterRedirects !== pending.path
        ) {
          this.clear();
        } else if (pending.confirmed) {
          clearTimeout(this.destinationExpiry);
          this.destination.set(undefined);
        } else {
          this.destination.set({ ...pending, navigated: true });
        }
      }
    });
    destroy.onDestroy(() => {
      this.clear();
      void this.native.dispose();
    });
  }
  controls(project: { spaceID: string; projectId: string }): boolean {
    // An explicitly installed invalid profile never falls back to ordinary credentials.
    return (
      !this.config ||
      this.config.connections.some(
        (item) =>
          item.spaceID === project.spaceID &&
          item.projectId === project.projectId,
      )
    );
  }
  connection(project: {
    spaceID: string;
    projectId: string;
  }): ControlledConnection | undefined {
    const value =
      this.mode() === 'native'
        ? this.nativeConnection
        : this.session?.connection;
    return value &&
      value.spaceID === project.spaceID &&
      value.projectId === project.projectId
      ? value
      : undefined;
  }
  async review(connection: ControlledConnection): Promise<void> {
    if (!this.config || !containsConnection(this.config, connection))
      throw new Error('Native review is unavailable.');
    this.clear();
    const generation = this.revision();
    this.authorizationPending = true;
    const identity = await this.native.authenticate(this.config);
    if (generation !== this.revision()) {
      throw new Error('Native review was cancelled.');
    }
    this.authorizationPending = false;
    this.nativeIdentity = identity;
    this.nativeConnection = { ...connection };
    this.mode.set('native');
    this.identityValue.set(identity);
    this.revisionValue.update((value) => value + 1);
  }
  private authorizationPending = false;
  private callbackOwner?: object;
  private session?: Session;
  private controller = new AbortController();
  private expiry?: ReturnType<typeof setTimeout>;

  configured(connection: ControlledConnection): boolean {
    return !!this.config && containsConnection(this.config, connection);
  }
  private admittedConnection(): ControlledConnection | undefined {
    const connection =
      this.mode() === 'native'
        ? this.nativeConnection
        : this.session?.connection;
    return connection && this.admitted(connection) ? connection : undefined;
  }
  /** A current component visit owns cleanup, but this registration grants no I/O. */
  ownTableDestination(path: string, previous?: object): object | undefined {
    if (this.navigationTarget && this.navigationTarget.path !== path)
      return undefined;
    if (this.destination() && this.destination()?.path !== path)
      return undefined;
    if (this.router?.url !== path || !managedTableReturn(path))
      return undefined;
    if (this.tableOwner) {
      return this.tableOwner.path === path && this.tableOwner.owner === previous
        ? previous
        : undefined;
    }
    const owner = {};
    this.tableOwner = { path, owner };
    return owner;
  }
  /** Called only by current decoded table discovery, never by return-link text. */
  confirmTableDestination(
    path: string,
    connection: ControlledConnection | undefined,
    owner: object | undefined,
  ): void {
    if (
      !owner ||
      this.tableOwner?.owner !== owner ||
      this.tableOwner.path !== path
    )
      return;
    const pending = this.destination();
    if (pending) {
      if (
        path !== pending.path ||
        this.router?.url !== path ||
        !connection ||
        connectionKey(connection) !== connectionKey(pending.connection) ||
        !this.admitted(connection)
      ) {
        this.clear();
        return;
      }
      if (pending.navigated) {
        clearTimeout(this.destinationExpiry);
        this.destination.set(undefined);
      } else {
        this.destination.set({ ...pending, confirmed: true });
      }
      return;
    }
    this.cancelPendingAuthorization(connection);
  }
  cancelTableDestination(path: string, owner: object | undefined): void {
    if (
      !owner ||
      this.tableOwner?.owner !== owner ||
      this.tableOwner.path !== path
    )
      return;
    this.tableOwner = undefined;
    this.cancelPendingAuthorization();
  }
  signedIn(connection: ControlledConnection): boolean {
    return !this.destination() && this.admitted(connection);
  }
  private admitted(connection: ControlledConnection): boolean {
    if (this.mode() === 'native')
      return (
        !!this.nativeIdentity &&
        this.native.current(this.nativeIdentity) &&
        !!this.nativeConnection &&
        connectionKey(this.nativeConnection) === connectionKey(connection)
      );
    return (
      !!this.session &&
      this.session.expiresAt > Date.now() &&
      connectionKey(this.session.connection) === connectionKey(connection)
    );
  }
  /** Leave page-owned work without revoking a live proof for this exact connection. */
  cancelPendingAuthorization(connection?: ControlledConnection): void {
    if (connection && this.admitted(connection)) return;
    if (
      this.session ||
      this.nativeIdentity ||
      this.callbackOwner ||
      this.authorizationPending
    )
      this.clear();
  }
  clear(): void {
    clearTimeout(this.destinationExpiry);
    this.destination.set(undefined);
    this.tableOwner = undefined;
    this.authorizationPending = false;
    this.callbackOwner = undefined;
    this.controller.abort();
    this.controller = new AbortController();
    clearTimeout(this.expiry);
    this.native.clear();
    this.nativeIdentity = undefined;
    this.nativeConnection = undefined;
    this.mode.set('product');
    this.session = undefined;
    this.identityValue.set(undefined);
    this.revisionValue.update((value) => value + 1);
  }
  async authorize(
    connection: ControlledConnection,
    returnPath: string,
  ): Promise<void> {
    const config = this.config;
    if (!config || location.origin !== new URL(PRODUCT_REDIRECT).origin)
      throw new Error('Controlled authorization is unavailable here.');
    const previous = this.currentIdentity()?.subject;
    this.clear();
    const generation = this.revision();
    this.authorizationPending = true;
    const url = await beginProductAuthorization(
      config,
      connection,
      returnPath,
      sessionStorage,
      crypto,
      Date.now(),
      previous,
    );
    if (generation !== this.revision())
      throw new Error('Authorization was cancelled.');
    location.assign(url);
  }
  /** A callback owns only its own pending/admitted result until explicit navigation handoff. */
  ownCallback() {
    this.clear();
    const owner = {};
    this.callbackOwner = owner;
    return {
      complete: (callback: ProductCallback) => this.complete(callback, owner),
      current: () => this.callbackOwner === owner,
      cancel: () => {
        if (this.callbackOwner === owner) this.clear();
      },
      release: () => {
        if (this.callbackOwner === owner) this.callbackOwner = undefined;
      },
    };
  }
  private async complete(
    callback: ProductCallback,
    owner: object,
  ): Promise<string> {
    if (this.callbackOwner !== owner)
      throw new Error('Authorization was cancelled.');
    const config = this.config;
    if (!config || location.origin !== new URL(PRODUCT_REDIRECT).origin)
      throw new Error('Controlled authorization is unavailable here.');
    const record = consumeProductAuthorization(
      config,
      callback,
      sessionStorage,
      Date.now(),
    );
    const code = callback.code;
    if (!code) throw new Error('Authorization code is missing.');
    this.clear();
    this.callbackOwner = owner;
    const generation = this.revision(),
      signal = this.controller.signal;
    const token = await this.json(PRODUCT_ISSUER + '/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: PRODUCT_CLIENT,
        code,
        redirect_uri: PRODUCT_REDIRECT,
        code_verifier: record.verifier,
      }),
      signal,
    });
    const tokenReceivedAt = Date.now();
    if (
      this.callbackOwner !== owner ||
      signal.aborted ||
      generation !== this.revision()
    )
      throw new Error('Authorization was cancelled.');
    if (
      !exactKeys(token, [
        'credential_family',
        'access_token',
        'token_type',
        'expires_in',
        'scope',
        'aud',
      ]) ||
      token['credential_family'] !== PRODUCT_FAMILY ||
      token['token_type'] !== 'Bearer' ||
      typeof token['access_token'] !== 'string' ||
      !/^pd1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(
        token['access_token'],
      ) ||
      !Number.isSafeInteger(token['expires_in']) ||
      (token['expires_in'] as number) <= 0 ||
      (token['expires_in'] as number) > 3600 ||
      token['aud'] !== PRODUCT_CLIENT ||
      !scopeString(token['scope']) ||
      Object.hasOwn(token, 'refresh_token')
    )
      throw new Error('The product authorization response is unsupported.');
    const accessToken = token['access_token'];
    const user = await this.json(PRODUCT_ISSUER + '/oauth/userinfo', {
      headers: { Authorization: 'Bearer ' + accessToken },
      signal,
    });
    if (
      !exactKeys(user, [
        'credential_family',
        'firebase_project',
        'sub',
        'aud',
        'client_id',
        'product',
        'scope',
        'scopes',
      ]) ||
      user['credential_family'] !== PRODUCT_FAMILY ||
      user['firebase_project'] !== config.firebaseProject ||
      user['client_id'] !== PRODUCT_CLIENT ||
      user['aud'] !== PRODUCT_CLIENT ||
      typeof user['sub'] !== 'string' ||
      !user['sub'] ||
      user['sub'].length > 256 ||
      /\p{Cc}/u.test(user['sub']) ||
      !scopeString(user['scope']) ||
      !sameScopes(user['scopes']) ||
      (record.previousSubject !== undefined &&
        record.previousSubject !== user['sub'])
    )
      throw new Error('The product identity did not match this authorization.');
    // Product literal is checked by the fixed producer contract, not inferred from Firebase identity.
    assertProduct(user['product']);
    if (
      this.callbackOwner !== owner ||
      signal.aborted ||
      generation !== this.revision() ||
      !accessReturnPath(record.returnPath, record.connection)
    )
      throw new Error('Authorization was cancelled.');
    const expiresAt = tokenReceivedAt + (token['expires_in'] as number) * 1000;
    if (expiresAt <= Date.now())
      throw new Error('Product authorization expired.');
    const identity = Object.freeze({
      realm: config.firebaseProject,
      subject: user['sub'],
    });
    this.session = {
      token: accessToken,
      identity,
      expiresAt,
      connection: record.connection,
    };
    this.identityValue.set(identity);
    this.revisionValue.update((value) => value + 1);
    this.expiry = setTimeout(() => this.clear(), expiresAt - Date.now());
    return record.returnPath;
  }
  async request<T>(
    connection: ControlledConnection,
    method: 'GET' | 'POST',
    endpoint: string,
    body: Record<string, unknown> | undefined,
    signal: AbortSignal,
  ): Promise<T> {
    const session = this.session,
      config = this.config;
    if (this.mode() === 'native') {
      const identity = this.nativeIdentity;
      if (!config || !identity || !this.signedIn(connection))
        throw new Error('Fresh native review is required.');
      const alias = nativeAlias(method, endpoint);
      if (!alias)
        throw new Error('Return to product authorization for this operation.');
      const generation = this.revision();
      const value = await this.native.request<T>(
        config,
        identity,
        method,
        alias,
        body,
        method === 'GET'
          ? new URLSearchParams(accessReadQuery(endpoint, connection))
          : undefined,
        signal,
      );
      if (generation !== this.revision() || !this.signedIn(connection))
        throw new Error('Native review changed.');
      return value;
    }
    if (
      !config ||
      !session ||
      !this.signedIn(connection) ||
      !containsConnection(config, connection)
    )
      throw new Error('Sign in to this controlled connection again.');
    if (
      !(method === 'GET' && ['protection', 'requests'].includes(endpoint)) &&
      !(
        method === 'POST' &&
        (['requests', 'resolve'].includes(endpoint) ||
          /^grants\/[A-Za-z0-9_-]{1,128}\/revoke$/.test(endpoint))
      )
    )
      throw new Error('This operation requires separate native review.');
    signal.throwIfAborted();
    const generation = this.revision(),
      frozen = body && structuredClone(body);
    const url = new URL(
      config.accessApiOrigin + '/v0/datatug/access/' + endpoint,
    );
    if (method === 'GET')
      url.search = new URLSearchParams({ ...connection }).toString();
    const value = await this.json(url.href, {
      method,
      headers: {
        Authorization: 'Bearer ' + session.token,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: JSON.stringify(frozen) } : {}),
      signal: AbortSignal.any([signal, this.controller.signal]),
    });
    if (
      signal.aborted ||
      generation !== this.revision() ||
      session !== this.session
    )
      throw new Error('The access session changed.');
    return value as T;
  }
  /** Closed product table profile. Native-review mode and ordinary/Agent transports never substitute credentials. */
  productTableContext(connection: ControlledConnection) {
    const session = this.session,
      config = this.config,
      revision = this.revision();
    if (
      !config ||
      this.mode() !== 'product' ||
      !session ||
      !this.signedIn(connection) ||
      !containsConnection(config, connection)
    )
      throw new Error('Product table preview is unavailable.');
    const current = () =>
      this.session === session &&
      this.revision() === revision &&
      this.mode() === 'product' &&
      this.signedIn(connection);
    const ceiling =
      performance.now() + Math.max(0, session.expiresAt - Date.now());
    return {
      identity: session.identity,
      ceiling,
      current,
      request: async (
        endpoint:
          'table/read' | 'resolve' | 'agent/table/read' | 'agent/resolve',
        body: string,
        signal: AbortSignal,
        nonce?: string,
      ): Promise<Uint8Array> => {
        if (
          ![
            'table/read',
            'resolve',
            'agent/table/read',
            'agent/resolve',
          ].includes(endpoint) ||
          (!endpoint.endsWith('table/read') && nonce !== undefined)
        )
          throw new Error('Unsupported table endpoint.');
        if (
          !current() ||
          (endpoint.endsWith('table/read') &&
            (!nonce || !/^[0-9a-f]{32}$/.test(nonce)))
        )
          throw new Error('Product table preview changed.');
        const parsed: unknown = JSON.parse(body);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new Error('Unsupported table request.');
        const command = parsed as Record<string, unknown>;
        if (
          ['spaceID', 'projectId', 'connectionId'].some(
            (key) =>
              command[key] !== connection[key as keyof ControlledConnection],
          )
        )
          throw new Error('Table connection changed.');
        if (endpoint.endsWith('table/read')) {
          if (
            !exactKeys(command, [
              'spaceID',
              'projectId',
              'connectionId',
              'operation',
            ]) ||
            tableCommand({
              connection,
              operation: command['operation'] as Parameters<
                typeof tableCommand
              >[0]['operation'],
            }) !== body
          )
            throw new Error('Unsupported table request.');
        } else if (
          !exactKeys(command, ['spaceID', 'projectId', 'connectionId'])
        )
          throw new Error('Unsupported resolve request.');
        const response = await fetch(
          config.accessApiOrigin + '/v0/datatug/access/' + endpoint,
          {
            method: 'POST',
            credentials: 'omit',
            redirect: 'error',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            headers: {
              Authorization: 'Bearer ' + session.token,
              'Content-Type': 'application/json',
              ...(nonce ? { 'X-DataTug-Result-Nonce': nonce } : {}),
            },
            body,
            signal: AbortSignal.any([signal, this.controller.signal]),
          },
        );
        if (!current() || signal.aborted || !response.ok)
          throw new Error('Product table preview is unavailable.');
        // A streamed bound prevents untrusted oversized bodies from being retained first.
        const reader = response.body?.getReader();
        if (!reader) throw new Error('Product table preview is unavailable.');
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.length;
            if (size > 294912) throw new Error('Unsupported table response.');
            chunks.push(next.value);
          }
        } catch (error) {
          for (const chunk of chunks) chunk.fill(0);
          await reader.cancel();
          throw error;
        } finally {
          reader.releaseLock();
        }
        if (!current() || signal.aborted)
          throw new Error('Product table preview changed.');
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
          chunk.fill(0);
        }
        return bytes;
      },
    };
  }
  private async json(
    url: string,
    init: RequestInit,
  ): Promise<Record<string, unknown>> {
    const response = await fetch(url, {
      ...init,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok)
      throw Object.assign(
        new Error(
          response.status === 403
            ? 'Access was denied.'
            : 'Controlled access is unavailable.',
        ),
        { status: response.status },
      );
    const text = await response.text();
    if (text.length > 131072)
      throw new Error('The access response is unsupported.');
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('The access response is unsupported.');
    return value as Record<string, unknown>;
  }
}
function scopeString(value: unknown): boolean {
  return typeof value === 'string' && sameScopes(value.split(' '));
}
function assertProduct(value: unknown): void {
  if (value !== 'datatug')
    throw new Error('The controlled product identity is unsupported.');
}

/**
 * The native review routes a fresh web sign-in may call. Decision reads, the
 * person's agent registry, inbox and forwarding use their web review aliases;
 * approve, refuse and protection changes are decision routes already.
 */
export function nativeAlias(
  method: 'GET' | 'POST',
  endpoint: string,
): string | undefined {
  if (
    method === 'GET' &&
    ['protection', 'requests', 'agents', 'agent-requests'].includes(endpoint)
  )
    return 'decision/' + endpoint;
  if (
    method === 'POST' &&
    (endpoint === 'agents' ||
      /^agents\/[A-Za-z0-9_-]{1,128}\/disable$/.test(endpoint) ||
      /^grants\/[A-Za-z0-9_-]{1,128}\/(?:revoke|forward)$/.test(endpoint))
  )
    return 'decision/' + endpoint;
  if (
    method === 'POST' &&
    (endpoint === 'protection' ||
      /^grants\/[A-Za-z0-9_-]{1,128}\/(?:approve|refuse)$/.test(endpoint))
  )
    return endpoint;
  return undefined;
}

/**
 * The query of an access read. The agent registry is project-scoped and its
 * server query refuses a connection; every other read names the connection.
 */
export function accessReadQuery(
  endpoint: string,
  connection: { spaceID: string; projectId: string; connectionId: string },
): Record<string, string> {
  return endpoint === 'agents'
    ? { spaceID: connection.spaceID, projectId: connection.projectId }
    : {
        spaceID: connection.spaceID,
        projectId: connection.projectId,
        connectionId: connection.connectionId,
      };
}
