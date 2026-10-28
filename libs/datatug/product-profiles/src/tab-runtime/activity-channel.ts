/**
 * The framework-free in-memory activity channel of the walkthrough runtime.
 *
 * Generic product components publish the nine ordinary `/1` signals here and
 * the walkthrough driver subscribes. This module owns no history, replay queue,
 * timer, DOM event, storage, analytics or network path. A signal is delivered
 * synchronously to the listeners that exist at the start of that publication,
 * and retained nowhere afterwards. Publishing with no listener is a no-op, not
 * an error.
 *
 * Isolation rules:
 *
 * - The caller's payload is deep-copied before delivery, so mutating the object
 *   it passed in cannot change what listeners saw or what a later publication
 *   carries.
 * - Every listener receives its own deeply frozen snapshot, so one listener
 *   cannot mutate another listener's payload or the canonical publication.
 *
 * Dispatch rules (all deterministic and covered by specs):
 *
 * - Listeners run in subscription order.
 * - A subscription created during a publication first receives the next
 *   publication, never the one in progress.
 * - A subscription removed before its turn is skipped; one already called has
 *   already received the current signal.
 * - A reentrant `publish()` from a listener delivers the nested signal
 *   immediately, before the remaining listeners of the outer signal.
 * - A listener error is contained: the remaining listeners still run and the
 *   publication result reports the failure count. The channel never logs.
 */
export const WALKTHROUGH_ACTIVITY_SIGNALS = [
  'route.loaded',
  'parameter.set',
  'record.selected',
  'query.completed',
  'panel.opened',
  'filter.applied',
  'check.completed',
  'incident.opened',
  'board-tutorial.progress',
] as const;

export type WalkthroughActivitySignal =
  (typeof WALKTHROUGH_ACTIVITY_SIGNALS)[number];

/**
 * Exact structural project identity carried by every signal. It mirrors the
 * full store/project identity (including the optional Space, transport and
 * branch fields) and is deliberately not the smaller project-address ref.
 */
export interface WalkthroughActivityProject {
  readonly storeId: string;
  readonly projectId: string;
  readonly spaceID?: string;
  readonly projectApi?: 'cloud' | 'local';
  readonly branch?: string;
}

/** The lossless JSON scalar shape accepted by the walkthrough declaration. */
export type WalkthroughActivityScalar =
  | { readonly kind: 'null' }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'number'; readonly lexeme: string }
  | { readonly kind: 'string'; readonly value: string };

export interface WalkthroughTableIdentity {
  readonly kind: 'table';
  readonly source: string;
  readonly table: string;
}

export interface WalkthroughQueryIdentity {
  readonly kind: 'query';
  readonly queryId: string;
}

/** A selected record belongs to a table or to a saved query's results, never both. */
export type WalkthroughRecordAsset =
  | WalkthroughTableIdentity
  | WalkthroughQueryIdentity;

/** A panel names the record key when it opened on one record. */
export interface WalkthroughPanelTableIdentity
  extends WalkthroughTableIdentity {
  readonly key?: Readonly<Record<string, WalkthroughActivityScalar>>;
}

export type WalkthroughPanelAsset =
  | WalkthroughPanelTableIdentity
  | WalkthroughQueryIdentity;

export interface WalkthroughIncidentReference {
  readonly storeId: string;
  readonly incidentId: string;
}

export type WalkthroughParameterOwner = 'query' | 'board' | 'card';

export type WalkthroughPanel =
  | 'related'
  | 'record-details'
  | 'query-inspection'
  | 'log-entry';

export interface RouteLoadedActivity {
  readonly signal: 'route.loaded';
  readonly project: WalkthroughActivityProject;
  readonly routeKind: string;
  readonly assetIds: readonly string[];
}

export interface ParameterSetActivity {
  readonly signal: 'parameter.set';
  readonly project: WalkthroughActivityProject;
  readonly owner: WalkthroughParameterOwner;
  readonly ownerId: string;
  readonly name: string;
  readonly value: WalkthroughActivityScalar;
}

