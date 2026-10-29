import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  OnDestroy,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { refreshOutline } from 'ionicons/icons';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonIcon,
  IonLabel,
  IonList,
  IonMenuButton,
  IonInput,
  IonSpinner,
  IonTitle,
  IonToolbar,
  ViewWillEnter,
} from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { of, Subscription } from 'rxjs';
import { IProjectRef, equalProjectRef } from '../../core/project-context';
import { PageContentComponent } from '../../components/page-content/page-content.component';
import { projectPageHref } from '../../nav/project-page-href';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { agentBaseUrl } from '../../services/repo/agent-url';
import {
  lifecycleGroupLabel,
  ProjectLifecycleCatalog,
  ProjectUsageItem,
  validLifecycleCatalog,
} from './project-lifecycle-contract';
import { ProjectLifecycleService } from './project-lifecycle.service';

@Component({
  selector: 'sneat-datatug-archived-items-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageContentComponent,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonIcon,
    IonLabel,
    IonList,
    IonMenuButton,
    IonInput,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
  styles: `
    ion-card {
      margin-block: 8px 16px;
    }
    ion-card-content p {
      margin: 0;
    }
    ion-card-content p + p {
      margin-top: 12px;
    }
    ion-label {
      overflow-wrap: anywhere;
    }
    .manage {
      min-height: 44px;
      margin-inline: 8px 0;
    }
    .status {
      padding: 16px;
      margin: 0;
    }
  `,
  template: ` <ion-header
      ><ion-toolbar color="light">
        <ion-buttons slot="start"
          ><ion-back-button [defaultHref]="overviewHref()" /><ion-menu-button
        /></ion-buttons>
        <ion-title>Archive</ion-title>
        <ion-buttons slot="end"
          ><ion-button
            aria-label="Refresh archived items"
            (click)="reload()"
            [disabled]="loading() || !!managing()"
            ><ion-icon
              slot="icon-only"
              [icon]="refreshIcon"
              aria-hidden="true" /></ion-button
        ></ion-buttons> </ion-toolbar
    ></ion-header>
    <ion-content color="light"
      ><sneat-datatug-page-content>
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Project archive</ion-label></ion-item-divider
          >
          <ion-card-content
            ><p>
              Archived items stay in this project and keep their references and
              history. Manage an item to review its usage and restore it.
            </p>
            @if (demo()) {
              <p>
                This demo project is read-only. Fork it to manage your own
                items.
              </p>
              <ion-button fill="outline" (click)="fork()"
                >Fork project</ion-button
              >
            }
          </ion-card-content>
        </ion-card>
        <ion-card>
          <ion-item-divider color="light"
            ><ion-label>Archived content</ion-label></ion-item-divider
          >
          @if (loading()) {
            <p class="status" role="status">
              <ion-spinner name="dots" /> Loading archived items…
            </p>
          } @else if (error()) {
            <div class="status" role="alert">
              {{ error() }}
              <ion-button fill="clear" (click)="reload()">Retry</ion-button>
            </div>
          } @else if (catalog()) {
            @if (!catalog()?.complete) {
              <p class="status" role="status">
                Project usage is not fully verified. Item actions stay
                unavailable until all retained references can be checked.
              </p>
            }
            @if (catalog()?.items?.length) {
              <ion-item lines="none"
                ><ion-input
                  type="search"
                  aria-label="Filter archived items"
                  placeholder="Filter archived items"
                  [clearInput]="true"
                  [value]="filter()"
                  (ionInput)="filter.set($event.detail.value || '')"
              /></ion-item>
              <ion-list>
                @for (group of groups(); track group.kind) {
                  <ion-item-divider color="light"
                    ><ion-label>{{ group.label }}</ion-label></ion-item-divider
                  >
                  @for (item of group.items; track item.ref?.id) {
                    <ion-item
                      ><ion-label class="ion-text-wrap"
                        ><h2>{{ item.title || item.ref?.id }}</h2>
                        <p>{{ item.ref?.id }}</p></ion-label
                      >
                      <ion-button
                        class="manage"
                        slot="end"
                        fill="clear"
                        [attr.aria-label]="
                          'Manage archived ' +
                          item.ref?.kind +
                          ': ' +
                          (item.title || item.ref?.id)
                        "
                        [disabled]="!!managing()"
                        (click)="manage(item)"
                        >Manage</ion-button
                      >
                    </ion-item>
                  }
                } @empty {
                  <ion-item
                    ><ion-label
                      >No archived items match your filter.</ion-label
                    ></ion-item
                  >
                }
              </ion-list>
            } @else {
              <p class="status">
                No archived items are visible in this project.
              </p>
            }
          } @else {
            <p class="status">Open a project to view its archived items.</p>
          }
          @if (manageError()) {
            <p class="status" role="alert">{{ manageError() }}</p>
          }
        </ion-card>
      </sneat-datatug-page-content></ion-content
    >`,
})
export class ArchivedItemsPageComponent implements OnDestroy, ViewWillEnter {
  readonly refreshIcon = refreshOutline;
  private readonly nav = inject(DatatugNavContextService);
  private readonly api = inject(ProjectQueryApiService);
  private readonly lifecycle = inject(ProjectLifecycleService);
  private readonly mutations = inject(ProjectMutationService);
  private readonly router = inject(Router);
  private readonly agent = inject(AgentContextService, { optional: true });
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  private readonly project = toSignal(this.nav.currentProject, {
    initialValue: undefined,
  });
  private readonly environment = toSignal(this.nav.currentEnv, {
    initialValue: undefined,
  });
  private readonly account = toSignal(this.auth?.authState ?? of(undefined), {
    initialValue: undefined,
  });
  readonly ref = computed(() => this.project()?.ref);
  readonly demo = computed(() => this.mutations.isDemo(this.ref()));
  readonly overviewHref = computed(() =>
    projectPageHref(this.ref(), 'overview', this.router.url),
  );
  readonly loading = signal(false);
  readonly catalog = signal<ProjectLifecycleCatalog | undefined>(undefined);
  readonly error = signal('');
  readonly manageError = signal('');
  readonly managing = signal('');
  readonly filter = signal('');
  readonly groups = computed(() => {
    const filter = this.filter().trim().toLocaleLowerCase();
    const groups = new Map<string, ProjectUsageItem[]>();
    for (const item of this.catalog()?.items ?? []) {
      const kind = item.ref?.kind || '';
      if (
        filter &&
        ![item.title, item.ref?.id, lifecycleGroupLabel(kind)].some((text) =>
          text?.toLocaleLowerCase().includes(filter),
        )
      )
        continue;
      groups.set(kind, [...(groups.get(kind) ?? []), item]);
    }
    return [...groups]
      .map(([kind, items]) => ({
        kind,
        label: lifecycleGroupLabel(kind),
        items: items.sort((a, b) =>
          (a.title || a.ref?.id || '').localeCompare(
            b.title || b.ref?.id || '',
          ),
        ),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  });
  private generation = 0;
  private readonly catalogCurrent = signal<(() => boolean) | undefined>(undefined);
  private disposed = false;
  private request?: Subscription;
  private readonly refresh = signal(0);
  private securityContext(ref: IProjectRef | undefined): string | undefined {
    return ref && !['github', 'github.com', 'firestore'].includes(ref.storeId)
      ? this.agent?.contextFor(agentBaseUrl(ref.storeId)).securityContextId()
      : undefined;
  }
  constructor() {
    effect(() => {
      const ref = this.ref(),
        environment = this.environment()?.id;
      const actor = this.account()?.user?.uid,
        security = this.securityContext(ref);
      this.refresh();
      const generation = ++this.generation;
      this.request?.unsubscribe();
      this.catalogCurrent.set(undefined);
      this.catalog.set(undefined);
      this.error.set('');
      this.manageError.set('');
      this.managing.set('');
      this.loading.set(!!ref);
      if (!ref || this.disposed) return;
      const current = () =>
        !this.disposed &&
        generation === this.generation &&
        equalProjectRef(ref, this.ref()) &&
        environment === this.environment()?.id &&
        actor === this.account()?.user?.uid &&
        security === this.securityContext(this.ref());
      this.request = this.api
        .lifecycleCatalog(ref, true, environment ? { environment } : undefined)
        .subscribe({
          next: (catalog) => {
            if (!current()) return;
            if (!validLifecycleCatalog(catalog, true)) {
              this.error.set(
                'The archive response could not be verified. Refresh to try again.',
              );
              this.loading.set(false);
              return;
            }
            this.catalogCurrent.set(current);
            this.catalog.set(catalog);
            this.loading.set(false);
          },
          error: () => {
            if (current()) {
              this.error.set(
                'Archived items are unavailable for this connection. Check project permissions and whether the server supports verified project usage.',
              );
              this.loading.set(false);
            }
          },
        });
    });
  }
  reload(): void {
    if (!this.managing()) this.refresh.update((value) => value + 1);
  }
  // Ionic retains routed pages. Re-entering must see archives created elsewhere
  // even when the project/environment observable has not emitted again.
  ionViewWillEnter(): void {
    this.refresh.update((value) => value + 1);
  }
  async fork(): Promise<void> {
    await this.mutations.fork(this.ref());
  }
  async manage(item: ProjectUsageItem): Promise<void> {
    const loaded = this.catalogCurrent();
    const ref = this.ref(),
      object = item.ref,
      environment = this.environment()?.id;
    if (
      !loaded?.() ||
      !ref ||
      !object ||
      this.managing() ||
      !this.catalog()?.items.includes(item)
    )
      return;
    const generation = this.generation,
      actor = this.account()?.user?.uid,
      security = this.securityContext(ref);
    const current = () =>
      loaded === this.catalogCurrent() && loaded() &&
      !this.disposed &&
      generation === this.generation &&
      equalProjectRef(ref, this.ref()) &&
      environment === this.environment()?.id &&
      actor === this.account()?.user?.uid &&
      security === this.securityContext(this.ref());
    this.managing.set(JSON.stringify(object));
    this.manageError.set('');
    try {
      const result = await this.lifecycle.manage(
        ref,
        object,
        item.title || object.id,
        { environment, scopeCurrent: current },
      );
      if (current() && result?.refresh)
        this.refresh.update((value) => value + 1);
    } catch {
      if (current())
        this.manageError.set('Item management could not be opened. Try again.');
    } finally {
      if (current()) this.managing.set('');
    }
  }
  ngOnDestroy(): void {
    this.disposed = true;
    this.generation++;
    this.request?.unsubscribe();
  }
}
