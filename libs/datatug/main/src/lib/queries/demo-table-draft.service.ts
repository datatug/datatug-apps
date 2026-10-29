import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { equalProjectRef, type IProjectRef } from '../core/project-context';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import { ovdbCollections } from '../ovdb/ovdb-connection';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import type { QueryConnectionDescriptor } from './query-dispatch';
import { QueryRuntimeRegistry } from './query-runtime-registry.service';

interface DemoTableDraft {
  readonly actorID: string;
  readonly projectRef: IProjectRef;
  readonly connection: QueryConnectionDescriptor;
  readonly table: string;
  /**
   * The working copy the draft runs in (demo continuation). Absent for a DataTug Cloud project's catalog entry
   * (journey REQ first-query-save): the draft is bound to the connection id only and runs on the entry's pinned fixture.
   */
  readonly runtimeSelectionId?: string;
  readonly environment: string;
  /** The tables the browsed connection listed; required when there is no working copy to check the table against. */
  readonly tables?: readonly string[];
}

/** The one-table TugQL draft "Query this table" opens: `from: {name: <table>}, limit: 100`. */
export function tableDraftText(table: string): string {
  return `from:\n  name: ${JSON.stringify(table)}\nlimit: 100\n`;
}

const DRAFT_UNAVAILABLE = 'The table draft is unavailable in this tab or project. Return to your browser database and choose Query this table again.';
const DRAFT_CHANGED = 'The copied project or edited database changed. Return to your browser database and check its connection before querying.';

@Injectable({ providedIn: 'root' })
export class DemoTableDraftService {
  private readonly drafts = new Map<string, DemoTableDraft>();
  private readonly api = inject(ProjectQueryApiService);
  private readonly runtimes = inject(QueryRuntimeRegistry);
  create(draft: DemoTableDraft): string {
    const token = crypto.randomUUID();
    this.drafts.set(token, structuredClone(draft));
    return token;
  }
  /** Consume only after the current authenticated page applies the draft; failed reads remain retriable. */
  consume(token: string): void { this.drafts.delete(token); }
  async read(token: string, ref: IProjectRef, runtime: string | null, environment: string | null, actorID: string): Promise<IQueryDef> {
    const draft = this.drafts.get(token);
    if (!draft || !actorID || draft.actorID !== actorID || !equalProjectRef(draft.projectRef, ref) || (draft.runtimeSelectionId ?? null) !== runtime || draft.environment !== environment) throw new Error(DRAFT_UNAVAILABLE);
    const catalog = await firstValueFrom(this.api.connectionCatalog<{ connections: readonly QueryConnectionDescriptor[] }>(ref));
    const matches = (catalog.connections ?? []).filter(c => c.id === draft.connection.id && c.dataset === draft.connection.dataset && c.fixtureSha256 === draft.connection.fixtureSha256 && c.storage === 'sqlite');
    const declaration = matches.length === 1 ? matches[0] : undefined;
    const environments = declaration?.environment ? [declaration.environment] : declaration?.environments ?? [];
    if (draft.runtimeSelectionId === undefined) {
      // No working copy: the catalog entry itself must still be the pinned browser fixture the table was browsed in.
      if (!declaration?.browserFixture || !declaration.fixtureSha256 || !environments.includes(draft.environment) || !draft.tables?.includes(draft.table)) throw new Error(DRAFT_CHANGED);
      return { id: '', title: draft.table, connectionId: declaration.id,
        request: { queryType: QueryType.TugQL, text: tableDraftText(draft.table) } as ITextQueryRequest };
    }
    const connection = declaration && this.runtimes.resolve(draft.runtimeSelectionId, declaration);
    if (!connection || !environments.includes(draft.environment) || !ovdbCollections(connection.descriptor).includes(draft.table) || !connection.descriptor.capabilities.tugql) throw new Error(DRAFT_CHANGED);
    return { id: '', title: `${draft.table} (browser copy)`, connectionId: declaration?.id,
      request: { queryType: QueryType.TugQL, text: tableDraftText(draft.table) } as ITextQueryRequest };
  }
}
