import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { checkmarkCircleOutline, closeOutline } from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import type { IProjectRef } from '../../../core/project-context';
import type { QueryConnectionDescriptor } from '../../../queries/query-dispatch';
import { CliPointerComponent } from '../../../components/cli-pointer/cli-pointer.component';
import {
  CLOUD_DEMO_DB_PICKS,
  CloudProjectApiService,
  type CloudDemoDb,
} from '../../../services/project/cloud-project-api.service';

addIcons({ checkmarkCircleOutline, closeOutline });

/** What the sheet hands back when a pick was saved. */
export interface AddDemoDbResult {
  readonly demoDb: CloudDemoDb;
}

const LIST_UNREADABLE =
  "Couldn't read this project's database list. Reload and try again.";

function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown })?.status;
  return typeof status === 'number' ? status : undefined;
}

function hasDemoDb(
  connections: readonly QueryConnectionDescriptor[],
  demoDb: CloudDemoDb,
): boolean {
  return connections.some(
    (connection) =>
      connection.dataset === demoDb && connection.storage === 'sqlite',
  );
}

/**
 * Add database for a DataTug Cloud project in its own Space (journey REQ add-demodb-database): two one-click DemoDB.dev
 * picks, Chinook and Northwind, the samples whose pinned entries run in the browser. A pick calls `save_connection`
 * with `{demoDb}`; the server copies the pinned entry, and the client never writes Firestore. There is no SQL Server
 * Host/Port form here.
 */
@Component({
  selector: 'sneat-datatug-add-demodb-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonIcon,
    IonContent,
    IonList,
    IonItem,
    IonLabel,
    IonSpinner,
    CliPointerComponent,
  ],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Add database</ion-title>
        <ion-buttons slot="end">
          <ion-button aria-label="Close" (click)="close()"
            ><ion-icon name="close-outline"
          /></ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content>
      <ion-list lines="full" data-testid="demodb-picks">
        <ion-item lines="none">
          <ion-label class="ion-text-wrap" color="medium">
            Add a DemoDB.dev sample database. It runs in your browser, so
            nothing needs installing.
          </ion-label>
        </ion-item>
        @for (sample of picks; track sample.demoDb) {
          <ion-item [attr.data-testid]="'demodb-pick-' + sample.demoDb">
            <ion-label class="ion-text-wrap">
              <h2>{{ sample.title }}</h2>
              <p>{{ sample.description }}</p>
            </ion-label>
            @if (added().includes(sample.demoDb)) {
              <ion-icon
                slot="end"
                name="checkmark-circle-outline"
                color="success"
                aria-hidden="true"
              />
              <ion-label slot="end" color="medium">Added</ion-label>
            } @else {
              <ion-button
                slot="end"
                fill="outline"
                [disabled]="!!saving() || loading() || listUnreadable()"
                (click)="pick(sample.demoDb)"
              >
                @if (saving() === sample.demoDb) {
                  <ion-spinner name="dots" />
                } @else {
                  Add
                }
              </ion-button>
            }
          </ion-item>
        }
      </ion-list>
      @if (error(); as message) {
        <p
          role="alert"
          class="ion-padding-horizontal"
          data-testid="demodb-error"
        >
          {{ message }}
        </p>
      }
      <sneat-datatug-cli-pointer />
    </ion-content>
  `,
})
export class AddDemoDbSheetComponent implements OnInit {
  /** Set by `ModalController.create({ componentProps })`. */
  projectRef?: IProjectRef;
  private readonly modal = inject(ModalController);
  private readonly api = inject(CloudProjectApiService);
  protected readonly picks = CLOUD_DEMO_DB_PICKS;
  protected readonly loading = signal(true);
  protected readonly saving = signal<CloudDemoDb | undefined>(undefined);
  protected readonly added = signal<readonly CloudDemoDb[]>([]);
  protected readonly error = signal<string | undefined>(undefined);
  /** The catalog or its revision could not be read: a save cannot be sent without `ifMatch`. */
  protected readonly listUnreadable = signal(false);
  private revision?: string;
  /** One operation id per pick until it succeeds, so retrying a lost response replays the same save. */
  private readonly operations = new Map<CloudDemoDb, string>();

  ngOnInit(): void {
    void this.readCatalog().finally(() => this.loading.set(false));
  }

  close(): void {
    void this.modal.dismiss();
  }

  private async readCatalog(): Promise<readonly QueryConnectionDescriptor[]> {
    const ref = this.projectRef;
    if (!ref) return [];
    try {
      const catalog = await firstValueFrom(this.api.connectionCatalog(ref));
      this.revision = catalog.revision;
      this.listUnreadable.set(!catalog.revision);
      if (!catalog.revision) this.error.set(LIST_UNREADABLE);
      else if (this.error() === LIST_UNREADABLE) this.error.set(undefined);
      this.added.set(
        this.picks
          .map((pick) => pick.demoDb)
          .filter((demoDb) => hasDemoDb(catalog.connections, demoDb)),
      );
      return catalog.connections;
    } catch {
      this.revision = undefined;
      this.listUnreadable.set(true);
      this.error.set(LIST_UNREADABLE);
      return [];
    }
  }

  async pick(demoDb: CloudDemoDb): Promise<void> {
    const ref = this.projectRef;
    if (!ref || this.saving()) return;
    this.saving.set(demoDb);
    this.error.set(undefined);
    try {
      if (!this.revision) {
        await this.readCatalog();
        if (!this.revision) return; // The sheet says why; nothing is sent without a revision.
      }
      await this.save(ref, demoDb, true);
      this.operations.delete(demoDb);
      this.added.update((list) => [...list, demoDb]);
      this.api.notifyConnectionsChanged(ref);
      const result: AddDemoDbResult = { demoDb };
      await this.modal.dismiss(result);
    } catch (error) {
      const status = statusOf(error);
      if (this.listUnreadable()) return;
      this.error.set(
        status === 403
          ? 'Adding a database needs the owner or contributor role on this project.'
          : status === 401
            ? 'Sign in again to add a database.'
            : 'The database could not be added. Please try again.',
      );
    } finally {
      this.saving.set(undefined);
    }
  }

  private async save(
    ref: IProjectRef,
    demoDb: CloudDemoDb,
    retryOnConflict: boolean,
  ): Promise<void> {
    let operationId = this.operations.get(demoDb);
    if (!operationId) {
      operationId = crypto.randomUUID();
      this.operations.set(demoDb, operationId);
    }
    const ifMatch = this.revision;
    if (!ifMatch) throw new Error(LIST_UNREADABLE);
    try {
      await firstValueFrom(
        this.api.saveDemoConnection(ref, { demoDb, operationId, ifMatch }),
      );
    } catch (error) {
      if (statusOf(error) !== 409 || !retryOnConflict) throw error;
      // Another save moved the revision: re-read, and add only if it is still missing. Never overwrite.
      const connections = await this.readCatalog();
      if (hasDemoDb(connections, demoDb)) return;
      this.operations.delete(demoDb);
      await this.save(ref, demoDb, false);
    }
  }
}
