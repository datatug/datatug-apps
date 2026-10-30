import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import {
  ContextCondition,
  Fact,
  FactLayer,
  FactRole,
  TypedValue,
} from '../../contract/types';
import { decodeFact } from '@sneat/datatug-semantic/worker-contract';
import {
  describeCondition,
  factValues,
  toTypedValue,
  SemanticValue,
} from '@sneat/datatug-semantic/worker-contract';
import { DATATUG_AGENT_BASE_URL } from '../tokens/datatug-agent-base-url.token';
import { EntityFieldRef } from '../models/models';

/**
 * Identifies one isolated Investigation Context basket — api-contract.md "Binding and
 * context behavior": "Context is isolated by agent URL/project/environment/
 * securityContextId. Switching scope clears active bindings and opens that scope's own
 * empty or retained local context; it never imports facts automatically." `agentUrl`
 * comes from {@link DATATUG_AGENT_BASE_URL} (already normalized — see that token's own
 * doc comment), not a caller-supplied string, so two callers pointed at the same agent
 * can never disagree about which basket they mean.
 */
export interface ContextScope {
  readonly agentUrl: string;
  readonly project: string;
  readonly environment: string;
  readonly securityContextId: string;
}

/** Stable string key for a {@link ContextScope} — used for the storage map and for
 * comparing two scopes for equality. NUL-joined (`'\0'`) so no field value containing the
 * delimiter used elsewhere (`|`, `:`) can collide two distinct scopes into one key. */
export function scopeKey(scope: ContextScope): string {
  return [
    scope.agentUrl,
    scope.project,
    scope.environment,
    scope.securityContextId,
  ].join('\0');
}

/** `true` when both scopes name the same isolated basket. `undefined` compares equal
 * only to `undefined` (both "no scope yet"). */
export function scopesEqual(
  a: ContextScope | undefined,
  b: ContextScope | undefined,
): boolean {
  if (!a || !b) {
    return a === b;
  }
  return scopeKey(a) === scopeKey(b);
}

/** Comparison operator for a context variable — founder ruling 2026-09-10 (S156):
 * "should have form to add context variable for selected Entity.Field with conditions
 * like ==, >, >=, etc." `'=='` is the default. This type now lives on the wire
 * {@link Fact} shape itself (`../../contract/types.ts`, `Fact.condition` — see the hub
 * contract amendment `spec/features/core-investigation-loop/api-contract.md`); it is
 * re-exported here for backward-compatible imports, since `ContextItem extends Fact`
 * already inherits the field. `queries/applicable`/`exec/run_query` now receive
 * `condition` for real (via {@link contextItemToFact}) — an agent that doesn't
 * implement conditions must leave a non-`'=='` fact unbound rather than apply it as
 * equality (api-contract.md's compatibility rule). */
export type { ContextCondition } from '../../contract/types';

const DEFAULT_CONDITION = '==' as const;

/** Input to {@link InvestigationContextService.addValue} — a UI-local semantic value
 * (grid cell, related-lookup row, manual entry). Wrapped as a wire {@link Fact}
 * (`origin` fixed to `'context'`, `enabled: true`) at storage time — Task 15 item 2
 * ("InvestigationContextService holds Fact[] (contract shape) per scope"). */
export interface ContextItemInput {
  readonly entityField: EntityFieldRef;
  /** The single value; required for every condition except `'in'`. For `'like'` it must
   * be a string (the SQL LIKE pattern). */
  readonly value?: SemanticValue;
  /** The member list; required and non-empty when `condition === 'in'`, forbidden
   * otherwise. Duplicates are dropped (typed equality), order is kept. */
  readonly values?: readonly SemanticValue[];
  readonly label: string;
  /** Where this value came from, e.g. `"grid"`, a related-lookup id, `"manual"` for the
   * Investigation Context page's own "Add a context variable" form. */
  readonly source: string;
  /** Defaults to `'=='` (equality) — every pre-existing caller (grid "Add to context",
   * related-lookup rows) never sets this and keeps meaning equality, unchanged. */
  readonly condition?: ContextCondition;
  readonly role?: FactRole;
  readonly layer?: FactLayer;
}

