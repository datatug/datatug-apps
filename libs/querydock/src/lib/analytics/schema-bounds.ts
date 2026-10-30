import { assertUnicode } from '../strict-json';
import type { DuckDbSchemaTable } from './duckdb-adapter';

export const ANALYTICS_SCHEMA_FIELD_BYTES = 4096;
export const ANALYTICS_SCHEMA_BYTES = 1024 * 1024;
const encoder = new TextEncoder();
type Column = DuckDbSchemaTable['columns'][number];
type MutableTable = Omit<DuckDbSchemaTable, 'columns'> & { columns: Column[] };
/** Producer-side subset of the shared metadata contract. Names are omitted,
 * never shortened into names of different objects. Byte accounting includes
 * JSON escaping, punctuation, booleans and numeric fields, not just raw text.
 */
export class BoundedAnalyticsSchema {
  readonly #tables: MutableTable[] = [];
  #bytes = 2; // The outer [] is present even for an empty schema.
  #truncated = false;
  #sourceSchema: string | undefined;
  #sourceTable: string | undefined;
  #current: MutableTable | undefined;
  constructor(truncated = false) {
    this.#truncated = truncated;
  }
  private textFits(value: string): boolean {
    if (encoder.encode(value).byteLength > ANALYTICS_SCHEMA_FIELD_BYTES)
      return false;
    try {
      assertUnicode(value);
      return true;
    } catch {
      return false;
    }
  }
  add(
    schema: string,
    name: string,
    kind: 'table' | 'view',
    column: Column,
  ): void {
    if (schema !== this.#sourceSchema || name !== this.#sourceTable) {
      this.#sourceSchema = schema;
      this.#sourceTable = name;
      this.#current = undefined;
      const table: MutableTable = { schema, name, kind, columns: [] };
      const size =
        encoder.encode(JSON.stringify(table)).byteLength +
        (this.#tables.length ? 1 : 0);
      if (
        this.#tables.length >= 100 ||
        !this.textFits(schema) ||
        !this.textFits(name) ||
        this.#bytes + size > ANALYTICS_SCHEMA_BYTES
      ) {
        this.#truncated = true;
        return;
      }
      this.#tables.push(table);
      this.#current = table;
      this.#bytes += size;
    }
    const table = this.#current;
    if (!table) return;
    if (
      table.columns.length >= 100 ||
      !this.textFits(column.name) ||
      !this.textFits(column.type) ||
      !Number.isSafeInteger(column.primaryKeyPosition) ||
      column.primaryKeyPosition < 0
    ) {
      this.#truncated = true;
      return;
    }
    const size =
      encoder.encode(JSON.stringify(column)).byteLength +
      (table.columns.length ? 1 : 0);
    if (this.#bytes + size > ANALYTICS_SCHEMA_BYTES) {
      this.#truncated = true;
      return;
    }
    table.columns.push(column);
    this.#bytes += size;
  }
  result(): { schema: DuckDbSchemaTable[]; truncated: boolean } {
    return { schema: this.#tables, truncated: this.#truncated };
  }
}
