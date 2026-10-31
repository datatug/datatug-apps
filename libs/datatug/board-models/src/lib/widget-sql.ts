// Public API entry — see ../public_api.ts.

import { WidgetBase } from './widget-base';
import type { ParameterRowsSource } from './card';

/** The `BoardWidget.name` value that selects {@link SQLWidgetDef} (boards.go `QueryTypeSQL`). */
export const BOARD_WIDGET_NAME_SQL = 'SQL' as const;

/**
 * Mirrors `SQLWidgetSettings` (boards.go) field for field.
 *
 * Binds a SQL widget to a query in the project's query library. It carries
 * no query text and no execution target of its own: the text and the target
 * come from the referenced `QueryDef` (query.go), and the environment is the
 * viewer's choice at view time. Founder ruling 2026-09-09 ("I'm Ok with the
 * suggested option 1"). The field shape here is the coding agent's design,
 * not the founder's — see this package's README "Open questions" section.
 */
export interface SQLWidgetSettings {
  /** References a `QueryDef` (query.go) by id within the same project. */
  queryId: string;
  /** Presentation only: never a query parameter or an execution input. */
  presentationFilter?: { selectionId: string; column: string };
  /** Binds the referenced query's parameters. */
  parameters?: WidgetParameterBinding[];
  /** Links each result row to another board of the same project. */
  rowLink?: SQLRowLink;
}

/**
 * Mirrors `SQLRowLink` (boards.go): the board or saved query a result row opens, exactly one of them, in this
 * project or, with `projectId`, another one. All but `parameters` may hold `{column}` placeholders filled from
 * the row, so rows of one table can open different items.
 */
export interface SQLRowLink {
  boardId?: string;
  queryId?: string;
  projectId?: string;
  storeId?: string;
  parameters?: SQLRowLinkParameter[];
}

/** One target board parameter, from a result column or a literal: exactly one of them. */
export interface SQLRowLinkParameter {
  id: string;
  column?: string;
  value?: string;
}

/** A row link's filled-in board id: the board id pattern, plus dots for store ids such as github.com. */
const ROW_LINK_BOARD_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** A filled-in project or store id: one address segment. */
const ROW_LINK_ADDRESS_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._@:-]{0,255}$/;
/** A store id taken from a row: never an agent address, which the app would call. */
const ROW_LINK_STORE_FROM_ROW = /^(?:firestore|github\.com)$/;
/** A filled-in query id: folders are allowed, but no empty, `.` or `..` segment. */
const ROW_LINK_QUERY_ID = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** What a row link resolved to for one row. */
export interface ResolvedRowLink {
  boardId?: string;
  queryId?: string;
  projectId?: string;
  storeId?: string;
  parameters: Record<string, string>;
}

/** A row's target, or `undefined` when a value it needs is missing or an id is not safe. */
export function resolveRowLink(
  link: SQLRowLink,
  row: Readonly<Record<string, unknown>>,
): ResolvedRowLink | undefined {
  const text = (column: string): string | undefined => {
    const value = row[column];
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : undefined;
  };
  // GitHub board files reach this without the validator, so a template can be anything.
  const fill = (template: unknown, pattern: RegExp): string | undefined | null => {
    if (typeof template !== 'string') return template == null ? undefined : null;
    let complete = true;
    const filled = template.replace(/\{([^{}]+)\}/g, (_, column: string) => {
      const value = text(column);
      if (value === undefined) complete = false;
      return value ?? '';
    });
    return complete && pattern.test(filled) ? filled : null;
  };
  const boardId = fill(link.boardId, ROW_LINK_BOARD_ID);
  const queryId = fill(link.queryId, ROW_LINK_QUERY_ID);
  const projectId = fill(link.projectId, ROW_LINK_ADDRESS_SEGMENT);
  const storeId = fill(
    link.storeId,
    String(link.storeId).includes('{') ? ROW_LINK_STORE_FROM_ROW : ROW_LINK_ADDRESS_SEGMENT,
  );
  if (boardId === null || queryId === null || projectId === null || storeId === null) return undefined;
  if ((boardId === undefined) === (queryId === undefined)) return undefined;
  const parameters: Record<string, string> = {};
  for (const parameter of link.parameters ?? []) {
    const value = parameter.column === undefined ? parameter.value : text(parameter.column);
    if (value === undefined) return undefined;
    parameters[parameter.id] = value;
  }
  return {
    ...(boardId !== undefined ? { boardId } : {}),
    ...(queryId !== undefined ? { queryId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(storeId !== undefined ? { storeId } : {}),
    parameters,
  };
}

/**
 * Mirrors `WidgetParameterBinding` (boards.go) field for field.
 *
 * Binds one parameter of the referenced query to either a constant `value`
 * or one of the board's own parameters (`boardParameterId`). Neither being
 * set is valid and means "use the query parameter's own default"
 * (`BoardParameterDef.defaultValue`). `value` and `boardParameterId` are
 * mutually exclusive.
 */
export interface WidgetParameterBinding {
  /** The id of the referenced query's parameter. */
  id: string;
  /** A constant value for the parameter, e.g. recorded by "pin this result to a board". */
  value?: unknown;
  /** Takes the value from the board parameter with this id. */
  boardParameterId?: string;
}

/** Mirrors `SQLWidgetDef` (boards.go) field for field: `WidgetBase` inlined + `sql`. */
export interface SQLWidgetDef extends WidgetBase {
  /** The saved query; absent when `source` supplies the rows. */
  sql?: SQLWidgetSettings;
  /**
   * Rows from a `recordset` / `record` card parameter instead of a saved
   * query (project cards, spec REQ: card-kinds). Exclusive with `sql`.
   */
  source?: ParameterRowsSource;
}