export interface RecordSelectedActivity {
  readonly signal: 'record.selected';
  readonly project: WalkthroughActivityProject;
  readonly asset: WalkthroughRecordAsset;
  /** Column → value of the selected record's key. */
  readonly key: Readonly<Record<string, WalkthroughActivityScalar>>;
  /** Field → value of the selected row; local only. */
  readonly row: Readonly<Record<string, WalkthroughActivityScalar>>;
}

export interface QueryCompletedActivity {
  readonly signal: 'query.completed';
  readonly project: WalkthroughActivityProject;
  readonly queryId: string;
  readonly ok: boolean;
  readonly rowCount: number;
}

export interface PanelOpenedActivity {
  readonly signal: 'panel.opened';
  readonly project: WalkthroughActivityProject;
  readonly panel: WalkthroughPanel;
  readonly asset: WalkthroughPanelAsset;
}

export interface FilterAppliedActivity {
  readonly signal: 'filter.applied';
  readonly project: WalkthroughActivityProject;
  readonly source: string;
  readonly stream?: string;
  readonly field: string;
  readonly value: WalkthroughActivityScalar;
}

export interface CheckCompletedActivity {
  readonly signal: 'check.completed';
  readonly project: WalkthroughActivityProject;
  readonly checkId: string;
  readonly outcome: 'pass' | 'fail';
}

export interface IncidentOpenedActivity {
  readonly signal: 'incident.opened';
  readonly project: WalkthroughActivityProject;
  readonly incident: WalkthroughIncidentReference;
}

export interface BoardTutorialProgressActivity {
  readonly signal: 'board-tutorial.progress';
  readonly project: WalkthroughActivityProject;
  readonly boardId: string;
  readonly complete: boolean;
  readonly cards: readonly string[];
}

export type WalkthroughActivity =
  | RouteLoadedActivity
  | ParameterSetActivity
  | RecordSelectedActivity
  | QueryCompletedActivity
  | PanelOpenedActivity
  | FilterAppliedActivity
  | CheckCompletedActivity
  | IncidentOpenedActivity
  | BoardTutorialProgressActivity;

export type WalkthroughActivityListener = (
  activity: WalkthroughActivity,
) => void;

export interface WalkthroughActivitySubscription {
  /** Idempotent: the second and later calls change nothing. */
  unsubscribe(): void;
}

export interface WalkthroughActivityPublishResult {
  readonly delivered: number;
  readonly failed: number;
}

interface SubscriptionRecord {
  readonly listener: WalkthroughActivityListener;
  active: boolean;
}

function cloneSnapshot<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item: unknown) => cloneSnapshot(item)) as T;
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    // `Object.defineProperty` (not assignment) so a legitimate own `__proto__`
    // row column stays data instead of replacing the copy's prototype.
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      Object.defineProperty(copy, key, {
        value: cloneSnapshot(source[key]),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return copy as T;
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * One synchronous publisher. Construct one per app runtime; the channel keeps
 * only its current subscriptions, never delivered payloads.
 */
export class WalkthroughActivityChannel {
  readonly #subscriptions: SubscriptionRecord[] = [];

  get listenerCount(): number {
    let count = 0;
    for (const subscription of this.#subscriptions) {
      if (subscription.active) count += 1;
    }
    return count;
  }

  subscribe(
    listener: WalkthroughActivityListener,
  ): WalkthroughActivitySubscription {
    const record: SubscriptionRecord = { listener, active: true };
    this.#subscriptions.push(record);
    return {
      unsubscribe: () => {
        if (!record.active) return;
        record.active = false;
        const index = this.#subscriptions.indexOf(record);
        if (index >= 0) this.#subscriptions.splice(index, 1);
      },
    };
  }

  publish(activity: WalkthroughActivity): WalkthroughActivityPublishResult {
    // The caller's object can still be mutated after this line; delivery and
    // reentrant publications only ever see this owned snapshot.
    const snapshot = deepFreeze(cloneSnapshot(activity));
    const delivery = [...this.#subscriptions];
    let delivered = 0;
    let failed = 0;
    for (const subscription of delivery) {
      if (!subscription.active) continue;
      try {
        subscription.listener(deepFreeze(cloneSnapshot(snapshot)));
        delivered += 1;
      } catch {
        // One listener's failure must not starve the others. The channel is
        // deliberately silent: no console call, no analytics, no rethrow.
        failed += 1;
      }
    }
    return { delivered, failed };
  }
}
