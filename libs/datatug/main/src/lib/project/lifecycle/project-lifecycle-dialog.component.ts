import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  OnDestroy,
  OnInit,
  signal,
} from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { firstValueFrom, Subject, Subscription, takeUntil } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import {
  lifecycleGroupLabel,
  lifecycleObjectLabel,
  ProjectLifecycleAction,
  ProjectLifecycleContext,
  ProjectLifecycleReview,
  ProjectObjectRef,
  sameProjectObject,
  validLifecycleReview,
} from './project-lifecycle-contract';

@Component({
  selector: 'sneat-datatug-project-lifecycle-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonButton,
    IonButtons,
    IonContent,
    IonFooter,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
  styles: `
    .summary {
      padding: 16px;
    }
    .summary h2 {
      margin: 0 0 12px;
      overflow-wrap: anywhere;
    }
    .summary p {
      margin: 8px 0 0;
    }
    ion-label {
      overflow-wrap: anywhere;
    }
    .usage-heading {
      margin: 0 16px 8px;
      font-size: 1rem;
    }
    .lifecycle-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 8px 12px;
    }
    ion-button {
      min-width: 44px;
      min-height: 44px;
    }
    .lifecycle-actions ion-button {
      margin: 0;
    }
  `,
  template: `<ion-header
      ><ion-toolbar color="light"
        ><ion-title>Manage {{ objectLabel }}</ion-title
        ><ion-buttons slot="end"
          ><ion-button (click)="close()" [disabled]="busy()"
            >Close</ion-button
          ></ion-buttons
        ></ion-toolbar
      ></ion-header
    >
    <ion-content>
      <div class="summary">
        <h2>{{ title || object?.id }}</h2>
        @if (object?.id && title && title !== object?.id) {
          <p data-testid="selected-item-id">Item ID: {{ object?.id }}</p>
        }
        @if (permissionContext?.environment) {
          <p>Environment: {{ permissionContext.environment }}</p>
        }
        @if (unavailableReason) {
          <p role="status">{{ unavailableReason }}</p>
        }
        @if (loading()) {
          <p role="status">
            <ion-spinner name="dots" /> Checking project usage…
          </p>
        } @else if (error()) {
          <p role="alert">{{ error() }}</p>
          @if (!uncertain()) {
            <ion-button fill="outline" (click)="load()"
              >Retry usage check</ion-button
            >
          }
        } @else if (!review()?.complete) {
          <p role="status">
            The full reference inventory is unavailable, so permanent deletion
            is disabled. Archive and Restore are available only when this
            provider verifies support.
          </p>
        } @else {
          @if (activeReferences()) {
            <p>
              Active items use this {{ objectLabel }}. Archiving preserves their
              access and execution. Deletion is blocked while any reference is
              retained.
            </p>
          } @else if (review()?.incoming?.length) {
            <p>
              Only inactive items, favorites or retained history reference this
              {{ objectLabel }}. Archiving preserves those references; deletion
              is blocked while any reference is retained.
            </p>
          } @else {
            <p>
              No retained references were found. Archiving keeps the item and
              lets you restore it later. Deleting permanently removes this item.
            </p>
          }
          <p>
            Archive hides this item from active lists and preserves references,
            access and execution. Restore returns it to active lists.
          </p>
        }
        @if (confirming(); as action) {
          <p role="alert">
            {{
              action === 'delete'
                ? 'Permanently delete'
                : action === 'archive'
                  ? 'Archive'
                  : 'Restore'
            }}
            “{{ title || object?.id }}”?
            @if (object?.id && title && title !== object?.id) {
              <span>Item ID: {{ object?.id }}</span>
            }
          </p>
        }
      </div>
      @if (groups().length) {
        <h3 class="usage-heading">Used by</h3>
      }
      @for (group of groups(); track group.kind) {
        <ion-list>
          <ion-item-divider color="light"
            ><ion-label
              >{{ group.kind }} · {{ group.items.length }}</ion-label
            ></ion-item-divider
          >
          @for (item of group.items; track $index) {
            <ion-item
              ><ion-label class="ion-text-wrap"
                >{{
                  item.restricted
                    ? 'Restricted item'
                    : item.title || item.ref?.id
                }}
                <p>
                  {{
                    item.historical
                      ? 'Retained reference'
                      : item.archived
                        ? 'Archived'
                        : 'Active'
                  }}
                </p></ion-label
              ></ion-item
            >
          }
        </ion-list>
      }
    </ion-content>
    <ion-footer
      ><div class="lifecycle-actions">
        @if (confirming(); as action) {
          <ion-button
            fill="clear"
            (click)="confirming.set(undefined)"
            [disabled]="busy()"
            >Cancel</ion-button
          >
          <ion-button
            [color]="action === 'delete' ? 'danger' : 'primary'"
            (click)="apply()"
            [disabled]="busy()"
          >
            @if (busy()) {
              <ion-spinner slot="start" />
            }
            Confirm {{ action }}</ion-button
          >
        } @else {
          @if (review()?.target?.archived) {
            <ion-button
              fill="outline"
              [disabled]="!canRestore()"
              (click)="confirming.set('restore')"
              >Restore</ion-button
            >
          } @else {
            <ion-button
              fill="outline"
              [disabled]="!canArchive()"
              (click)="confirming.set('archive')"
              >Archive</ion-button
            >
          }
          <ion-button
            fill="outline"
            color="danger"
            [disabled]="!canDelete()"
            (click)="confirming.set('delete')"
            >Delete</ion-button
          >
        }
      </div></ion-footer
    >`,
})
export class ProjectLifecycleDialogComponent implements OnInit, OnDestroy {
  projectRef?: IProjectRef;
  object?: ProjectObjectRef;
  get objectLabel(): string {
    return lifecycleObjectLabel(this.object?.kind);
  }
  title = '';
  permissionContext?: ProjectLifecycleContext;
  scopeCurrent?: () => boolean;
  unavailableReason?: string;
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly uncertain = signal(false);
  readonly review = signal<ProjectLifecycleReview | undefined>(undefined);
  readonly confirming = signal<ProjectLifecycleAction | undefined>(undefined);
  readonly activeReferences = computed(
    () =>
      this.review()?.incoming.some(
        (item) => !item.archived && !item.historical,
      ) ?? false,
  );
  private readonly available = computed(
    () =>
      !this.unavailableReason &&
      !this.loading() &&
      !this.busy() &&
      !this.error() &&
      !!this.review(),
  );
  private readonly visibilityAvailable = computed(
    () =>
      this.available() &&
      (!!this.review()?.complete || this.review()?.archiveSupported === true),
  );
  readonly canArchive = computed(
    () =>
      this.visibilityAvailable() &&
      !this.review()?.target.archived &&
      !!this.review()?.canArchive,
  );
  readonly canDelete = computed(
    () =>
      this.available() &&
      !!this.review()?.complete &&
      !!this.review()?.canDelete &&
      !this.review()?.incoming.length,
  );
  readonly canRestore = computed(
    () =>
      this.visibilityAvailable() &&
      !!this.review()?.target.archived &&
      !!this.review()?.canRestore,
  );
  readonly groups = computed(() => {
    const groups = new Map<
      string,
      ProjectLifecycleReview['incoming'][number][]
    >();
    for (const item of this.review()?.incoming ?? []) {
      const kind = item.restricted
        ? 'Other retained references'
        : lifecycleGroupLabel(item.ref?.kind);
      groups.set(kind, [...(groups.get(kind) ?? []), item]);
    }
    return [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([kind, items]) => ({ kind, items }));
  });
  private readonly api = inject(ProjectQueryApiService);
  private readonly injector = inject(Injector);
  private readonly modals = inject(ModalController);
  private readonly router = inject(Router);
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  private readonly subscriptions = new Subscription();
  private readonly cancelled = new Subject<void>();
  private generation = 0;
  private disposed = false;
  ngOnInit(): void {
    const scopeEffect = effect(
      () => {
        if (this.scopeCurrent && !this.scopeCurrent()) this.invalidate();
      },
      { injector: this.injector },
    );
    this.subscriptions.add(() => scopeEffect.destroy());
    this.subscriptions.add(
      this.router.events.subscribe((event) => {
        if (event instanceof NavigationStart) this.invalidate();
      }),
    );
    let initialized = false,
      actor: string | undefined;
    this.subscriptions.add(
      this.auth?.authState.subscribe((state) => {
        const next = state.user?.uid;
        if (initialized && next !== actor) this.invalidate();
        initialized = true;
        actor = next;
      }),
    );
    void this.load();
  }
  ngOnDestroy(): void {
    this.disposed = true;
    this.generation++;
    this.cancelled.next();
    this.cancelled.complete();
    this.subscriptions.unsubscribe();
  }
  private invalidate(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.cancelled.next();
    this.review.set(undefined);
    this.confirming.set(undefined);
    void this.modals.dismiss(
      undefined,
      'scope-changed',
      'project-lifecycle-dialog',
    );
  }
  async close(): Promise<void> {
    if (!this.busy())
      await this.modals.dismiss(
        { refresh: this.uncertain() },
        'close',
        'project-lifecycle-dialog',
      );
  }
  async load(): Promise<void> {
    const ref = this.projectRef,
      object = this.object;
    if (
      !ref ||
      !object ||
      this.busy() ||
      this.disposed ||
      this.uncertain() ||
      this.unavailableReason
    )
      return;
    if (this.scopeCurrent && !this.scopeCurrent()) {
      this.invalidate();
      return;
    }
    const generation = ++this.generation;
    this.review.set(undefined);
    this.confirming.set(undefined);
    this.error.set('');
    this.loading.set(true);
    try {
      const request = this.permissionContext
        ? this.api.lifecycleReview(ref, object, this.permissionContext)
        : this.api.lifecycleReview(ref, object);
      const review = await firstValueFrom(
        request.pipe(takeUntil(this.cancelled)),
      );
      if (this.disposed || generation !== this.generation) return;
      if (this.scopeCurrent && !this.scopeCurrent()) {
        this.invalidate();
        return;
      }
      if (!validLifecycleReview(review, object))
        throw new Error('Unverified usage response');
      this.review.set(review);
    } catch (error: unknown) {
      if (!this.disposed && generation === this.generation) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : undefined;
        this.error.set(
          status === 404 || status === 405 || status === 501
            ? 'Usage review is not available for this connection yet. Archive and delete are disabled to protect referenced items.'
            : 'Project usage could not be verified. Archive and delete remain unavailable. Check the connection and project permissions, then retry.',
        );
      }
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }
  async apply(): Promise<void> {
    if (this.scopeCurrent && !this.scopeCurrent()) {
      this.invalidate();
      return;
    }
    const ref = this.projectRef,
      object = this.object,
      review = this.review(),
      action = this.confirming();
    if (
      !ref ||
      !object ||
      !review ||
      !action ||
      this.disposed ||
      !(action === 'delete'
        ? this.canDelete()
        : action === 'archive'
          ? this.canArchive()
          : this.canRestore())
    )
      return;
    const generation = this.generation;
    const operationId = crypto.randomUUID();
    this.busy.set(true);
    try {
      const ack = await firstValueFrom(
        this.api
          .lifecycleChange(ref, {
            ...this.permissionContext,
            operationId,
            expectedRevision: review.revision,
            change: { object, action },
          })
          .pipe(takeUntil(this.cancelled)),
      );
      if (this.disposed || generation !== this.generation) return;
      if (this.scopeCurrent && !this.scopeCurrent()) {
        this.invalidate();
        return;
      }
      if (
        ack.operationId !== operationId ||
        typeof ack.revision !== 'string' ||
        !ack.revision.trim() ||
        ack.revision.length > 512 ||
        !sameProjectObject(ack.change?.object, object) ||
        ack.change.action !== action
      )
        throw new Error('Unconfirmed outcome');
      await this.modals.dismiss(
        { refresh: true, action },
        'changed',
        'project-lifecycle-dialog',
      );
    } catch {
      if (!this.disposed && generation === this.generation) {
        this.uncertain.set(true);
        this.confirming.set(undefined);
        this.review.set(undefined);
        this.error.set(
          'The result could not be confirmed. Close this dialog and reload the item before trying another action.',
        );
      }
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }
}