/** REQ:context-basket — one Investigation Context entry: a wire {@link Fact} (so its
 * `entity`/`field`/`value`/`condition`/`origin`/`enabled` need no re-wrapping — see
 * {@link contextItemToFact} for the exact narrowing used before it reaches
 * `queries/applicable`/`exec/run_query`) plus UI-local display metadata. */
export type ContextItem = Fact & ContextItemDisplay;

interface ContextItemDisplay {
  readonly label: string;
  readonly source: string;
  readonly addedAt: string;
  /** See {@link ContextCondition} — always populated (`'=='` when the caller didn't
   * specify one), never `undefined`, so every render site can show it uniformly.
   * Narrows back to Fact's OPTIONAL `condition?` when serialised — see
   * {@link contextItemToFact}. */
  readonly condition: ContextCondition;
  /** Explicit opt-in required before an overlay participates in query binding. */
  readonly selectedForBinding?: boolean;
}

/** Whether an agent can be sent this context item as a wire fact. No datatug-cli agent
 * understands `in` or `like` yet (v0.46.0 answers 400 `unknown field "values"`, which
 * fails the whole applicable-queries call), so per the api-contract rule that an
 * unsupported condition stays unbound the client withholds them (lane/lead assumption —
 * drop this once an agent supports them). */
export function isAgentSendableCondition(
  item: Pick<ContextItem, 'condition'>,
): boolean {
  return item.condition !== 'in' && item.condition !== 'like';
}

/** Narrows a {@link ContextItem} to the exact wire {@link Fact} shape — the boundary
 * where a context basket entry becomes a request payload for `queries/applicable`/
 * `exec/run_query`. `condition` is included only when it differs from the default
 * (`'=='`), so a plain equality item serialises byte-for-byte exactly as it always
 * has — see api-contract.md's `Fact.condition` paragraph for the compatibility rule
 * this preserves for an agent that doesn't implement conditions (it must leave a
 * non-`'=='` fact unbound and report it unbound, never apply it as equality). */
export function contextItemToFact(item: ContextItem): Fact {
  const base = {
    id: item.id,
    entity: item.entity,
    field: item.field,
    origin: item.origin,
    enabled: item.enabled,
    ...(item.physical ? { physical: item.physical } : {}),
    ...(item.mapping ? { mapping: item.mapping } : {}),
    ...(item.role ? { role: item.role } : {}),
    ...(item.layer ? { layer: item.layer } : {}),
  };
  if (item.condition === 'in') {
    return { ...base, condition: 'in', values: item.values };
  }
  return {
    ...base,
    value: item.value,
    ...(item.condition !== DEFAULT_CONDITION
      ? { condition: item.condition }
      : {}),
  };
}

/** The subset of a query parameter's shape {@link InvestigationContextService.bindingsFor} needs. */
export interface SemanticParameterRef {
  readonly id: string;
  readonly meta?: EntityFieldRef;
}

/** A candidate binding {@link InvestigationContextService.bindingsFor} found for a parameter. */
export interface ParameterBinding {
  readonly parameterId: string;
  readonly entityField: EntityFieldRef;
  readonly value: SemanticValue;
  readonly label: string;
  readonly source: string;
  readonly contextItemId: string;
}

const STORAGE_KEY_PREFIX = 'datatug.investigationContext.v2.';

/** `5 !== "5"` — see `binding-resolver.ts`'s identical comment; this service enforces
 * the same typed-distinctness rule when deciding whether an added value is "already
 * present" (REQ:context-basket idempotency) rather than comparing display strings. */
function typedValuesEqual(a: TypedValue, b: TypedValue): boolean {
  return a.type === b.type && a.value === b.value;
}

function typedValueSetsEqual(
  a: readonly TypedValue[],
  b: readonly TypedValue[],
): boolean {
  return (
    a.length === b.length &&
    a.every((x) => b.some((y) => typedValuesEqual(x, y)))
  );
}

