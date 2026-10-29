import { editBoardDefinition, type Board, type ChartWidgetDef } from '@datatug/board-models';

/** What the "Add to dashboard" sheet puts on the board: the saved query as a table, or as a bar chart. */
export type DashboardWidgetChoice =
  | { readonly kind: 'table' }
  | { readonly kind: 'chart'; readonly categoryColumn: string; readonly valueColumn: string };

/** A new, empty board for the "New dashboard" choice; its id is minted once per sheet. */
export function newDashboardBoard(id: string, title: string): Board {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('Enter a title for the new dashboard.');
  return { id, title: trimmed, rows: [] };
}

/**
 * REQ add-to-dashboard: `board` with one more card bound to the saved query, built with the canonical board edits of
 * `hosted-board-authoring`. The widget holds only the saved query id (and, for a chart, its column mapping), never
 * inline SQL or rows.
 */
export function addSavedQueryWidget(
  board: Board,
  query: { readonly id: string; readonly title?: string },
  choice: DashboardWidgetChoice,
  cardId: string,
): Board {
  const title = query.title?.trim() || query.id;
  const withCard = editBoardDefinition(
    board,
    { type: 'add-query', cardId, queryId: query.id, title },
    [query.id],
  );
  if (choice.kind === 'table') return withCard;
  if (!choice.categoryColumn || !choice.valueColumn)
    throw new Error('Choose the category and value columns for the chart.');
  const definition: ChartWidgetDef = {
    title,
    sources: [{ id: 'q', queryId: query.id }],
    chart: { type: 'bar', categoryColumn: choice.categoryColumn, valueColumn: choice.valueColumn },
    defaultView: 'chart',
  };
  return editBoardDefinition(withCard, { type: 'set-chart', cardId, definition }, [query.id]);
}
