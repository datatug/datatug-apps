import type { QueryPage, StructuredQuery } from '@dalgo/core';
import type {
  BrowserProviderProfile,
  BrowserProviderScope,
} from './browser-provider-profile';

export type BrowserProviderStructuredQuery = StructuredQuery<Record<string, unknown>>;
export type BrowserProviderQueryPage = QueryPage<Record<string, unknown>>;

/**
 * The structural subset of a modern TS adapter's execution contract this
 * consumer relies on. `queryWithSignal` is optional because older adapters only
 * expose the non-cancellable `query`; this runtime refuses those instead of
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

/** Live, provider-owned browser runtime; credentials stay inside `executor`. */
export interface BrowserProviderRuntimeBinding {
  readonly selectionId: string;
  readonly title: string;
  readonly scope: BrowserProviderScope;
  readonly profile: BrowserProviderProfile;
  readonly capabilities: BrowserProviderCapabilities;
  readonly executor: BrowserProviderQueryExecutor;
  /**
   * Registry-owned abort lifetime. Removing the runtime aborts it, which stops
   * every pending provider call and refuses new continuations even when the
   * adapter has no `dispose`. Updating a runtime preserves the same lifetime.
   */
  readonly lifetime?: AbortSignal;
}

export interface BrowserProviderRuntimeRegistration {
  readonly scope: BrowserProviderScope;
  readonly profile: BrowserProviderProfile;
  readonly executor: BrowserProviderQueryExecutor;
  readonly title?: string;
  readonly capabilities?: BrowserProviderCapabilities;
}

export interface BrowserProviderRuntimeOption {
  readonly selectionId: string;
  readonly title: string;
}

const bounded = (
  value: unknown,
  name: string,
  maximum: number,
): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > maximum)
    throw new Error(`The browser provider capability ${name} is invalid.`);
  return value;
};

/** Keeps only known, bounded capability fields so a profile cannot widen budgets. */
export function normalizeBrowserProviderCapabilities(
  raw: BrowserProviderCapabilities | undefined,
): BrowserProviderCapabilities {
  if (!raw) return Object.freeze({});
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('The browser provider capability descriptor is invalid.');
  const structuredTugQL = raw.structuredTugQL;
  if (structuredTugQL !== undefined && typeof structuredTugQL !== 'boolean')
    throw new Error('The browser provider capability descriptor is invalid.');
  const pagination = raw.pagination;
  if (pagination !== undefined && pagination !== 'cursor' && pagination !== 'none')
    throw new Error('The browser provider pagination capability is invalid.');
  const maxLimit = bounded(raw.maxLimit, 'maxLimit', 100_000);
  const maxRows = bounded(raw.maxRows, 'maxRows', 100_000);
  const maxBytes = bounded(raw.maxBytes, 'maxBytes', 64 * 1024 * 1024);
  const maxPages = bounded(raw.maxPages, 'maxPages', 1000);
  return Object.freeze({
    ...(structuredTugQL !== undefined ? { structuredTugQL } : {}),
    ...(pagination !== undefined ? { pagination } : {}),
    ...(maxLimit !== undefined ? { maxLimit } : {}),
    ...(maxRows !== undefined ? { maxRows } : {}),
    ...(maxBytes !== undefined ? { maxBytes } : {}),
    ...(maxPages !== undefined ? { maxPages } : {}),
  });
}

/**
 * Clones a binding for a captured dispatch request. The executor is a live
 * object holding memory-only transport state, so it is passed by reference just
 * like an OVDB connection's request-owned fetch.
 */
export function cloneBrowserProviderRuntimeBinding(
  binding: BrowserProviderRuntimeBinding,
): BrowserProviderRuntimeBinding {
  return Object.freeze({
    selectionId: binding.selectionId,
    title: binding.title,
    scope: Object.freeze({
      principal: binding.scope.principal,
      environment: binding.scope.environment,
      projectRef: Object.freeze(structuredClone(binding.scope.projectRef)),
    }),
    profile: Object.freeze(structuredClone(binding.profile)),
    capabilities: normalizeBrowserProviderCapabilities(binding.capabilities),
    executor: binding.executor,
    ...(binding.lifetime ? { lifetime: binding.lifetime } : {}),
  });
}