/** Drops typed duplicates, keeping first-seen order. */
function dedupeTypedValues(values: readonly TypedValue[]): TypedValue[] {
  const out: TypedValue[] = [];
  for (const v of values) {
    if (!out.some((x) => typedValuesEqual(x, v))) {
      out.push(v);
    }
  }
  return out;
}

function itemMatches(
  item: ContextItem,
  entityField: EntityFieldRef,
  values: readonly TypedValue[],
  condition: ContextCondition,
  layer: FactLayer | undefined,
): boolean {
  return (
    item.entity === entityField.entity &&
    item.field === entityField.field &&
    item.condition === condition &&
    normalizedFactLayer(item.layer) === normalizedFactLayer(layer) &&
    typedValueSetsEqual(factValues(item), values)
  );
}

function contextItemId(
  entityField: EntityFieldRef,
  values: readonly TypedValue[],
  condition: ContextCondition,
  layer: FactLayer | undefined,
): string {
  // Includes the TypedValue's own `type` (not just its display value) so 5 (integer)
  // and "5" (string) never collide into the same context-item id — see this file's
  // header and binding-resolver.ts's typedValuesEqual. The condition is folded in only
  // when it isn't the default (`'=='`) so every pre-existing id (grid/related-lookup
  // adds, always equality) is byte-for-byte unchanged — e.g. `Age > 5` and `Age >= 5`
  // get distinct ids from each other and from the default-equality `Age = 5`, while
  // `Age = 5` keeps the exact id it always had. An `in` id lists its members sorted, so
  // the same set typed in a different order is the same item.
  const conditionTag = condition === DEFAULT_CONDITION ? '' : condition;
  const layerTag =
    normalizedFactLayer(layer) === 'canonical' ? '' : `@${layer}`;
  const head = `${entityField.entity}.${entityField.field}${conditionTag}${layerTag}`;
  if (condition === 'in') {
    const members = values
      .map((v) => `${v.type}=${JSON.stringify(v.value)}`)
      .toSorted();
    return `${head}:[${members.join(',')}]`;
  }
  const value = values[0];
  return `${head}:${value.type}=${JSON.stringify(value.value)}`;
}

export function normalizedFactLayer(layer: FactLayer | undefined): FactLayer {
  return layer ?? 'canonical';
}

export function isOverlayFact(item: Pick<Fact, 'layer'>): boolean {
  return normalizedFactLayer(item.layer) !== 'canonical';
}

export function isFactSelectedForBinding(item: ContextItem): boolean {
  return !isOverlayFact(item) || item.selectedForBinding === true;
}

/**
 * REQ:context-basket — the Investigation Context ("basket", A3: internal name only).
 * An ordered, per-{@link ContextScope} set of semantic values the user explicitly
 * added, each removable and independently disable-able without being removed.
 *
 * Task 15 item 2 ("typed context store keyed by scope"): storage is one `Fact[]`
 * basket per `{agentUrl, project, environment, securityContextId}` — switching scope
 * (via {@link setScope}) never copies facts from another scope; each scope's basket is
 * loaded from (and persisted to) its own `sessionStorage` key, so it's retained across
 * a scope switch-and-back within the same tab but never shared across scopes or tabs
 * (`sessionStorage` is per-tab by browser spec — the "a new tab starts empty" half of
 * api-contract.md's context-isolation paragraph; see this file's own ASSUMPTION note).
 *
 * REQ:no-hidden-filters — this service NEVER filters, binds, or otherwise constrains a
 * query on its own. {@link bindingsFor} only reports candidate bindings; a caller (a
 * query page, via `binding-resolver.ts`) decides whether to show and apply them before
 * running.
 *
 * ASSUMPTION (Task 15, mine, challengeable): storage stays `sessionStorage`
 * (per-scope-keyed, not a single global key as before) rather than adding an explicit
 * cross-tab "import shared state" action. `sessionStorage` is already per-tab in every
 * browser, so "a new tab starts without another tab's context" (api-contract.md) holds
 * for free; an explicit import affordance for Epilogue B (share/replay) is real product
 * surface the brief doesn't ask this lane to build, and is left as a follow-up.
 */
