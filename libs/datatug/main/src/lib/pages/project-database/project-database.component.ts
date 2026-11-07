import { OpenInTerminalComponent } from '../../components/open-in-terminal/open-in-terminal.component';
import { GraphTableDetailsComponent } from '../../codegrapher/graph-table-details.component';
import { GraphActionsComponent } from '../../codegrapher/graph-actions.component';
import { descriptorTables, StorageGraphInput } from '../../codegrapher/graph-projection';
import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonTitle, IonToolbar } from '@ionic/angular';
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
import { ProjectDatabase } from '../../models/definition/project';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { projectItemScope } from '../../project/lifecycle/project-item-scope';
import { ellipsisVertical } from 'ionicons/icons';

@Component({
  selector: 'sneat-datatug-project-database',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OpenInTerminalComponent, GraphTableDetailsComponent, GraphActionsComponent, RouterLink, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonMenuButton, IonTitle, IonToolbar, OvdbDatabaseBrowserComponent],
  styles: ['ion-button { min-width: 44px; min-height: 44px; }'],
  template: `
    <ion-header><ion-toolbar color="light">
      <ion-buttons slot="start"><ion-menu-button /><ion-button [routerLink]="backPath()" [queryParams]="navigationQuery()">{{ table() ? 'All tables' : 'Databases' }}</ion-button></ion-buttons>
      <ion-title>{{ connection()?.title || 'Project database' }}</ion-title>
      <ion-buttons slot="end">
        @if (connection() && table()) { <ion-button data-testid="project-database-query" [disabled]="!canManage()" (click)="queryTable()">New query</ion-button> }
        <ion-button fill="clear" color="medium" aria-label="Manage database" title="Manage database" [disabled]="!canManage() || managing()" (click)="manageDatabase()"><ion-icon slot="icon-only" [icon]="manageIcon" aria-hidden="true" /></ion-button>
      </ion-buttons>
    </ion-toolbar></ion-header>
    <ion-content color="light">
      @if (managementError()) { <p role="alert" class="ion-padding">{{ managementError() }}</p> }
      @if (loading()) { <p role="status" class="ion-padding">Opening database…</p> }
      @if (error()) { <div class="ion-padding"><p role="alert">{{ error() }}</p><ion-button (click)="load()">Retry</ion-button></div> }
      @if (graphStorage(); as storage) { <sneat-datatug-graph-actions [projectRef]="projectRef()" [storage]="storage" /> }
      @if (connection(); as connection) {
        @if (graphTableRequested()) { @if (graphTable(); as metadata) { <sneat-datatug-graph-table-details [table]="metadata" /> } @else { <p role="alert">This exact table is unavailable in the selected schema.</p> } } @else { <sneat-datatug-ovdb-database-browser [connection]="connection" [basePath]="basePath()" [table]="table()" [navigationQuery]="navigationQuery()" statusText="Public database" /> }
      }
      <sneat-datatug-open-in-terminal />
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
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly scope = projectItemScope(() => this.project()?.ref, () => [this.params().get('databaseId'), this.table()]);
  private readonly loadedScope = signal<string | undefined>(undefined);
  private readonly database = signal<ProjectDatabase | undefined>(undefined);
  readonly managing = signal(false);
  readonly managementError = signal('');
  readonly manageIcon = ellipsisVertical;
  readonly canManage = computed(() => !!this.database() && this.loadedScope() === this.scope());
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
    effect(() => { this.scope(); untracked(() => void this.load()); });
    this.destroyRef.onDestroy(() => { this.generation++; this.abort?.abort(); });
  }
  async load(): Promise<void> {
    const generation = ++this.generation;
    const identity = this.scope();
    const current = () => !this.destroyRef.destroyed && generation === this.generation && identity === this.scope();
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    const databaseId = this.params().get('databaseId');
    const ref = this.project()?.ref;
    this.connection.set(undefined); this.database.set(undefined); this.loadedScope.set(undefined); this.managementError.set(''); this.error.set(undefined); this.loading.set(!!ref);
    if (!ref) return;
    try {
      const summary = await firstValueFrom(this.projects.getSummary(ref, true).pipe(takeUntil(fromEvent(controller.signal, 'abort'))));
      if (!current() || controller.signal.aborted) return;
      if (!summary) throw new Error('Project details are unavailable. Check your sign-in and project access, then retry.');
      const database = summary.databases?.find(item => item.id === databaseId);
      if (!database) throw new Error('This project has no such database. Return to Databases to choose one.');
      this.database.set(database); this.loadedScope.set(identity);
      const connection = await openProjectDatabase(database, globalThis.fetch, controller.signal);
      if (current()) this.connection.set(connection);
    } catch (error) { if (current()) this.error.set(error instanceof Error ? error.message : 'The database could not be opened.'); }
    finally { if (current()) this.loading.set(false); }
  }
  async manageDatabase(): Promise<void> {
    const project = this.project(), database = this.database(), identity = this.loadedScope();
    if (!project || !database || !identity || !this.canManage() || this.managing()) return;
    const current = () => !this.destroyRef.destroyed && identity === this.scope() && database === this.database();
    this.managing.set(true); this.managementError.set('');
    try {
      const result = await this.injector.get(ProjectLifecycleService).manage(project.ref, {kind: 'database', id: database.id}, database.title || database.id, {scopeCurrent: current});
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete') this.nav.goProject(project, 'servers', {replaceUrl: true});
      else await this.load();
    } catch { if (current()) this.managementError.set('Project usage could not be opened. Try again.'); }
    finally { this.managing.set(false); }
  }
  queryTable(): void {
    const ref = this.project()?.ref, connection = this.connection(), table = this.table();
    if (!ref || !connection || !table || !this.canManage() || this.managing()) return;
    try {
      const definition = projectDatabaseTableQuery(connection, table, this.random.newRandomId({ len: 7 }));
      this.editor.newQuery({ id: definition.id, title: definition.title, isNew: true, queryType: definition.request.queryType, request: definition.request, federation: definition.federation, def: definition });
      this.nav.goQuery({ ref }, definition, 'create');
    } catch (error) { this.error.set(error instanceof Error ? error.message : 'The query could not be opened.'); }
  }
}
