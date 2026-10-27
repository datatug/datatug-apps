import {
  QUERYDOCK_RUN_LIMITS,
  type QueryDockCell,
  type QueryDockColumn,
} from './execution';
import { QueryDockRuntimeError } from './execution-errors';
import { assertUnicode } from './strict-json';
const encoder = new TextEncoder();
const fail = (message: string): never => {
  throw new QueryDockRuntimeError('engine', message, 'protocol');
};
function cellBytes(cell: QueryDockCell): number {
  if (typeof cell === 'bigint')
    return encoder.encode(JSON.stringify(cell.toString())).byteLength;
  if (typeof cell === 'string') {
    assertUnicode(cell);
    // Refuse an oversized cell before creating another serialized copy of it.
    if (cell.length > QUERYDOCK_RUN_LIMITS.cellBytes)
      return QUERYDOCK_RUN_LIMITS.cellBytes + 1;
  } else if (cell instanceof Uint8Array) {
    if (cell.byteLength > QUERYDOCK_RUN_LIMITS.cellBytes)
      return QUERYDOCK_RUN_LIMITS.cellBytes + 1;
    return encoder.encode(JSON.stringify(Array.from(cell))).byteLength;
  } else if (
    cell !== null &&
    typeof cell !== 'boolean' &&
    (typeof cell !== 'number' || !Number.isFinite(cell))
  )
    return fail('Invalid result cell.');
  return encoder.encode(JSON.stringify(cell)).byteLength;
}
/** Bounded prefix of the result stream; used independently at both worker boundaries. */
export class QueryDockResultStream {
  #columns: QueryDockColumn[] | undefined;
  #sourceColumnCount = 0;
  #rows: QueryDockCell[][] = [];
  #cellBytes = 0;
  #truncated = false;
  #stopped = false;
  truncate(): void {
    this.#truncated = true;
    this.#stopped = true;
  }
  get initialized(): boolean {
    return this.#columns !== undefined;
  }
  get columns(): readonly QueryDockColumn[] {
    return this.#columns ?? [];
  }
  get rows(): readonly (readonly QueryDockCell[])[] {
    return this.#rows;
  }
  get truncated(): boolean {
    return this.#truncated;
  }
  setColumns(columns: readonly QueryDockColumn[]): readonly QueryDockColumn[] {
    if (this.initialized) return fail('Result columns were supplied twice.');
    this.#sourceColumnCount = columns.length;
    this.#truncated = columns.length > QUERYDOCK_RUN_LIMITS.columns;
    this.#columns = columns
      .slice(0, QUERYDOCK_RUN_LIMITS.columns)
      .map((column) => {
        if (
          typeof column?.name !== 'string' ||
          typeof column?.type !== 'string' ||
          encoder.encode(column.name).byteLength > 4096 ||
          encoder.encode(column.type).byteLength > 4096
        )
          return fail('Invalid result column.');
        assertUnicode(column.name);
        assertUnicode(column.type);
        return { name: column.name, type: column.type };
      });
    return this.#columns;
  }
  /** Undefined means the adapter must stop pulling rows; no later row may fill the gap. */
  addRow(row: readonly QueryDockCell[]): readonly QueryDockCell[] | undefined {
    if (!this.initialized) return fail('Rows arrived before result columns.');
    if (this.#stopped) return undefined;
    if (row.length !== this.#sourceColumnCount)
      return fail('Result row width does not match its columns.');
    if (this.#rows.length >= QUERYDOCK_RUN_LIMITS.rows) {
      this.#stopped = true;
      this.#truncated = true;
      return undefined;
    }
    const kept = row.slice(0, QUERYDOCK_RUN_LIMITS.columns);
    let size = 0;
    for (const cell of kept) {
      size += cellBytes(cell);
      if (this.#cellBytes + size > QUERYDOCK_RUN_LIMITS.cellBytes) {
        this.#stopped = true;
        this.#truncated = true;
        return undefined;
      }
    }
    const copy = kept.map((cell) =>
      cell instanceof Uint8Array ? cell.slice() : cell,
    );
    this.#cellBytes += size;
    this.#rows.push(copy);
    return copy;
  }
}