@Injectable({ providedIn: 'root' })
export class InvestigationContextService {
  private readonly agentUrl = inject(DATATUG_AGENT_BASE_URL);

  private readonly scopeSignal = signal<ContextScope | undefined>(undefined);
  /** `undefined` until the first {@link setScope} call — no request can have a Scope to
   * carry yet, so there is nothing to isolate against. */
  readonly scope: Signal<ContextScope | undefined> =
    this.scopeSignal.asReadonly();

  /** One basket per scope key, loaded lazily (see {@link setScope}) — never all loaded
   * eagerly, since most sessions only ever touch one or two scopes. */
  private readonly basketsSignal = signal<
    ReadonlyMap<string, readonly ContextItem[]>
  >(new Map());

  /** The *current scope's* items, disabled items included. Empty before the first
   * {@link setScope} call. */
  readonly items: Signal<readonly ContextItem[]> = computed(() => {
    const scope = this.scopeSignal();
    if (!scope) {
      return [];
    }
    return this.basketsSignal().get(scopeKey(scope)) ?? [];
  });

  /** Count of *enabled* items in the current scope — what the collapsed context
   * indicator on every screen shows. */
  readonly enabledCount: Signal<number> = computed(
    () => this.items().filter((item) => item.enabled).length,
  );
  private readonly promotionRevisionSignal = signal(0);
  /** Changes only after a server-confirmed promotion adds a canonical copy. */
  readonly promotionRevision = this.promotionRevisionSignal.asReadonly();

  /**
   * Switches the active scope (REQ:context-basket / api-contract.md "Switching scope
   * clears active bindings and opens that scope's own empty or retained local
   * context"). A no-op if `scope` names the same basket already active — callers may
   * call this on every render/effect tick without thrashing storage reads. `agentUrl`
   * defaults to {@link DATATUG_AGENT_BASE_URL}; cross-agent routes pass their explicit
   * normalized base URL so facts never cross an agent boundary.
   */
  setScope(
    scope: Omit<ContextScope, 'agentUrl'> | ContextScope,
    agentUrl?: string,
  ): void {
    const next: ContextScope = {
      ...scope,
      agentUrl: normalizedAgentUrl(
        agentUrl ?? ('agentUrl' in scope ? scope.agentUrl : this.agentUrl),
      ),
    };
    if (scopesEqual(this.scopeSignal(), next)) {
      return;
    }
    this.scopeSignal.set(next);
    this.ensureLoaded(next);
  }

  /** `true` when `scope` names the currently active basket — the late-response-discard
   * gate a caller uses before applying a Scope-bearing response: `if
   * (!investigationContext.isCurrentScope(requestScope)) return;` (api-contract.md
   * "Requests/responses carry the requested scope internally; late responses from
   * another scope are discarded."). Takes the same `Omit<ContextScope, 'agentUrl'>`
   * shape as {@link setScope}; a cross-agent caller passes the same explicit URL
   * to both methods. */
  isCurrentScope(
    scope: Omit<ContextScope, 'agentUrl'> | ContextScope,
    agentUrl?: string,
  ): boolean {
    return scopesEqual(this.scopeSignal(), {
      ...scope,
      agentUrl: normalizedAgentUrl(
        agentUrl ?? ('agentUrl' in scope ? scope.agentUrl : this.agentUrl),
      ),
    });
  }

