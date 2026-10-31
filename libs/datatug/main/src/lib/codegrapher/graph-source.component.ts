import { currentDemoDbOvdbUrl } from '../queries/demodb-ovdb';
import { githubProjectAddressForRef } from '../services/project/project-assets-read.service';
import { ProjectGraphService } from './project-graph.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  IonSelect,
  IonSelectOption,
} from '@ionic/angular';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';

import { projectPageHref, withQuery } from '../nav/project-page-href';
import { parseOvdbDescriptor } from '../ovdb/ovdb-connection';
import { GraphActionsComponent } from './graph-actions.component';
import {
  descriptorTables,
  StorageGraphInput,
  parseStorageMeanings,
} from './graph-projection';
@Component({
  selector: 'sneat-datatug-graph-source',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonTitle,
    IonToolbar,
    IonSelect,
    IonSelectOption,
    GraphActionsComponent,
  ],
  template: ` <ion-header
      ><ion-toolbar color="light"
        ><ion-buttons slot="start"
          ><ion-button [routerLink]="backHref()"
            >Project</ion-button
          ></ion-buttons
        ><ion-title>Database schema</ion-title></ion-toolbar
      ></ion-header
    >
    <ion-content
      ><p class="ion-padding">
        Explore the declared schema without running a query or reading rows.
      </p>
      @if (loading()) {
        <p role="status">Loading database metadata…</p>
      }
      @if (error()) {
        <p role="alert" class="ion-padding">{{ error() }}</p>
        <ion-button (click)="load()">Retry</ion-button>
      }
      @if (environments().length > 1) {
        <ion-select
          label="Environment"
          [value]="query().get('env')"
          (ionChange)="chooseEnvironment($event.detail.value)"
        >
          @for (env of environments(); track env) {
            <ion-select-option [value]="env">{{ env }}</ion-select-option>
          }
        </ion-select>
      }
      @if (storage(); as storage) {
        <h2 class="ion-padding">{{ storage.name }}</h2>
        <p class="ion-padding">
          {{ storage.tables.length }} tables · {{ storage.environment }}
        </p>
        <sneat-datatug-graph-actions
          [projectRef]="project()?.ref"
          [storage]="storage"
        />
        @if (params().get('table') && !selectedTable()) {
          <p role="alert">
            The selected table is unavailable in this schema. Return to the
            project and check source access.
          </p>
        } @else if (selectedTable(); as table) {
          <h2 class="ion-padding">{{ table.schema }}.{{ table.name }}</h2>
          <ul>
            @for (column of table.columns; track column.name) {
              <li>
                {{ column.name }} · {{ column.dbType }} ·
                {{
                  column.isNullable === undefined
                    ? 'Nullability unknown'
                    : column.isNullable
                      ? 'Nullable'
                      : 'Not null'
                }}
              </li>
            }
          </ul>
        } @else {
          <ul>
            @for (
              table of storage.tables;
              track table.schema + ':' + table.name
            ) {
              <li>
                <a
                  [href]="
                    storage.tableHref(
                      table.schema,
                      table.name,
                      table.dbType === 'VIEW' ? 'view' : 'table'
                    )
                  "
                  >{{ table.schema }}.{{ table.name }}</a
                >
              </li>
            }
          </ul>
        }
      }
    </ion-content>`,
})
export class GraphSourceComponent {
  readonly project = toSignal(inject(DatatugNavContextService).currentProject);
  private readonly route = inject(ActivatedRoute);
  readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly graphs = inject(ProjectGraphService);
  private readonly github = inject(GithubProjectReaderService);
  private readonly router = inject(Router);
  readonly storage = signal<StorageGraphInput | undefined>(undefined);
  readonly environments = signal<readonly string[]>([]);
  readonly selectedTable = computed(() => {
    const table = this.params().get('table'),
      schema = this.query().get('schema') ?? '';
    return table
      ? this.storage()?.tables.find(
          (t) => t.name === table && t.schema === schema,
        )
      : undefined;
  });
  readonly loading = signal(false);
  readonly error = signal('');
  readonly backHref = computed(() => projectPageHref(this.project()?.ref));
  private abort = new AbortController();
  private generation = 0;
  constructor() {
    effect(() => {
      this.project();
      this.params();
      this.query();
      untracked(() => void this.load());
    });
    inject(DestroyRef).onDestroy(() => {
      this.generation++;
      this.abort.abort();
    });
  }
  chooseEnvironment(env: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { env },
      queryParamsHandling: 'merge',
    });
  }
  async load(): Promise<void> {
    const generation = ++this.generation;
    this.abort.abort();
    this.abort = new AbortController();
    const controller = this.abort;
    const signal = controller.signal,
      ref = this.project()?.ref,
      id = this.params().get('connectionId');
    this.storage.set(undefined);
    this.error.set('');
    this.loading.set(!!ref);
    if (!ref || !id) {
      this.loading.set(false);
      return;
    }
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const catalog = await this.graphs.connections(ref, signal),
        matches = catalog.filter((c) => c.id === id);
      if (matches.length !== 1)
        throw new Error('This source is missing or ambiguous in the project.');
      const declaration = matches[0],
        environments =
          declaration.environments ??
          (declaration.environment ? [declaration.environment] : []),
        environment =
          this.query().get('env') ??
          (environments.length === 1 ? environments[0] : '');
      this.environments.set(environments);
      if (!environment && environments.length > 1) return;
      if (!environment || !environments.includes(environment))
        throw new Error(
          'Choose one declared source environment before opening its schema.',
        );
      let descriptor;
      {
        const url = new URL(currentDemoDbOvdbUrl(declaration.source ?? ''));
        if (
          url.origin !== 'https://ovdb.demodb.dev' ||
          !/^\/v1\/databases\/[a-z0-9-]+$/.test(url.pathname) ||
          url.search ||
          url.hash
        )
          throw new Error(
            'Open this source through its authorized database provider first. Schema metadata is not available through this public source adapter.',
          );
        const response = await fetch(url, {
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          signal,
        });
        if (!response.ok)
          throw new Error('The database metadata provider is unavailable.');
        descriptor = parseOvdbDescriptor(await response.json());
      }
      if (generation !== this.generation || signal.aborted) return;
      const tables = descriptorTables(descriptor);
      let meanings;
      const sidecar = (
        declaration as typeof declaration & { schemaMeanings?: string }
      ).schemaMeanings;
      if (sidecar) {
        if (
          !/^[a-zA-Z0-9_/-]+\.json$/.test(sidecar) ||
          sidecar.split('/').includes('..')
        )
          throw new Error('Invalid schema meaning path.');
        const address = this.graphs.address(ref);
        if (address)
          meanings = parseStorageMeanings(
            await this.graphs.read(
              this.github.getRawJson(githubProjectAddressForRef(ref), sidecar),
              signal,
            ),
          );
      }
      this.storage.set({
        metadataToken: descriptor,
        source: id,
        environment,
        meanings,
        catalog: descriptor.id,
        name: declaration.title || id,
        tables,
        observedAt: new Date().toISOString(),
        tableHref: (schema, name) =>
          new URL(
            withQuery(
              projectPageHref(ref, ['graph-source', id, 'table', name]),
              new URLSearchParams({ env: environment, schema }).toString(),
            ),
            'https://datatug.app',
          ).href,
      });
    } catch (e) {
      if (generation === this.generation)
        this.error.set(
          e instanceof Error ? e.message : 'Database schema is unavailable.',
        );
    } finally {
      clearTimeout(timer);
      if (generation === this.generation) this.loading.set(false);
    }
  }
}
