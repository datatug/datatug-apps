import { Injectable, inject } from '@angular/core';
import { parseTugQL, type TugQLTree } from '@dalgo/core';
import { SneatUserService, type ISneatUserState } from '@sneat/auth-core';
import type { IUserRecord } from '@sneat/auth-models';
import { SpaceTypePersonal } from '@sneat/core';
import {
  catchError,
  filter,
  firstValueFrom,
  map,
  throwError,
  timeout,
  TimeoutError,
} from 'rxjs';
import { QueryDispatchError } from '../query-dispatch';

/** The DataTug context variables: supplied from the session, never typed by the user. */
export const DATATUG_CONTEXT_VARIABLE_NAMES = [
  'SneatUserID',
  'SneatUserPersonalSpaceID',
] as const;

export type DatatugContextVariableName =
  (typeof DATATUG_CONTEXT_VARIABLE_NAMES)[number];

export const SIGN_IN_TO_VIEW_YOUR_DATA = 'Sign in to view your data';

/** The session's user record never loaded, so the context variables are unknown. */
export const USER_RECORD_UNREADABLE =
  'Your user record could not be read. Reload the page and try again.';

/**
 * The context variables of one session: a value for each one DataTug could
 * determine, and the reason for each one it could not.
 */
export interface DatatugContextVariables {
  readonly signedIn: boolean;
  readonly values: Readonly<
    Partial<Record<DatatugContextVariableName, string>>
  >;
  readonly missing: Readonly<
    Partial<Record<DatatugContextVariableName, string>>
  >;
}

export function isDatatugContextVariableName(
  name: string,
): name is DatatugContextVariableName {
  return (DATATUG_CONTEXT_VARIABLE_NAMES as readonly string[]).includes(name);
}

/**
 * `SneatUserPersonalSpaceID`: the key of the single `type: "personal"` entry
 * of the user record's `spaces` map. None or several give no value.
 */
export function personalSpaceId(
  spaces: IUserRecord['spaces'],
): { readonly value: string } | { readonly reason: string } {
  const personal = Object.entries(spaces ?? {})
    .filter(([, brief]) => brief?.type === SpaceTypePersonal)
    .map(([id]) => id);
  if (personal.length === 1) return { value: personal[0] };
  return {
    reason: personal.length
      ? 'SneatUserPersonalSpaceID: your account has more than one personal space'
      : 'SneatUserPersonalSpaceID: your account has no personal space',
  };
}

/** The context variables of a settled Sneat user state. */
export function contextVariablesOf(
  state: ISneatUserState,
): DatatugContextVariables {
  const uid = state.status === 'authenticated' ? state.user?.uid : undefined;
  if (!uid)
    return {
      signedIn: false,
      values: {},
      missing: {
        SneatUserID: SIGN_IN_TO_VIEW_YOUR_DATA,
        SneatUserPersonalSpaceID: SIGN_IN_TO_VIEW_YOUR_DATA,
      },
    };
  if (state.userRecordStatus === 'failed' || !state.record)
    return {
      signedIn: true,
      values: { SneatUserID: uid },
      missing: {
        SneatUserPersonalSpaceID:
          'SneatUserPersonalSpaceID: your user record could not be read',
      },
    };
  const space = personalSpaceId(state.record.spaces);
  return 'value' in space
    ? {
        signedIn: true,
        values: { SneatUserID: uid, SneatUserPersonalSpaceID: space.value },
        missing: {},
      }
    : {
        signedIn: true,
        values: { SneatUserID: uid },
        missing: { SneatUserPersonalSpaceID: space.reason },
      };
}

/** Whether the user state is final enough to derive the context variables. */
function settled(state: ISneatUserState): boolean {
  if (state.status === 'notAuthenticated') return true;
  if (state.status !== 'authenticated') return false;
  return (
    state.userRecordStatus === 'failed' ||
    (state.userRecordStatus !== 'loading' && state.record !== undefined)
  );
}

/** The one provider of DataTug context variables in the web app. */
@Injectable({ providedIn: 'root' })
export class DatatugContextVariablesService {
  private readonly userService = inject(SneatUserService);

  /** The context variables of the current session, once the user record has loaded. */
  current(): Promise<DatatugContextVariables> {
    return firstValueFrom(
      this.userService.userState.pipe(
        filter(settled),
        map(contextVariablesOf),
        timeout({ first: 10_000 }),
        catchError((error: unknown) =>
          throwError(() =>
            error instanceof TimeoutError
              ? new QueryDispatchError(USER_RECORD_UNREADABLE)
              : error,
          ),
        ),
      ),
    );
  }
}

/**
 * The context variables a TugQL tree uses: as a bound value (`@name`) or as a
 * substituted segment (`{name}`) of a source path (`schema`/`name`). String
 * literals are data, never variable references.
 */
export function usedContextVariables(
  tree: TugQLTree,
): readonly DatatugContextVariableName[] {
  const used = new Set<DatatugContextVariableName>();
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === 'string') {
      if (key === 'param' && isDatatugContextVariableName(value))
        used.add(value);
      if (key === 'schema' || key === 'name')
        for (const segment of value.split('/')) {
          const name = /^\{([^{}/]+)\}$/u.exec(segment)?.[1];
          if (name && isDatatugContextVariableName(name)) used.add(name);
        }
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value && typeof value === 'object')
      for (const [name, item] of Object.entries(value))
        if (name !== 'value') visit(item, name);
  };
  visit(tree.query);
  visit(tree.definitions);
  return [...used];
}

/**
 * Why a query cannot run with these context variables (the first missing one
 * it uses), or `undefined` when every one it uses has a value.
 */
export function missingContextVariableReason(
  tree: TugQLTree,
  variables: DatatugContextVariables,
): string | undefined {
  for (const name of usedContextVariables(tree)) {
    const reason = variables.missing[name];
    if (reason !== undefined || variables.values[name] === undefined)
      return reason ?? `${name} has no value`;
  }
  return undefined;
}

/**
 * The reserved context-variable names a query declares as parameters, either
 * in its DataTug parameter list or in its TugQL `parameters (...)` block.
 */
export function reservedParameterNames(query: {
  readonly parameters?: readonly { readonly id: string }[];
  readonly request: { readonly queryType: string; readonly text?: string };
}): readonly DatatugContextVariableName[] {
  const names = new Set<DatatugContextVariableName>();
  for (const parameter of query.parameters ?? [])
    if (isDatatugContextVariableName(parameter.id)) names.add(parameter.id);
  if (
    query.request.queryType === 'TugQL' &&
    typeof query.request.text === 'string'
  ) {
    const parsed = parseTugQL(query.request.text);
    for (const parameter of parsed.document.tree?.parameters ?? [])
      if (isDatatugContextVariableName(parameter.name))
        names.add(parameter.name);
  }
  return [...names];
}

/** Error of a query that declares a parameter with a reserved context-variable name. */
export class ReservedParameterError extends Error {
  constructor(readonly names: readonly DatatugContextVariableName[]) {
    super(
      `${names.join(', ')} ${names.length === 1 ? 'is a reserved name' : 'are reserved names'}: DataTug supplies ${
        names.length === 1 ? 'it' : 'them'
      } from your session, so a query cannot declare ${names.length === 1 ? 'it' : 'them'} as a parameter.`,
    );
    this.name = 'ReservedParameterError';
  }
}

/** Fails when the query declares a parameter that uses a reserved name. */
export function assertNoReservedParameters(
  query: Parameters<typeof reservedParameterNames>[0],
): void {
  const names = reservedParameterNames(query);
  if (names.length) throw new ReservedParameterError(names);
}
