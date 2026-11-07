import type { IProjectFull } from '../models/definition/project';
import {
  ENVIRONMENT_KINDS,
  type EnvironmentKind,
  type FieldDifference,
  type FieldPolicy,
  type InstanceResult,
  type InstanceSelector,
  type ReconcileCandidate,
  type ReconcileMode,
  type ReconcileRules,
  type ReconcileStatus,
  type ReconcileTypedValue,
  type Unavailable,
  type ValueGroup,
} from './reconcile.models';

/** Ionic colour of a verdict. Only `consistent` is ever green; nothing that was not compared looks like agreement. */
export type ReconcileTone = 'success' | 'danger' | 'warning' | 'medium';

export function statusTone(status: ReconcileStatus): ReconcileTone {
  switch (status) {
    case 'consistent':
      return 'success';
    case 'discrepancies':
      return 'danger';
    case 'partial':
      return 'warning';
    default:
      return 'medium';
  }
}

export function statusLabel(status: ReconcileStatus): string {
  switch (status) {
    case 'consistent':
      return 'Consistent';
    case 'discrepancies':
      return 'Discrepancies';
    case 'partial':
      return 'Partial';
    default:
      return 'Inconclusive';
  }
}

/** One line under the overall verdict. */
export function statusExplanation(status: ReconcileStatus): string {
  switch (status) {
    case 'consistent':
      return 'Every compared record agrees under the rule.';
    case 'discrepancies':
      return 'Some records differ in a way the rule does not allow.';
    case 'partial':
      return 'No unexpected difference in what was visible, but policy hid rows or columns: not a full proof.';
    default:
      return 'Some data could not be read — not compared. This is not agreement.';
  }
}

/** Why an instance contributed no rows. The words always say it was not compared, never that it matched. */
export function unavailableText(unavailable: Unavailable): string {
  const why =
    unavailable.reason === 'permission_denied'
      ? 'permission denied'
      : unavailable.reason === 'execution_failed'
        ? 'the query failed'
        : 'not examined';
  return `Could not be read — not compared (${why})`;
}

/** Hidden columns or filtered rows: the instance's verdict is limited by its access policy. */
export function policyLimited(instance: InstanceResult): boolean {
  return !!instance.rowsFiltered || !!instance.hiddenColumns?.length;
}

export function formatTypedValue(
  value: ReconcileTypedValue | undefined,
): string {
  if (!value) return '';
  switch (value.type) {
    case 'null':
      return 'NULL';
    case 'string':
      // Quoted, so leading, trailing and doubled spaces stay visible.
      return JSON.stringify(value.value);
    default:
      return String(value.value);
  }
}

export function formatKey(
  key: readonly ReconcileTypedValue[] | undefined,
  ordinal?: number,
): string {
  if (!key?.length) return ordinal ? `Record #${ordinal}` : 'Record';
  return key
    .map((part) =>
      part.type === 'string' ? part.value : formatTypedValue(part),
    )
    .join(' · ');
}

export type ValueGroupRole = 'authoritative' | 'deviating' | 'agreeing';

export interface ValueGroupView {
  readonly group: ValueGroup;
  readonly role: ValueGroupRole;
  /** Short badge text; empty when the group needs none. */
  readonly badge: string;
}

/**
 * How each value group of a field reads. Baseline mode names the authoritative group and
 * marks the others deviating. Consensus mode marks the groups holding deviating instances
 * and never calls any group correct; on a tie (`noConsensus`) no group is singled out.
 */
export function valueGroupViews(
  field: FieldDifference,
  mode: ReconcileMode,
): readonly ValueGroupView[] {
  const deviating = new Set(field.deviating ?? []);
  return field.groups.map((group) => {
    if (mode === 'baseline' && group.authoritative)
      return { group, role: 'authoritative', badge: 'Baseline' };
    const isDeviating =
      !field.noConsensus &&
      group.instances.some((instance) => deviating.has(instance));
    if (isDeviating)
      return {
        group,
        role: 'deviating',
        badge: field.expected
          ? 'Differs (allowed)'
          : mode === 'baseline'
            ? 'Deviating'
            : 'Outlier',
      };
    return {
      group,
      role: 'agreeing',
      badge: mode === 'consensus' && !field.noConsensus ? 'Largest group' : '',
    };
  });
}

