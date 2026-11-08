// /try#tugql=<payload> — "Try in DataTug.app" from tugql.org: opens a TugQL text query carried in the link and runs
// it at once, with no sign-in, on the public read-only demo sources the query declares (try-tugql-sources.ts binds
// them through an allowlist; nothing else is fetched).
//
// Entry: a TugQL link (tugql-link.ts has the format). Without `#tugql=` the page shows an empty editor and a hint.
// The query is editable; Run binds and runs the edited text and puts it back into the address, so the address is a
// link to what is on screen. Parse and binding problems are listed under the editor with their line numbers.
import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  InjectionToken,
  computed,
  inject,
  signal,
} from '@angular/core';
import type { TugQLDiagnostic } from '@dalgo/core';
import {
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import type { ColDef } from 'ag-grid-community';
import type { TypedValue } from '@sneat/datatug-semantic';
import { ResultsGridComponent } from '../../components/results-grid/results-grid.component';
import {
  gridCell,
  resultColumnDef,
  type GridRow,
} from '../../components/results-grid/results-grid-columns';
import { AuthorCodeEditorComponent } from '../../queries/query/page/author-code-editor.component';
import {
  FederatedQueryService,
  type FederatedQueryResult,
} from '../../queries/federated-query.service';
import { decodeTugqlLink, encodeTugqlFragment, TugqlLinkError } from './tugql-link';
import { planTryTugql } from './try-tugql-sources';

/** The browser window whose address carries the link; tests replace it. */
export const TRY_TUGQL_WINDOW = new InjectionToken<
  Pick<Window, 'location' | 'history' | 'addEventListener' | 'removeEventListener'> | null
>('TRY_TUGQL_WINDOW', {
  providedIn: 'root',
  factory: () => inject(DOCUMENT).defaultView,
});

type RunState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'opening' }
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'done'; readonly result: FederatedQueryResult };

/** The grid's column type of a result column, from its first non-null value. */
function columnType(rows: readonly (readonly TypedValue[])[], index: number): string | undefined {
  for (const row of rows) {
    const cell = row[index];
    if (cell && cell.type !== 'null' && cell.value !== null && cell.value !== undefined) return cell.type;
  }
  return undefined;
}