  /** Adds a semantic value to the *current* scope's basket; a no-op (returns the
   * existing item) for an already-present `entityField` + typed value pair — typed
   * equality, not display-string equality (5 ≠ "5"). Does nothing (returns a transient,
   * unstored item) if no scope is active yet. */
  addValue(input: ContextItemInput): ContextItem {
    const scope = this.scopeSignal();
    const condition = input.condition ?? DEFAULT_CONDITION;
    const typedValues = typedValuesForInput(input, condition);
    const layer = input.layer;
    const id = contextItemId(input.entityField, typedValues, condition, layer);
    const build = (): ContextItem => {
      const common = {
        id,
        entity: input.entityField.entity,
        field: input.entityField.field,
        origin: 'context' as const,
        enabled: true,
        label: input.label,
        source: input.source,
        addedAt: new Date().toISOString(),
        ...(input.role ? { role: input.role } : {}),
        ...(layer ? { layer } : {}),
      };
      return condition === 'in'
        ? { ...common, condition, values: typedValues }
        : { ...common, condition, value: typedValues[0] };
    };
    if (!scope) {
      // No scope yet — nothing to key storage by. Same shape as a stored item so
      // callers don't need a special case, but never persisted.
      return build();
    }
    const key = scopeKey(scope);
    const existingItems = this.basketsSignal().get(key) ?? [];
    const existing = existingItems.find((item) =>
      itemMatches(item, input.entityField, typedValues, condition, layer),
    );
    if (existing) {
      return existing;
    }
    const item = build();
    this.setBasket(key, [...existingItems, item]);
    return item;
  }

  /** Removes a value from the current scope's basket entirely. */
  removeValue(id: string, layer?: FactLayer): void {
    this.updateCurrentBasket((items) =>
      items.filter((item) => !factMatchesIdentity(item, id, layer)),
    );
  }

  /** Temporarily enables/disables a value without removing it (REQ:context-basket). */
  setEnabled(id: string, enabled: boolean, layer?: FactLayer): void {
    this.updateCurrentBasket((items) =>
      items.map((item) =>
        factMatchesIdentity(item, id, layer) ? { ...item, enabled } : item,
      ),
    );
  }

  setMetadata(
    id: string,
    role: FactRole | undefined,
    layer: FactLayer,
    currentLayer?: FactLayer,
  ): void {
    this.updateCurrentBasket((items) =>
      items.map((item) =>
        factMatchesIdentity(item, id, currentLayer)
          ? {
              ...item,
              ...(role ? { role } : { role: undefined }),
              ...(layer === 'canonical' ? { layer: undefined } : { layer }),
              ...(layer === 'canonical'
                ? { selectedForBinding: undefined }
                : {}),
            }
          : item,
      ),
    );
  }

  setOverlaySelectedForBinding(
    id: string,
    layer: FactLayer,
    selected: boolean,
  ): void {
    this.updateCurrentBasket((items) =>
      items.map((item) =>
        factMatchesIdentity(item, id, layer) && isOverlayFact(item)
          ? { ...item, selectedForBinding: selected || undefined }
          : item,
      ),
    );
  }

  /** Applies a server-confirmed promotion locally only after append succeeded. */
  applyPromotion(id: string, layer: FactLayer, role: FactRole): void {
    const source = this.items().find(
      (item) => item.id === id && normalizedFactLayer(item.layer) === layer,
    );
    if (!source || !isOverlayFact(source)) {
      return;
    }
    if (
      this.items().some(
        (item) =>
          item.id === id && normalizedFactLayer(item.layer) === 'canonical',
      )
    ) {
      return;
    }
    const canonical: ContextItem = {
      ...source,
      layer: undefined,
      role,
      selectedForBinding: undefined,
      id: source.id,
      label: `${source.entity}.${source.field} ${describeCondition(source.condition, factValues(source))}`,
      source: `promoted from ${layer}`,
      addedAt: new Date().toISOString(),
    };
    this.promotionRevisionSignal.update((revision) => revision + 1);
    this.updateCurrentBasket((items) => [...items, canonical]);
  }

  /** Clears the current scope's whole basket (e.g. after `STALE_CONTEXT`, or "start a
   * new investigation"). Never touches another scope's basket. */
  clear(): void {
    this.updateCurrentBasket(() => []);
  }

