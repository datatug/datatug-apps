import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { IonButton, IonIcon, IonItem, IonLabel, IonList } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { serverOutline } from 'ionicons/icons';
import { Subscription, filter } from 'rxjs';
import {
  equalProjectRef,
  type IProjectRef,
} from '../../../core/project-context';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { projectPageHref } from '../../../nav/project-page-href';
import type { QueryConnectionDescriptor } from '../../../queries/query-dispatch';
import { CloudProjectApiService } from '../../../services/project/cloud-project-api.service';
import { ProjectItemCreationService } from '../../../services/project/project-item-creation.service';
import { findDemoSqliteDataset } from '../../../queries/demo-sqlite-catalog';

addIcons({ serverOutline });

/** What the tab read: the project's first database, or undefined when it has none. */
export interface FirstProjectConnection {
  readonly projectRef: IProjectRef;
  readonly connectionId: string | undefined;
}

/** One row of the Databases tab: a connection of the project's own catalog and where it opens. */
interface DatabaseRow {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  readonly href: string;
  /** The Data access page; the row's connection is passed as its `connectionId` query parameter. */
  readonly accessHref: string;
}

function databaseRow(
  ref: IProjectRef,
  connection: QueryConnectionDescriptor,
): DatabaseRow | undefined {
  const id = connection.id;
  if (!id) return undefined;
  const dataset = connection.dataset
    ? findDemoSqliteDataset(connection.dataset)
    : undefined;
  return {
    id,
    title: dataset?.title ?? connection.dataset ?? id,
    detail: [
      connection.storage === 'sqlite' ? 'SQLite' : connection.storage,
      connection.browserFixture ? 'runs in this browser' : undefined,
    ]
      .filter(Boolean)
      .join(' · '),
    href: projectPageHref(ref, ['browser-db', id]),
    accessHref: projectPageHref(ref, 'access'),
  };
}

/**
 * The Databases tab of a DataTug Cloud project in its own Space: the connections of the project's own catalog
 * (`connection_catalog`), each opening its tables, and Add database (journey REQ add-demodb-database). It re-reads the
 * catalog when a connection is saved, so a new entry appears without a reload.
 */
@Component({
  selector: 'sneat-datatug-space-project-databases',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ListCardComponent,
    ErrorStateComponent,
    RouterLink,
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
  ],
  template: `
    <sneat-datatug-list-card
      cardTitle="Databases"
      testId="overview-databases-panel"
      [filterable]="false"
      [count]="rows()?.length"
    >
      <ion-button
        listActions
        size="small"
        fill="outline"
        data-testid="add-database"
        (click)="addDatabase()"
        >+ Add</ion-button
      >
      <ion-list listRows>
        @if (error(); as failure) {
          <sneat-datatug-error-state
            compact
            what="the databases"
            [error]="failure"
            (retry)="reload()"
          />
        } @else if (rows(); as list) {
          @for (row of list; track row.id) {
            <ion-item
              button
              detail
              [routerLink]="row.href"
              [lines]="$last ? 'none' : undefined"
              [attr.data-testid]="'database-' + row.id"
            >
              <ion-icon
                name="server-outline"
                slot="start"
                color="medium"
                aria-hidden="true"
              />
              <ion-label>
                <h3>{{ row.title }}</h3>
                @if (row.detail) {
                  <p>{{ row.detail }}</p>
                }
              </ion-label>
              <!-- The row itself opens the tables, so this click must not reach it. -->
              <ion-button
                slot="end"
                size="small"
                fill="clear"
                [attr.data-testid]="'manage-access-' + row.id"
                [routerLink]="row.accessHref"
                [queryParams]="{ connectionId: row.id }"
                (click)="$event.stopPropagation()"
                >Manage access</ion-button
              >
            </ion-item>
          } @empty {
            <ion-item lines="none" data-testid="databases-empty">
              <ion-label color="medium" class="ion-text-wrap"
                >No databases yet. Add a DemoDB.dev sample to browse and query
                it here.</ion-label
              >
              <ion-button slot="end" (click)="addDatabase()"
                >Add database</ion-button
              >
            </ion-item>
          }
        } @else {
          <ion-item lines="none"
            ><ion-label role="status">Loading databases…</ion-label></ion-item
          >
        }
      </ion-list>
    </sneat-datatug-list-card>
  `,
})
export class SpaceProjectDatabasesComponent {
  private readonly api = inject(CloudProjectApiService);
  private readonly creation = inject(ProjectItemCreationService);
  readonly projectRef = input<IProjectRef | undefined>(undefined);
  /**
   * The first database each successful catalog read finds, so the Overview's intro panel can link its Browse stage
   * with no catalog read of its own (journey REQ video-panel).
   */
  readonly firstConnection = output<FirstProjectConnection>();
  protected readonly rows = signal<readonly DatabaseRow[] | undefined>(
    undefined,
  );
  protected readonly error = signal<unknown>(undefined);
  private read?: Subscription;

  constructor() {
    effect(() => {
      const ref = this.projectRef();
      untracked(() => this.load(ref));
    });
    this.api.connectionsChanged
      .pipe(
        filter((ref) => equalProjectRef(ref, this.projectRef())),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe(() => this.load(this.projectRef(), true));
    inject(DestroyRef).onDestroy(() => this.read?.unsubscribe());
  }

  protected reload(): void {
    this.load(this.projectRef());
  }

  protected addDatabase(): void {
    void this.creation.open(this.projectRef(), 'database', {
      cloudProject: true,
    });
  }

  /** `keepRows`: a refresh after a save keeps the current list on screen instead of flashing "Loading". */
  private load(ref: IProjectRef | undefined, keepRows = false): void {
    this.read?.unsubscribe();
    this.error.set(undefined);
    if (!keepRows) this.rows.set(undefined);
    if (!ref) return;
    this.read = this.api.connectionCatalog(ref).subscribe({
      next: (catalog) => {
        if (!equalProjectRef(ref, this.projectRef())) return;
        const rows = catalog.connections
          .filter((connection) => !connection.archived)
          .map((connection) => databaseRow(ref, connection))
          .filter((row): row is DatabaseRow => !!row);
        this.rows.set(rows);
        this.firstConnection.emit({
          projectRef: ref,
          connectionId: rows[0]?.id,
        });
      },
      error: (error: unknown) => {
        if (!equalProjectRef(ref, this.projectRef())) return;
        this.rows.set(undefined);
        this.error.set(error);
      },
    });
  }
}
