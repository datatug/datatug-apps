import { HttpClient } from '@angular/common/http';
import {
  Injectable,
  Signal,
  WritableSignal,
  computed,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Observable, finalize, map, shareReplay, tap, throwError } from 'rxjs';
import { AgentInfo } from '../../contract/types';
import { decodeAgentInfo } from '@sneat/datatug-semantic/worker-contract';
import {
  DATATUG_AGENT_BASE_URL,
  DATATUG_AGENT_PROBE_ALLOWED,
} from '../tokens/datatug-agent-base-url.token';

/** A cached, reactive identity view for one explicit DataTug agent base URL. */
export interface AgentContextHandle {
  readonly info: Signal<AgentInfo | undefined>;
  readonly securityContextId: Signal<string | undefined>;
  refresh(): Observable<AgentInfo>;
}

interface CachedAgentContext {
  readonly baseUrl: string;
  readonly infoSignal: WritableSignal<AgentInfo | undefined>;
  readonly handle: AgentContextHandle;
  refreshing?: Observable<AgentInfo>;
  /** `agent-info` has been requested at least once (the best-effort first fetch, or a refresh). */
  started?: boolean;
}

/**
 * Owns `GET /datatug/agent-info` and the `securityContextId` every scoped call in the
 * appendix must carry (datatug/datatug: spec/features/core-investigation-loop/
 * api-contract.md "Scope and identity"). An ID is a staleness check, never
 * authentication — the server responds `STALE_CONTEXT` after a principal/policy-session
 * change, which callers handle by calling {@link refresh} again (a fresh ID) and clearing
 * any principal-scoped Investigation Context state (`InvestigationContextService.clear()`)
 * before retrying. Plan Task 12 cuts this over only as far as the wire boundary needs;
 * full typed-context isolation (conflicts, late-response discard, reactive store-change
 * binding) is Task 15's job.
 *
 * Deliberately separate from `libs/datatug/main`'s pre-existing `AgentStateService`
 * (`{version, uptimeMinutes}`, a 10s "is an agent even running" poller for UI display) —
 * that concern predates and is orthogonal to the normative contract's `AgentInfo` shape
 * (`principal`, `securityContextId`, `projects`, `capabilities`). Unifying the two agent-info
 * fetchers into one is flagged as a follow-up, not done here, to avoid widening this cut-over
 * into an unrelated "is the agent running" UX (see this stream's PR body inventory).
 */
@Injectable({ providedIn: 'root' })
export class AgentContextService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(DATATUG_AGENT_BASE_URL);
  private readonly probeAllowed = inject(DATATUG_AGENT_PROBE_ALLOWED);
  private readonly contexts = new Map<string, CachedAgentContext>();
  /** Not fetched at construction: injecting this service (every project page does) must not call a local agent. */
  private readonly defaultState = this.cachedContext(this.baseUrl);

  /**
   * The default agent's identity, `undefined` until its first fetch resolves. Reading it is what starts that fetch,
   * on a page the default agent can serve ({@link DATATUG_AGENT_PROBE_ALLOWED}); a read elsewhere starts nothing, and
   * a later read on such a page still does.
   */
  get info(): Signal<AgentInfo | undefined> {
    this.startDefault();
    return this.defaultState.handle.info;
  }

  get securityContextId(): Signal<string | undefined> {
    this.startDefault();
    return this.defaultState.handle.securityContextId;
  }

  /**
   * Returns one stable reactive handle per normalized agent base URL. The first
   * lookup starts a best-effort `agent-info` fetch, so a cold deep-link can wait
   * for the identity belonging to the same agent it will call.
   */
  contextFor(baseUrl: string): AgentContextHandle {
    const state = this.cachedContext(baseUrl);
    this.start(state);
    return state.handle;
  }

  private cachedContext(baseUrl: string): CachedAgentContext {
    const normalizedBaseUrl = normalizeBaseUrl(baseUrl);
    const cached = this.contexts.get(normalizedBaseUrl);
    if (cached) {
      return cached;
    }
    const infoSignal = signal<AgentInfo | undefined>(undefined);
    const handle: AgentContextHandle = {
      info: infoSignal.asReadonly(),
      securityContextId: computed(() => infoSignal()?.securityContextId),
      refresh: () => this.refreshKnownContext(normalizedBaseUrl),
    };
    const state: CachedAgentContext = {
      baseUrl: normalizedBaseUrl,
      infoSignal,
      handle,
    };
    this.contexts.set(normalizedBaseUrl, state);
    return state;
  }

  private startDefault(): void {
    if (!this.defaultState.started && this.probeAllowed())
      this.start(this.defaultState);
  }

  /** The best-effort first fetch, once per context. Untracked: a read inside a computed or effect may start it. */
  private start(state: CachedAgentContext): void {
    if (state.started) return;
    untracked(() =>
      this.refreshContext(state).subscribe({ error: () => undefined }),
    );
  }

  /** `GET /datatug/agent-info` — call again after a `STALE_CONTEXT` response to obtain a
   * fresh `securityContextId` before retrying the failed call. */
  refresh(baseUrl = this.baseUrl): Observable<AgentInfo> {
    return this.contextFor(baseUrl).refresh();
  }

  private refreshKnownContext(baseUrl: string): Observable<AgentInfo> {
    const state = this.contexts.get(baseUrl);
    if (!state) {
      throw new Error(`No cached DataTug agent context for ${baseUrl}.`);
    }
    return this.refreshContext(state);
  }

  private refreshContext(state: CachedAgentContext): Observable<AgentInfo> {
    state.started = true;
    if (state.refreshing) {
      return state.refreshing;
    }
    if (!hasHttpOrigin(state.baseUrl)) {
      return throwError(
        () => new Error('No HTTP(S) DataTug agent is configured for this page.'),
      );
    }
    const request = this.http.get<unknown>(`${state.baseUrl}/agent-info`).pipe(
      map((raw) => decodeAgentInfo(raw)),
      tap((info) => state.infoSignal.set(info)),
      finalize(() => {
        if (state.refreshing === request) {
          state.refreshing = undefined;
        }
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    state.refreshing = request;
    return request;
  }
}

function hasHttpOrigin(baseUrl: string): boolean {
  try {
    const schemeRelative = baseUrl.startsWith('//');
    const pageProtocol = globalThis.location?.protocol;
    if (
      schemeRelative &&
      pageProtocol !== 'http:' &&
      pageProtocol !== 'https:'
    ) {
      return false;
    }
    // `getStoreUrl()` intentionally returns protocol-relative agent origins for
    // bare host:port local stores. Resolve those only against a real HTTP(S)
    // browser page; don't assume a scheme in non-browser contexts.
    const url = new URL(
      schemeRelative ? `${pageProtocol}${baseUrl}` : baseUrl,
    );
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/u, '');
  if (!normalized) {
    throw new Error('DataTug agent base URL is required.');
  }
  return normalized;
}
