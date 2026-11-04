import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonItem,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { ProjectDatabase } from '../../models/definition/project';
import { ProjectService } from '../../services/project/project.service';
import { projectItemScope } from '../lifecycle/project-item-scope';
import {
  PUBLIC_OVDB_CONNECTION_RECOVERY,
  PendingPublicOvdbConnection,
  PublicOvdbConnectionService,
  PublicOvdbConnectionState,
  matchesPublicOvdbConnectionResult,
  publicOvdbRecoveryKey,
} from '../../services/project/public-ovdb-connection.service';

@Component({
  selector: 'sneat-datatug-public-ovdb-connection-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonButton,
    IonButtons,
    IonContent,
    IonFooter,
    IonHeader,
    IonItem,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
  styles: [
    'ion-button { min-width: 44px; min-height: 44px; } ion-label { white-space: normal; } ion-footer { padding: 8px 12px; } ion-footer ion-buttons { justify-content: flex-end; flex-wrap: wrap; gap: 8px; }',
  ],
  template: ` <ion-header
      ><ion-toolbar color="light"
        ><ion-title>Add connection</ion-title
        ><ion-buttons slot="end"
          ><ion-button (click)="close()" [disabled]="busy()"
            >Close</ion-button
          ></ion-buttons
        ></ion-toolbar
      ></ion-header
    >
    <ion-content class="ion-padding">
      <p>
        Connect a configured public database to
        <strong>{{ environmentId }}</strong
        >. The database address comes from this project's configuration.
      </p>
      @if (loading()) {
        <p role="status"><ion-spinner /> Checking configured databases…</p>
      }
      @if (checking() && !loading()) {
        <p role="status">Checking this environment's connection…</p>
      }
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
      @if (databases().length) {
        <ion-item
          ><ion-select
            label="Database"
            interface="popover"
            [value]="selectedId()"
            [disabled]="busy() || !!pending()"
            (ionChange)="select($event.detail.value)"
          >
            @for (database of databases(); track database.id) {
              <ion-select-option [value]="database.id">{{
                database.title || database.id
              }}</ion-select-option>
            }
          </ion-select></ion-item
        >
      } @else if (!loading() && !error()) {
        <p>
          No configured public databases are available. Add a database
          definition to this project before connecting it to an environment.
        </p>
      }
      @if (state(); as state) {
        <p>
          Connection ID: <strong>{{ state.connectionId }}</strong>
        </p>
        @if (!state.canAdd && !pending()) {
          <p role="status">
            {{ state.reason || 'This provider cannot add this connection.' }}
          </p>
        }
      }
      @if (pending()) {
        <p role="status">
          This operation is awaiting confirmation. Checking or retrying uses the
          same operation ID.
        </p>
      }
      @if (recoveryOnly()) {
        <p role="status">
          Your account or agent session changed. You can check the retained
          operation's status after this provider verifies the same scope and
          actor. Creating or retrying a write stays disabled.
        </p>
      }
      @if (error() && !pending()) {
        <ion-button
          fill="outline"
          [disabled]="busy() || loading()"
          (click)="load()"
          >Retry</ion-button
        >
      }
    </ion-content>
    <ion-footer
      ><ion-buttons>
        @if (pending()) {
          <ion-button
            fill="outline"
            [disabled]="!ready() || busy()"
            (click)="checkStatus()"
            >Check status</ion-button
          >
          <ion-button
            fill="solid"
            [disabled]="!ready() || busy() || recoveryOnly()"
            (click)="submit()"
            >Retry operation</ion-button
          >
        } @else {
          <ion-button
            fill="solid"
            [disabled]="!ready() || !state()?.canAdd || busy()"
            (click)="submit()"
            >Add connection</ion-button
          >
        }
        @if (busy()) {
          <ion-spinner aria-label="Saving connection" />
        }</ion-buttons
    ></ion-footer>`,
})
export class PublicOvdbConnectionDialogComponent implements OnInit {
  projectRef!: IProjectRef;
  environmentId!: string;
  scopeCurrent!: () => boolean;
  private readonly projects = inject(ProjectService);
  private readonly connections = inject(PublicOvdbConnectionService);
  private readonly recovery = inject(PUBLIC_OVDB_CONNECTION_RECOVERY);
  private readonly modalController = inject(ModalController);
  private readonly destroy = inject(DestroyRef);
  private readonly scope = projectItemScope(
    () => this.projectRef,
    () => this.environmentId,
  );
  private admittedIdentity = '';
  private generation = 0;
  private selectionGeneration = 0;
  readonly databases = signal<readonly ProjectDatabase[]>([]);
  readonly selectedId = signal('');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly state = signal<PublicOvdbConnectionState | undefined>(undefined);
  readonly pending = signal<PendingPublicOvdbConnection | undefined>(undefined);
  readonly recoveryOnly = signal(false);
  readonly blocked = signal(false);
  readonly checking = signal(false);
  readonly ready = computed(
    () => !!this.state() && !this.blocked() && this.current(),
  );
  constructor() {
    effect(() => {
      if (this.admittedIdentity && !this.current())
        void this.modalController.dismiss(undefined, 'scope-changed');
    });
  }
  ngOnInit(): void {
    this.admittedIdentity = this.scope();
    void this.load();
  }
  private current(): boolean {
    return (
      !this.destroy.destroyed &&
      this.admittedIdentity === this.scope() &&
      !!this.scopeCurrent?.()
    );
  }
  private key(): string {
    return publicOvdbRecoveryKey(this.projectRef, this.environmentId);
  }
  async load(): Promise<void> {
    if (!this.current() || this.busy()) return;
    const generation = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    this.state.set(undefined);
    this.blocked.set(false);
    try {
      const summary = await firstValueFrom(
        this.projects
          .getSummary(this.projectRef, true)
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!this.current() || generation !== this.generation) return;
      if (!summary)
        throw new Error('Project configuration could not be loaded.');
      this.databases.set(
        (summary.databases ?? []).filter(
          (database) => !!database.connectionId && !!database.ovdb,
        ),
      );
      const pending = await this.recovery.read(this.key());
      if (!this.current() || generation !== this.generation) return;
      if (
        pending &&
        (!pending.request ||
          typeof pending.request.databaseId !== 'string' ||
          typeof pending.connectionId !== 'string')
      ) {
        this.blocked.set(true);
        throw new Error(
          'An operation is awaiting its original account or agent session. Reconnect that identity to check its result.',
        );
      }
      this.pending.set(pending);
      this.recoveryOnly.set(
        !!pending && pending.identity !== this.admittedIdentity,
      );
      const selected =
        pending?.request.databaseId ||
        this.selectedId() ||
        this.databases()[0]?.id;
      if (selected) await this.select(selected);
    } catch (error) {
      if (this.current() && generation === this.generation)
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Connection configuration could not be loaded.',
        );
    } finally {
      if (this.current() && generation === this.generation)
        this.loading.set(false);
    }
  }
  async select(id: string): Promise<void> {
    if (
      !this.current() ||
      this.blocked() ||
      this.busy() ||
      (this.pending() && this.pending()?.request.databaseId !== id)
    )
      return;
    const selection = ++this.selectionGeneration;
    const database = this.databases().find((database) => database.id === id);
    this.selectedId.set(id);
    this.state.set(undefined);
    this.error.set('');
    if (!database) {
      this.error.set(
        'This database is no longer configured. Reload the project before retrying.',
      );
      return;
    }
    this.checking.set(true);
    try {
      const state = await firstValueFrom(
        this.connections
          .read(
            this.projectRef,
            this.environmentId,
            database.id,
            database.connectionId,
          )
          .pipe(takeUntilDestroyed(this.destroy)),
      );
      if (
        !this.current() ||
        selection !== this.selectionGeneration ||
        this.selectedId() !== id
      )
        return;
      const pending = this.pending();
      if (
        pending &&
        (JSON.stringify(pending.request.scope) !==
          JSON.stringify(state.scope) ||
          pending.request.environmentId !== state.environmentId ||
          pending.connectionId !== state.connectionId ||
          !pending.request.ifRevision ||
          !new RegExp('^' + state.scopeBinding + '\\.[a-f0-9-]{36}$').test(
            pending.request.operationId,
          ))
      )
        throw new Error(
          'The retained operation no longer matches this provider scope. Reconnect its original authority.',
        );
      this.state.set(state);
    } catch (error) {
      if (
        this.current() &&
        selection === this.selectionGeneration &&
        this.selectedId() === id
      )
        this.error.set(
          error instanceof Error
            ? error.message
            : 'The provider could not verify this connection.',
        );
    } finally {
      if (selection === this.selectionGeneration) this.checking.set(false);
    }
  }
  async submit(): Promise<void> {
    await this.run(false);
  }
  async checkStatus(): Promise<void> {
    await this.run(true);
  }
  private async run(statusOnly: boolean): Promise<void> {
    const state = this.state();
    if (
      !state ||
      !this.ready() ||
      !this.current() ||
      this.busy() ||
      (!this.pending() && !state.canAdd) ||
      (statusOnly && !this.pending()) ||
      (!statusOnly && this.recoveryOnly())
    )
      return;
    this.busy.set(true);
    this.error.set('');
    try {
      const pending = this.pending() ?? {
        identity: this.admittedIdentity,
        connectionId: state.connectionId,
        request: {
          scope: state.scope,
          ifRevision: state.revision,
          operationId: `${state.scopeBinding}.${crypto.randomUUID()}`,
          environmentId: state.environmentId,
          databaseId: state.databaseId,
        },
      };
      if (!statusOnly) await this.recovery.write(this.key(), pending);
      if (!this.current()) return;
      this.pending.set(pending);
      const result = await firstValueFrom(
        (statusOnly
          ? this.connections.status(this.projectRef, pending.request)
          : this.connections.create(this.projectRef, pending.request)
        ).pipe(takeUntilDestroyed(this.destroy)),
      );
      if (!this.current()) return;
      if (!matchesPublicOvdbConnectionResult(result, pending))
        throw new Error(
          'The provider has not confirmed this operation. Check its status or retry the same operation.',
        );
      await this.recovery.remove(this.key(), pending.request.operationId);
      if (this.current())
        await this.modalController.dismiss(
          { refresh: true, connectionId: pending.connectionId },
          'created',
        );
    } catch (error) {
      if (this.current())
        this.error.set(
          error instanceof Error
            ? error.message
            : 'The operation outcome is unknown. Check status or retry the same operation.',
        );
    } finally {
      this.busy.set(false);
    }
  }
  close(): void {
    if (!this.busy()) void this.modalController.dismiss();
  }
}
