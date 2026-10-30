import { Injectable, signal } from '@angular/core';
import {
  cloneBrowserProviderRuntimeBinding,
  normalizeBrowserProviderCapabilities,
  type BrowserProviderQueryExecutor,
  type BrowserProviderRuntimeBinding,
  type BrowserProviderRuntimeOption,
  type BrowserProviderRuntimeRegistration,
} from './browser-provider-contract';
import {
  browserProviderScopeKey,
  normalizeBrowserProviderProfile,
  validateBrowserProviderScope,
} from './browser-provider-profile';
import type { BrowserProviderScope } from './browser-provider-profile';

interface Entry {
  readonly binding: BrowserProviderRuntimeBinding;
  readonly scopeKey: string;
}

export interface BrowserProviderRuntimeHandle {
  readonly selectionId: string;
  update(registration: BrowserProviderRuntimeRegistration): void;
  /** Removes the runtime and disposes the adapter(s) it owns exactly once. */
  dispose(): Promise<void>;
}

/**
 * Live browser provider runtimes for this page. Unlike the OVDB registry, an
 * entry is looked up by its full principal + project + environment scope, so a
 * runtime opened by one principal is never resolvable by another. The registry
 * is memory-only: credentials and executors die with the page.
 *
 * Lifecycle ownership: a handle owns the shared adapter (transport and
 * credentials). Query sessions clone the binding but never dispose the adapter;
 * only removing the runtime does, so cancelling one query cannot invalidate a
 * concurrent query or the next query on the same profile.
 */
@Injectable({ providedIn: 'root' })
export class BrowserProviderRuntimeRegistry {
  private readonly entries = new Map<string, Entry>();
  readonly revision = signal(0);

  register(registration: BrowserProviderRuntimeRegistration): BrowserProviderRuntimeHandle {
    // A profile URL can outlive this page; never let a new registry reuse an old ID.
    const selectionId = `provider-runtime-${crypto.randomUUID()}`;
    const owned = new Set<BrowserProviderQueryExecutor>();
    const lifetime = new AbortController();
    let removal: Promise<void> | undefined;
    const publish = (current: BrowserProviderRuntimeRegistration): void => {
      const scopeKey = browserProviderScopeKey(current.scope);
      const binding = this.buildBinding(selectionId, current, lifetime.signal);
      const existing = this.entries.get(selectionId);
      if (existing && existing.scopeKey !== scopeKey)
        throw new Error('A browser provider runtime cannot move to another principal, project or environment.');
      this.entries.set(selectionId, { binding, scopeKey });
      // Replacing the adapter keeps the old one alive for already cloned
      // sessions, but removal still disposes every adapter this handle owned.
      owned.add(current.executor);
      this.revision.update((value) => value + 1);
    };
    publish(registration);
    return {
      selectionId,
      update: (current) => {
        if (!removal && this.entries.has(selectionId)) publish(current);
      },
      dispose: () => {
        if (removal) return removal;
        // Abort before adapter disposal: removal must stop pending provider
        // calls even for adapters that expose no dispose at all.
        lifetime.abort();
        if (this.entries.delete(selectionId)) this.revision.update((value) => value + 1);
        removal = Promise.all([...owned].map(async (executor) => {
          try {
            await executor.dispose?.();
          } catch {
            // Runtime teardown is best effort; credentials are memory-only.
          }
        })).then(() => undefined);
        return removal;
      },
    };
  }

  candidates(scope: BrowserProviderScope): readonly BrowserProviderRuntimeOption[] {
    const scopeKey = browserProviderScopeKey(scope);
    return [...this.entries.values()]
      .filter((entry) => entry.scopeKey === scopeKey)
      .map(({ binding }) => ({ selectionId: binding.selectionId, title: binding.title }));
  }

  resolve(
    selectionId: string,
    scope: BrowserProviderScope,
  ): BrowserProviderRuntimeBinding | undefined {
    const entry = this.entries.get(selectionId);
    if (!entry || entry.scopeKey !== browserProviderScopeKey(scope)) return undefined;
    return entry.binding;
  }

  private buildBinding(
    selectionId: string,
    registration: BrowserProviderRuntimeRegistration,
    lifetime: AbortSignal,
  ): BrowserProviderRuntimeBinding {
    validateBrowserProviderScope(registration.scope);
    const profile = normalizeBrowserProviderProfile(registration.profile);
    const title = registration.title?.trim();
    if (title !== undefined && (title.length < 1 || title.length > 200))
      throw new Error('The browser provider runtime title is invalid.');
    const capabilities = normalizeBrowserProviderCapabilities(
      registration.capabilities ?? registration.executor.capabilities,
    );
    return cloneBrowserProviderRuntimeBinding({
      selectionId,
      title: title || `${profile.providerId} · ${profile.resource}`,
      scope: registration.scope,
      profile,
      capabilities,
      executor: registration.executor as BrowserProviderQueryExecutor,
      lifetime,
    });
  }
}
