import { InjectionToken } from '@angular/core';
import type { QueryPage, StructuredQuery, TugQLSchema } from '@dalgo/core';

export type BrowserProviderStructuredQuery = StructuredQuery<Record<string, unknown>>;
export type BrowserProviderQueryPage = QueryPage<Record<string, unknown>>;

/**
 * The structural subset of a modern TS adapter's execution contract this
 * consumer relies on. `queryWithSignal` is optional because older adapters only
 * expose the non-cancellable `query`; the runtime refuses those instead of
 * silently dropping caller cancellation.
 */
export interface BrowserProviderQueryExecutor {
  /**
   * Must be called through the executor object: real adapters keep transport
   * state in private fields and rely on their receiver.
   */
  readonly queryWithSignal?: (
    query: BrowserProviderStructuredQuery,
    signal: AbortSignal,
  ) => Promise<BrowserProviderQueryPage>;
  /**
   * Best-effort release of memory-only credentials and transport state. The
   * runtime handle that owns this shared adapter calls it once on removal; an
   * individual query session never disposes it.
   */
  readonly dispose?: () => void | Promise<void>;
  readonly capabilities?: BrowserProviderCapabilities;
}

/** Adapter-declared limits may tighten these browser budgets, never widen them. */
export interface BrowserProviderCapabilities {
  readonly structuredTugQL?: boolean;
  readonly pagination?: 'cursor' | 'none';
  readonly maxLimit?: number;
  readonly maxRows?: number;
  readonly maxBytes?: number;
  readonly maxPages?: number;
}

/**
 * A credential input a provider can accept for this page session. Values are
 * never part of a saved profile; only the field ids and labels are metadata.
 */
export interface BrowserProviderCredentialField {
  readonly id: string;
  readonly label: string;
  /** A secret input is rendered as a password field. */
  readonly secret: boolean;
  readonly required: boolean;
  readonly placeholder?: string;
}

export type BrowserProviderCredentials = Readonly<Record<string, string>>;

/**
 * The non-secret contract a provider with no readable metadata document needs
 * before it may read one known relation.
 *
 * `source: 'user-guarantee'` is deliberately not `discovered`/`verified`: the
 * database owner states that the identity column is UNIQUE and NOT NULL. This
 * browser page cannot prove uniqueness from a sample, and an empty read only
 * proves that no rows are visible to the supplied role.
 */
export interface BrowserProviderConfiguredMetadata {
  readonly kind: 'postgrest-known-relation';
  readonly identity: {
    /** A bounded simple SQL identifier, and one of the selected columns. */
    readonly column: string;
    readonly unique: true;
    readonly nonNull: true;
    readonly source: 'user-guarantee';
  };
}

export interface BrowserProviderConnectionRequest {
  readonly endpoint: string;
  readonly credentials: BrowserProviderCredentials;
  readonly signal: AbortSignal;
  /**
   * Optional configured-mode inputs for a Test. A provider that declares
   * `configuredMetadata` requires all three; a metadata-discovering provider
   * ignores them. Connect always receives resource/schema as required fields.
   */
  readonly resource?: string;
  readonly schema?: TugQLSchema;
  readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
}

export interface BrowserProviderConnectRequest extends BrowserProviderConnectionRequest {
  readonly resource: string;
  readonly schema: TugQLSchema;
}

/** One database/namespace/schema a provider can query, with its allowlist. */
export interface BrowserProviderDiscoveredResource {
  readonly resource: string;
  readonly label?: string;
  readonly schema: TugQLSchema;
}

/** Plain-language names for the provider's own resource and schema shape. */
export interface BrowserProviderResourceMetadata {
  readonly resourceLabel: string;
  readonly tableLabel: string;
  readonly fieldLabel: string;
  readonly resourcePlaceholder?: string;
}

/** An executor plus explicit cleanup for anything the factory created for it. */
export interface BrowserProviderCandidate {
  readonly executor: BrowserProviderQueryExecutor;
  readonly dispose?: () => void | Promise<void>;
}

/** A provider may classify a failure so its safe message can reach the person. */
export type BrowserProviderFailureKind =
  | 'auth'
  | 'network'
  | 'unsupported'
  | 'discovery'
  | 'invalid';

/**
 * Only a message carried by this error is shown to the person. Provider
 * implementations must never put a raw vendor response, header, URL secret or
 * token in it.
 */
export class BrowserProviderFailure extends Error {
  constructor(
    readonly kind: BrowserProviderFailureKind,
    message: string,
  ) {
    super(message);
    this.name = 'BrowserProviderFailure';
  }
}

/**
 * The typed seam between the DataTug browser UI and one database vendor. A
 * factory owns every vendor request, auth flow, discovery call, error mapping
 * and result cursor. The UI and the query page never build vendor HTTP
 * requests, SQL/Mango, or an auth broker.
 */
export interface BrowserProviderFactory {
  /** Matches the saved profile's `providerId`. */
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly credentials: readonly BrowserProviderCredentialField[];
  readonly resource: BrowserProviderResourceMetadata;
  readonly capabilities?: BrowserProviderCapabilities;
  /**
   * `resources` is the explicit capability to list databases/namespaces. Its
   * absence means the person enters the resource and allowlist directly; the
   * UI must not claim a discovery it did not perform.
   */
  readonly discovery?: 'resources';
  /**
   * The provider refuses OpenAPI/discovery metadata and instead requires one
   * known relation plus an owner-guaranteed identity contract before it reads.
   * Such a provider offers no Discover action; Test and Connect both read only
   * that relation.
   */
  readonly configuredMetadata?: 'postgrest-known-relation';
  testConnection(request: BrowserProviderConnectionRequest): Promise<void>;
  discover?(
    request: BrowserProviderConnectionRequest,
  ): Promise<readonly BrowserProviderDiscoveredResource[]>;
  connect(request: BrowserProviderConnectRequest): Promise<BrowserProviderCandidate>;
}

/**
 * Immutable production registrations; the app supplies real vendor factories.
 * The library's own default is empty, so this package would only ship the seam.
 */
export const BROWSER_PROVIDER_FACTORIES = new InjectionToken<
  readonly BrowserProviderFactory[]
>('browser provider factories', { providedIn: 'root', factory: () => [] });