  /**
   * REQ:parameter-auto-binding (context half) — for each of `parameters` that carries
   * semantic `meta`, reports the *enabled* context value it would bind from, if any, in
   * the current scope. Purely informational: it never mutates a query. The caller must
   * show the binding (with its origin) before running, and let the user clear or
   * override it (REQ:no-hidden-filters, REQ:parameter-auto-binding).
   *
   * Picks the first enabled match per parameter for backward-compatible callers that
   * don't need ambiguity detection; `binding-resolver.ts`'s `resolveBindings` (fed
   * directly from {@link items}, filtered to enabled) is the full precedence/ambiguity/
   * conflict engine Task 15 item 3 adds — new call sites should prefer that.
   */
  bindingsFor(
    parameters: readonly SemanticParameterRef[],
  ): readonly ParameterBinding[] {
    const enabled = this.items().filter(
      (item) => item.enabled && isFactSelectedForBinding(item),
    );
    const bindings: ParameterBinding[] = [];
    for (const parameter of parameters) {
      const meta = parameter.meta;
      if (!meta) {
        continue;
      }
      const match = enabled.find(
        (item) => item.entity === meta.entity && item.field === meta.field,
      );
      if (match) {
        bindings.push({
          parameterId: parameter.id,
          entityField: { entity: match.entity, field: match.field },
          value: fromStoredValue(match),
          label: match.label,
          source: match.source,
          contextItemId: match.id,
        });
      }
    }
    return bindings;
  }

  private updateCurrentBasket(
    update: (items: readonly ContextItem[]) => readonly ContextItem[],
  ): void {
    const scope = this.scopeSignal();
    if (!scope) {
      return;
    }
    const key = scopeKey(scope);
    const current = this.basketsSignal().get(key) ?? [];
    this.setBasket(key, update(current));
  }

  private setBasket(key: string, items: readonly ContextItem[]): void {
    const next = new Map(this.basketsSignal());
    next.set(key, items);
    this.basketsSignal.set(next);
    this.persist(key, items);
  }

  /** Loads `scope`'s basket from `sessionStorage` into {@link basketsSignal} if it
   * isn't already cached in memory — "retained local context" (api-contract.md), never
   * imported from another scope. */
  private ensureLoaded(scope: ContextScope): void {
    const key = scopeKey(scope);
    if (this.basketsSignal().has(key)) {
      return;
    }
    const restored = this.restore(key);
    const next = new Map(this.basketsSignal());
    next.set(key, restored);
    this.basketsSignal.set(next);
  }

  private restore(key: string): readonly ContextItem[] {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY_PREFIX + key);
      if (!raw) {
        return [];
      }
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      // One undecodable item (written by an older build, hand-edited) is dropped on
      // its own; it must not discard the rest of the scope's basket.
      const items: ContextItem[] = [];
      parsed.forEach((stored, index) => {
        try {
          items.push(decodeStoredContextItem(stored, index));
        } catch {
          // dropped
        }
      });
      return items;
    } catch {
      // sessionStorage unavailable (private mode, SSR, or a full quota) or corrupted
      // JSON — start empty rather than throwing.
      return [];
    }
  }

  private persist(key: string, items: readonly ContextItem[]): void {
    try {
      sessionStorage.setItem(STORAGE_KEY_PREFIX + key, JSON.stringify(items));
    } catch {
      // Same as above: in-memory state still works even if it can't be persisted.
    }
  }
}

function factMatchesIdentity(
  item: ContextItem,
  id: string,
  layer: FactLayer | undefined,
): boolean {
  return (
    item.id === id &&
    (layer === undefined || normalizedFactLayer(item.layer) === layer)
  );
}