export function policyLabel(policy: FieldPolicy): string {
  switch (policy) {
    case 'identical':
      return 'Must be identical';
    case 'normalized':
      return 'Identical after normalising text';
    case 'instance-specific':
      return 'Expected to differ';
    default:
      return 'Ignored';
  }
}

const kindSet: ReadonlySet<string> = new Set(ENVIRONMENT_KINDS);

interface CatalogRecord {
  readonly id?: unknown;
  readonly dbModel?: unknown;
  readonly tenants?: unknown;
}

const serverKey = (driver: string, host: string, port: unknown) =>
  [driver, host, port ?? ''].join('\0');

/**
 * The project's instances (one catalog in one environment) with their family (`dbModel`),
 * environment kind and tenants, read from `project_full`: environments name their catalogs
 * by id per server; the catalog definitions under `dbDrivers` carry `dbModel` and `tenants`.
 * Catalogs without a model belong to no family and are left out.
 */
export function reconcileCandidates(
  project: IProjectFull | undefined,
): readonly ReconcileCandidate[] {
  if (!project) return [];
  const byServer = new Map<string, CatalogRecord>();
  const byId = new Map<string, CatalogRecord[]>();
  for (const driver of project.dbDrivers ?? []) {
    for (const server of driver.servers ?? []) {
      if (server.archived) continue;
      const driverId = server.server?.driver || driver.id;
      for (const raw of server.catalogs ?? []) {
        const catalog = raw as CatalogRecord;
        if (!catalog || typeof catalog.id !== 'string') continue;
        byServer.set(
          serverKey(driverId, server.server?.host ?? '', server.server?.port) +
            '\0' +
            catalog.id,
          catalog,
        );
        byId.set(catalog.id, [...(byId.get(catalog.id) ?? []), catalog]);
      }
    }
  }
  const candidates: ReconcileCandidate[] = [];
  for (const environment of project.environments ?? []) {
    if (environment.archived) continue;
    const rawKind = (environment as { kind?: unknown }).kind;
    const kind =
      typeof rawKind === 'string' && kindSet.has(rawKind)
        ? (rawKind as EnvironmentKind)
        : undefined;
    for (const server of environment.dbServers ?? environment.dbServer ?? []) {
      for (const catalogId of server.catalogs ?? []) {
        const exact = byServer.get(
          serverKey(server.driver, server.host ?? '', server.port) +
            '\0' +
            catalogId,
        );
        const sameId = byId.get(catalogId);
        const catalog = exact ?? (sameId?.length === 1 ? sameId[0] : undefined);
        const family =
          typeof catalog?.dbModel === 'string' ? catalog.dbModel : '';
        if (!family) continue;
        const tenants = Array.isArray(catalog?.tenants)
          ? catalog.tenants.filter(
              (tenant): tenant is string => typeof tenant === 'string',
            )
          : [];
        candidates.push({
          environment: environment.id,
          ...(environment.title && environment.title !== environment.id
            ? { environmentTitle: environment.title }
            : {}),
          catalog: catalogId,
          family,
          ...(kind ? { kind } : {}),
          ...(tenants.length ? { tenants } : {}),
        });
      }
    }
  }
  return candidates.sort((a, b) =>
    a.environment === b.environment
      ? a.catalog.localeCompare(b.catalog)
      : a.environment.localeCompare(b.environment),
  );
}

export interface SharedFamily {
  readonly family: string;
  readonly environments: readonly string[];
}

/** Families held by two or more environments, largest first: what the Overview suggests reconciling. */
export function sharedFamilies(
  candidates: readonly ReconcileCandidate[],
): readonly SharedFamily[] {
  const byFamily = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const environments = byFamily.get(candidate.family) ?? new Set<string>();
    environments.add(candidate.environment);
    byFamily.set(candidate.family, environments);
  }
  return [...byFamily]
    .filter(([, environments]) => environments.size >= 2)
    .map(([family, environments]) => ({
      family,
      environments: [...environments].sort(),
    }))
    .sort(
      (a, b) =>
        b.environments.length - a.environments.length ||
        a.family.localeCompare(b.family),
    );
}

export type SelectionOutcome =
  | { readonly ok: true; readonly selected: readonly ReconcileCandidate[] }
  | {
      readonly ok: false;
      readonly selected: readonly ReconcileCandidate[];
      readonly error: string;
    };