@Component({
  selector: 'sneat-datatug-try-tugql-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AuthorCodeEditorComponent,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonSpinner,
    IonTitle,
    IonToolbar,
    ResultsGridComponent,
  ],
  styles: `
    .try-result-grid { height: 60vh; min-height: 240px; padding: 0 8px 8px; }
    .try-result-grid:has(.dt-rg-enterprise) { height: auto; }
    .try-diagnostics ion-item { --min-height: 0; }
  `,
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-buttons slot="start">
          <ion-menu-button />
        </ion-buttons>
        <ion-title>Try TugQL</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <ion-card data-testid="try-tugql-intro">
        <ion-item-divider color="light">
          <ion-label>Try TugQL</ion-label>
        </ion-item-divider>
        <ion-card-content>
          <p>
            Run a TugQL query on public, read-only demo databases in this
            browser. No sign-in needed.
            <a href="https://tugql.org/" target="_blank" rel="noopener">About TugQL</a>
          </p>
          @if (empty()) {
            <p data-testid="try-tugql-hint">
              Open a "Try in DataTug.app" link from tugql.org, or write a query
              below that declares its databases in a
              <code>databases (</code> block.
            </p>
          }
        </ion-card-content>
      </ion-card>

      <ion-card data-testid="try-tugql-query">
        <ion-item-divider color="light">
          <ion-label>Query</ion-label>
        </ion-item-divider>
        <ion-card-content>
          @if (linkError(); as message) {
            <p role="alert" data-testid="try-tugql-link-error">{{ message }}</p>
          }
          <!-- Re-created on every load, so a link with the same text as an earlier one still replaces the user's edits. -->
          @for (load of [editorLoad()]; track load.id) {
          <sneat-author-code-editor
            data-testid="try-tugql-editor"
            label="TugQL query"
            [text]="load.text"
            [toolsMenu]="false"
            [disabled]="state().kind === 'opening'"
            (textChange)="text.set($event)"
          >
            <div author-editor-status>
              @if (diagnostics().length) {
                <ion-list class="try-diagnostics" lines="none" data-testid="try-tugql-diagnostics" role="alert">
                  @for (diagnostic of diagnostics(); track $index) {
                    <ion-item>
                      <ion-label class="ion-text-wrap" color="danger">
                        Line {{ diagnostic.span.start.line }}: {{ diagnostic.message }}
                      </ion-label>
                    </ion-item>
                  }
                </ion-list>
              }
            </div>
          </sneat-author-code-editor>
          }
          <ion-button
            expand="block"
            data-testid="try-tugql-run"
            [disabled]="running() || !text().trim()"
            (click)="run()"
          >
            @if (running()) {
              <ion-spinner slot="start" name="dots" />
            }
            Run
          </ion-button>
        </ion-card-content>
      </ion-card>

      @switch (state().kind) {
        @case ('failed') {
          <ion-card data-testid="try-tugql-failed">
            <ion-item-divider color="danger">
              <ion-label>The query did not run</ion-label>
            </ion-item-divider>
            <ion-card-content>
              <p role="alert">{{ failure() }}</p>
            </ion-card-content>
          </ion-card>
        }
        @case ('done') {
          <ion-card data-testid="try-tugql-result">
            <ion-item-divider color="light">
              <ion-label>Result</ion-label>
              <ion-note slot="end" data-testid="try-tugql-row-count">{{ rowCountText() }}</ion-note>
            </ion-item-divider>
            <div class="try-result-grid">
              <sneat-datatug-results-grid
                [columnDefs]="gridColumns()"
                [rowData]="gridRows()"
                exportName="tugql-result"
              />
            </div>
            @if (sourceText(); as source) {
              <ion-card-content>
                <ion-note data-testid="try-tugql-source">Read from {{ source }}.</ion-note>
              </ion-card-content>
            }
          </ion-card>
        }
        @case ('running') {
          <ion-card data-testid="try-tugql-running">
            <ion-item-divider color="light">
              <ion-label>Result</ion-label>
            </ion-item-divider>
            <ion-item lines="none">
              <ion-spinner slot="start" />
              <ion-label role="status">Running the query…</ion-label>
            </ion-item>
          </ion-card>
        }
      }
    </ion-content>
  `,
})
export class TryTugqlPageComponent {
  private readonly federated = inject(FederatedQueryService);
  private readonly window = inject(TRY_TUGQL_WINDOW);

  /** The text the editor was last loaded with (from the link), with a load counter; edits go to `text`. */
  readonly editorLoad = signal<{ readonly id: number; readonly text: string }>({ id: 0, text: '' });
  readonly text = signal('');
  readonly linkError = signal<string | undefined>(undefined);
  readonly diagnostics = signal<readonly TugQLDiagnostic[]>([]);
  readonly state = signal<RunState>({ kind: 'opening' });
  readonly empty = signal(false);

  readonly running = computed(() => this.state().kind === 'running');
  readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.message : '';
  });
  private readonly result = computed(() => {
    const state = this.state();
    return state.kind === 'done' ? state.result : undefined;
  });
  readonly gridColumns = computed<ColDef<GridRow>[]>(() => {
    const recordset = this.result()?.recordset;
    if (!recordset) return [];
    return recordset.columns.map((column, index) =>
      resultColumnDef({ name: column.name, type: columnType(recordset.rows, index) }, `c${index}`),
    );
  });
  readonly gridRows = computed<GridRow[]>(() =>
    (this.result()?.recordset.rows ?? []).map((row) =>
      Object.fromEntries(row.map((cell, index) => [`c${index}`, gridCell(cell)])),
    ),
  );
  readonly rowCountText = computed(() => {
    const result = this.result();
    if (!result) return '';
    const shown = result.recordset.rows.length;
    const total = result.totalRows ?? shown;
    const rows = (count: number) => `${count} ${count === 1 ? 'row' : 'rows'}`;
    return total > shown ? `First ${shown} of ${rows(total)}` : rows(total);
  });
  readonly sourceText = computed(() => {
    const result = this.result();
    if (!result) return undefined;
    const git = (result.gitSources ?? []).map((source) => source.repositoryUrl);
    const parts = [result.provenance.source, ...git].filter((part) => !!part);
    return parts.length ? parts.join(', ') : undefined;
  });

  private generation = 0;

  constructor() {
    const onHashChange = () => void this.open();
    this.window?.addEventListener('hashchange', onHashChange);
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.window?.removeEventListener('hashchange', onHashChange);
      void this.federated.dispose().catch(() => undefined);
    });
    void this.open();
  }

  /** Reads the query from the address and runs it. */
  async open(): Promise<void> {
    const generation = ++this.generation;
    const location = this.window?.location;
    this.state.set({ kind: 'opening' });
    this.linkError.set(undefined);
    this.diagnostics.set([]);
    let text: string | undefined;
    try {
      text = await decodeTugqlLink(location?.search ?? '', location?.hash ?? '');
    } catch (error) {
      if (generation !== this.generation) return;
      this.linkError.set(error instanceof TugqlLinkError ? error.message : 'This TugQL link cannot be opened.');
      text = undefined;
    }
    if (generation !== this.generation) return;
    // The address is what the screen shows: no query in it (or a bad one) empties the editor too.
    this.load(text?.trim() ? text : '');
    if (!this.text()) {
      this.empty.set(true);
      this.state.set({ kind: 'idle' });
      return;
    }
    this.empty.set(false);
    await this.execute(this.text(), generation);
  }

  private load(text: string): void {
    this.editorLoad.update((previous) => ({ id: previous.id + 1, text }));
    this.text.set(text);
  }

  /** Runs the edited query and writes it back into the address. */
  async run(): Promise<void> {
    const generation = ++this.generation;
    const text = this.text();
    this.linkError.set(undefined);
    this.empty.set(false);
    try {
      const fragment = await encodeTugqlFragment(text);
      const location = this.window?.location;
      if (location && location.hash !== fragment)
        this.window?.history.replaceState(this.window.history.state, '', location.pathname + fragment);
    } catch (error) {
      // A query too large for a link still runs; only the address is not updated.
      if (!(error instanceof TugqlLinkError)) {
        if (generation !== this.generation) return;
        this.state.set({
          kind: 'failed',
          message: `This browser cannot encode the query into the address${error instanceof Error && error.message ? `: ${error.message}` : '.'}`,
        });
        return;
      }
    }
    if (generation !== this.generation) return;
    await this.execute(text, generation);
  }

  private async execute(text: string, generation: number): Promise<void> {
    const plan = planTryTugql(text);
    if (!plan.ok) {
      this.diagnostics.set(plan.diagnostics);
      this.state.set({ kind: 'idle' });
      return;
    }
    this.diagnostics.set([]);
    this.state.set({ kind: 'running' });
    try {
      const result = await this.federated.run(plan.definition, undefined, '', 'full');
      if (generation !== this.generation) return;
      this.state.set({ kind: 'done', result });
    } catch (error) {
      if (generation !== this.generation) return;
      this.state.set({
        kind: 'failed',
        message: error instanceof Error && error.message ? error.message : 'The query failed.',
      });
    }
  }
}