function decodeStoredContextItem(value: unknown, index: number): ContextItem {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`context[${index}] must be an object`);
  }
  const object = value as Record<string, unknown>;
  const allowed = [
    'id',
    'entity',
    'field',
    'value',
    'values',
    'condition',
    'origin',
    'physical',
    'mapping',
    'role',
    'layer',
    'enabled',
    'label',
    'source',
    'addedAt',
    'selectedForBinding',
  ];
  if (Object.keys(object).some((key) => !allowed.includes(key))) {
    throw new Error(`context[${index}] has unknown fields`);
  }
  const { label, source, addedAt, selectedForBinding, ...factValue } = object;
  const fact = decodeFact(factValue, `context[${index}]`);
  if (
    typeof label !== 'string' ||
    !label.trim() ||
    typeof source !== 'string' ||
    !source.trim() ||
    typeof addedAt !== 'string' ||
    Number.isNaN(Date.parse(addedAt)) ||
    (selectedForBinding !== undefined &&
      typeof selectedForBinding !== 'boolean') ||
    (selectedForBinding === true &&
      normalizedFactLayer(fact.layer) === 'canonical')
  ) {
    throw new Error(`context[${index}] has invalid display metadata`);
  }
  const display = {
    label,
    source,
    addedAt,
    ...(selectedForBinding ? { selectedForBinding: true as const } : {}),
  };
  if (fact.condition === 'in') {
    return { ...fact, ...display };
  }
  return {
    ...fact,
    condition: fact.condition ?? DEFAULT_CONDITION,
    ...display,
  };
}

function normalizedAgentUrl(agentUrl: string): string {
  return agentUrl.replace(/\/+$/u, '');
}

/** Unwraps a stored item's typed value back to the UI-local `SemanticValue` shape
 * {@link ParameterBinding} (a pre-Task-15 caller contract) expects — `bindingsFor`'s own
 * wrap/unwrap edge, mirroring `../../contract/adapt.ts`'s `fromTypedValue` without a
 * decimal/date/datetime special case callers here have never needed. */
function fromStoredValue(item: ContextItem): SemanticValue {
  const v = factValues(item)[0];
  switch (v.type) {
    case 'string':
      return v.value;
    case 'number':
      return v.value;
    case 'integer':
      return Number(v.value);
    case 'boolean':
      return v.value;
    case 'null':
      return null;
    default:
      // decimal/date/datetime: no lossless SemanticValue representation — fall back to
      // the display string rather than throwing (this path only feeds the legacy
      // bindingsFor() label; resolveBindings() consumes the typed value directly).
      return v.value as string;
  }
}

/** Makes an `in` member list single-typed, as the wire contract requires (the decoder
 * rejects a mixed list). Lane assumption: `integer` and `number` members are widened to
 * `number` (so "1, 2.5" on a numeric field works); any other mix (e.g. `boolean` +
 * `string` from "true, yes") is rejected with a clear message rather than silently
 * coerced. Throws on a mixed list. */
export function unifyInListTypes(values: readonly TypedValue[]): TypedValue[] {
  const kinds = new Set(values.map((v) => v.type));
  if (kinds.size <= 1) {
    return [...values];
  }
  if ([...kinds].every((k) => k === 'integer' || k === 'number')) {
    return values.map((v) =>
      v.type === 'integer' ? { type: 'number', value: Number(v.value) } : v,
    );
  }
  throw new Error(
    `an "in" list must hold one type of value, got ${[...kinds].join(' and ')}`,
  );
}

/** Validates an input's value/values against its condition and returns the typed list
 * (one element for every scalar condition). Throws on a shape the wire contract would
 * reject: `in` needs a non-empty `values`, no `value`; every other condition needs a
 * `value`, no `values`; `like` needs a string pattern. */
function typedValuesForInput(
  input: ContextItemInput,
  condition: ContextCondition,
): TypedValue[] {
  if (condition === 'in') {
    if (input.value !== undefined) {
      throw new Error('addValue: "in" takes values, not value');
    }
    if (!input.values?.length) {
      throw new Error('addValue: "in" needs a non-empty values list');
    }
    return dedupeTypedValues(
      unifyInListTypes(input.values.map((v) => toTypedValue(v))),
    );
  }
  if (input.values !== undefined) {
    throw new Error(
      `addValue: values is only allowed with "in", not "${condition}"`,
    );
  }
  if (input.value === undefined) {
    throw new Error(`addValue: "${condition}" needs a value`);
  }
  const typed = toTypedValue(input.value);
  if (condition === 'like' && typed.type !== 'string') {
    throw new Error('addValue: a "like" pattern must be a string');
  }
  return [typed];
}