/**
 * The client-side preview of `reconcile.InstanceSelector.Select` (profile.go): family, kind
 * and tenants filter; an explicit environment list narrows; two catalogs of one family in one
 * environment are ambiguous; at least two instances are needed. The agent decides again.
 */
export function selectCandidates(
  selector: InstanceSelector,
  candidates: readonly ReconcileCandidate[],
): SelectionOutcome {
  const explicit = new Set(selector.environments ?? []);
  if (!selector.family && !explicit.size)
    return {
      ok: false,
      selected: [],
      error: 'Choose a database model or at least two environments.',
    };
  const tenants = new Set(selector.tenants ?? []);
  const byEnvironment = new Map<string, ReconcileCandidate>();
  for (const candidate of candidates) {
    if (selector.family && candidate.family !== selector.family) continue;
    if (selector.kind && candidate.kind !== selector.kind) continue;
    if (explicit.size && !explicit.has(candidate.environment)) continue;
    if (
      tenants.size &&
      !(candidate.tenants ?? []).some((tenant) => tenants.has(tenant))
    )
      continue;
    const prior = byEnvironment.get(candidate.environment);
    if (prior)
      return {
        ok: false,
        selected: [],
        error: `Environment "${candidate.environment}" has two matching databases (${prior.catalog}, ${candidate.catalog}). Choose a database model.`,
      };
    byEnvironment.set(candidate.environment, candidate);
  }
  const selected = [...byEnvironment.values()].sort((a, b) =>
    a.environment.localeCompare(b.environment),
  );
  if (selected.length < 2)
    return {
      ok: false,
      selected,
      error: `The selection matches ${selected.length} database${selected.length === 1 ? '' : 's'}; at least two are needed.`,
    };
  return { ok: true, selected };
}

const SAFE_ARG = /^[A-Za-z0-9_./:=,@%+-]+$/;

/** POSIX shell quoting for one argument. */
export function shellArg(value: string): string {
  return SAFE_ARG.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface ReconcileCommandInput {
  readonly queryId: string;
  readonly selector: InstanceSelector;
  readonly rules: ReconcileRules;
}

function commandFlags(input: ReconcileCommandInput): string[] {
  const { selector, rules } = input;
  const args = ['--query', shellArg(input.queryId)];
  args.push('--key', shellArg(rules.key.join(',')));
  if (selector.family) {
    args.push('--family', shellArg(selector.family));
    if (selector.kind) args.push('--kind', shellArg(selector.kind));
    for (const tenant of selector.tenants ?? [])
      args.push('--tenant', shellArg(tenant));
  }
  if (selector.environments?.length)
    args.push('--env', shellArg(selector.environments.join(',')));
  if (rules.mode === 'baseline' && rules.baseline)
    args.push('--baseline', shellArg(rules.baseline));
  if (rules.presence && rules.presence !== 'required')
    args.push('--presence', rules.presence);
  for (const [column, policy] of Object.entries(rules.fields ?? {}).sort(
    ([a], [b]) => a.localeCompare(b),
  ))
    args.push('--field', shellArg(`${column}=${policy}`));
  if (rules.defaultField && rules.defaultField !== 'identical')
    args.push('--default-field', rules.defaultField);
  if (rules.disclosure === 'groups-only') args.push('--groups-only');
  if (rules.limit) args.push('--limit', String(rules.limit));
  return args;
}

/** `datatug reconcile …` (REQ:cli-reconcile) for the same reconciliation. */
export function reconcileRunCommand(input: ReconcileCommandInput): string {
  return ['datatug reconcile', ...commandFlags(input)].join(' ');
}

/** `datatug reconcile save <profileId> …`: writes `reconciliations/<profileId>.json`. */
export function reconcileSaveCommand(
  profileId: string,
  input: ReconcileCommandInput,
): string {
  return [
    'datatug reconcile save',
    shellArg(profileId),
    ...commandFlags(input),
  ].join(' ');
}

/** The Check step that runs a saved profile (REQ:checks-integration). */
export function reconcileCheckStep(profileId: string): string {
  return JSON.stringify({ kind: 'reconcile', profile: profileId });
}

const PROFILE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Profile ids are lower-case kebab (`profileIDPattern` in profile.go). */
export function isValidProfileId(id: string): boolean {
  return PROFILE_ID.test(id);
}

/** A profile id suggested from the query id: `reference/countries` → `reference-countries`. */
export function suggestProfileId(queryId: string): string {
  const slug = queryId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'reconciliation';
}
