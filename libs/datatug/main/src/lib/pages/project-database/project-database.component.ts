import { GraphTableDetailsComponent } from '../../codegrapher/graph-table-details.component';
import { GraphActionsComponent } from '../../codegrapher/graph-actions.component';
import { descriptorTables, StorageGraphInput } from '../../codegrapher/graph-projection';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonMenuButton, IonTitle, IonToolbar } from '@ionic/angular';
import { firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import { RandomIdService } from '@sneat/random';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import { ProjectService } from '../../services/project/project.service';
import { QueryEditorStateService } from '../../queries/query-editor-state-service';
import { projectPageHref, projectRouterCommands, withQuery } from '../../nav/project-page-href';
import { OvdbDatabaseBrowserComponent } from '../../ovdb/ovdb-database-browser.component';
import type { OvdbConnection } from '../../ovdb/ovdb-connection';
import { openProjectDatabase, projectDatabaseTableQuery } from './project-database';

@Component({
  selector: 'sneat-datatug-project-database',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GraphTableDetailsComponent, GraphActionsComponent,RouterLink, IonButton, IonButtons, IonContent, IonHeader, IonMenuButton, IonTitle, IonToolbar, OvdbDatabaseBrowserComponent],
  template: `
    <ion-header><ion-toolbar color="light">
      <ion-buttons slot="start"><ion-menu-button /><ion-button [routerLink]="backPath()" [queryParams]="navigationQuery()">{{ table() ? 'All tables' : 'Databases' }}</ion-button></ion-buttons>
      <ion-title>{{ connection()?.title || 'Project database' }}</ion-title>
      @if (connection() && table()) { <ion-buttons slot="end"><ion-button data-testid="project-database-query" (click)="queryTable()">New query</ion-button></ion-buttons> }
    </ion-toolbar></ion-header>
    <ion-content color="light">
      @if (loading()) { <p role="status" class="ion-padding">Opening database…</p> }
      @if (error()) { <div class="ion-padding"><p role="alert">{{ error() }}</p><ion-button (click)="load()">Retry</ion-button></div> }
      @if (graphStorage(); as storage) { <sneat-datatug-graph-actions [projectRef]="projectRef()" [storage]="storage" /> }
      @if (connection(); as connection) {
        @if (graphTableRequested()) { @if (graphTable(); as metadata) { <sneat-datatug-graph-table-details [table]="metadata" /> } @else { <p role="alert">This exact table is unavailable in the selected schema.</p> } } @else { <sneat-datatug-ovdb-database-browser [connection]="connection" [basePath]="basePath()" [table]="table()" [navigationQuery]="navigationQuery()" statusText="Public database · read-only" /> }
      }
    </ion-content>`,
})
export class ProjectDatabaseComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly project = toSignal(inject(DatatugNavContextService).currentProject);
  private readonly graphQuery = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  readonly graphTable = computed(() => this.graphQuery().has('schema') && this.table() ? this.graphStorage()?.tables.find(table => table.name === this.table() && table.schema === this.graphQuery().get('schema')) : undefined);
  readonly graphTableRequested = computed(() => this.graphQuery().has('schema') && !!this.table());
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly projects = inject(ProjectService);
  private readonly editor = inject(QueryEditorStateService);
  private readonly nav = inject(DatatugNavService);
  private readonly random = inject(RandomIdService);
  private abort?: AbortController;
  private generation = 0;
  readonly connection = signal<OvdbConnection | undefined>(undefined);
  readonly projectRef = computed(() => this.project()?.ref);
  readonly graphStorage = computed<StorageGraphInput | undefined>(() => {
    const ref = this.projectRef(),
      connection = this.connection();
    if (!ref || !connection) return undefined;
    return {
      metadataToken: connection.descriptor,
      source: connection.id,
      environment: this.graphQuery().get('env') || '',
      catalog: connection.databaseId,
      name: connection.title,
      tables: descriptorTables(connection.descriptor),
      tableHref: (_schema, name) =>
        new URL(
          withQuery(projectPageHref(ref, ['database', this.params().get('databaseId') ?? '', 'table', name]), new URLSearchParams({schema: _schema, env: this.graphQuery().get('env') ?? ''}).toString()),
          'https://datatug.app',
        ).href,
    };
  });

  readonly error = signal<string | undefined>(undefined);
  readonly loading = signal(false);
  readonly table = computed(() => this.params().get('table') ?? undefined);
  readonly basePath = computed(() => { const ref = this.project()?.ref; return ref ? projectRouterCommands(projectPageHref(ref, ['database', this.params().get('databaseId') ?? ''])) : []; });
  readonly backPath = computed(() => { const ref = this.project()?.ref; return this.table() ? this.basePath() : ref ? projectRouterCommands(projectPageHref(ref, 'servers')) : []; });
  readonly navigationQuery = computed(() => ({ projectApi: this.project()?.ref.projectApi, branch: this.project()?.ref.branch }));
  constructor() {
    effect(() => { this.project(); this.params(); untracked(() => void this.load()); });
    inject(DestroyRef).onDestroy(() => { this.generation++; this.abort?.abort(); });
  }
  async load(): Promise<void> {
    const generation = ++this.generation;
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const databaseId = this.params().get('databaseId');
    const ref = this.project()?.ref;
    this.connection.set(undefined); this.error.set(undefined); this.loading.set(!!ref);
    if (!ref) return;
    try {
      const summary = await firstValueFrom(this.projects.getSummary(ref).pipe(takeUntil(fromEvent(controller.signal, 'abort'))));
      if (generation !== this.generation || controller.signal.aborted) return;
      if (!summary) throw new Error('Project details are unavailable. Check your sign-in and project access, then retry.');
      const database = summary.databases?.find(item => item.id === databaseId);
      if (!database) throw new Error('This project has no such database. Return to Databases to choose one.');
      const connection = await openProjectDatabase(database, globalThis.fetch, controller.signal);
      if (generation === this.generation) this.connection.set(connection);
    } catch (error) { if (generation === this.generation) this.error.set(error instanceof Error ? error.message : 'The database could not be opened.'); }
    finally { if (generation === this.generation) this.loading.set(false); }
  }
  queryTable(): void {
    const ref = this.project()?.ref, connection = this.connection(), table = this.table();
    if (!ref || !connection || !table) return;
    try {
      const definition = projectDatabaseTableQuery(connection, table, this.random.newRandomId({ len: 7 }));
      this.editor.newQuery({ id: definition.id, title: definition.title, isNew: true, queryType: definition.request.queryType, request: definition.request, federation: definition.federation, def: definition });
      this.nav.goQuery({ ref }, definition, 'create');
    } catch (error) { this.error.set(error instanceof Error ? error.message : 'The query could not be opened.'); }
  }
}
