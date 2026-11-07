import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  untracked,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonButton,
  IonCard,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSkeletonText,
  IonToolbar,
  ModalController,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { of, Subscription } from 'rxjs';
import { IEnvironmentSummary } from '../../../models/definition/environments';
import { environmentPresentation } from '../../../models/definition/environment-presentation';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { EnvironmentService, ENVIRONMENT_DETAILS_UNAVAILABLE } from '../../../services/unsorted/environment.service';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';
import { PageContentComponent } from '../../../components/page-content/page-content.component';
import { projectPageHref } from '../../../nav/project-page-href';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { addOutline, ellipsisVertical } from 'ionicons/icons';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { agentBaseUrl } from '../../../services/repo/agent-url';
import { isLocalProjectRef } from '../../../core/project-context';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { ProjectForkDialogComponent } from '../../../project/new-project/project-fork-dialog.component';
import { PublicOvdbConnectionDialogComponent } from '../../../project/new-project/public-ovdb-connection-dialog.component';
import { ProjectService } from '../../../services/project/project.service';
import { ProjectDatabase } from '../../../models/definition/project';

@Component({
  selector: 'sneat-datatug-environment',
  templateUrl: './environment-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SneatDatatugPageTitleComponent,
    PageContentComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonButton,
    IonMenuButton,
    IonBackButton,
    IonContent,
    IonCard,
    IonList,
    IonItem,
    IonItemDivider,
    IonSkeletonText,
    IonLabel,
    IonIcon,
  ],
  styles: [
    `
      ion-label {
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .manage-action {
        min-width: 44px;
        min-height: 44px;
      }
      .connection-heading {
        font-weight: 600;
      }
      .connection-short { display: none; }
      @media (max-width: 600px) { .connection-long { display: none; } .connection-short { display: inline; } }
    `,
  ],
})
export class EnvironmentPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly envService = inject(EnvironmentService);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly context = inject(DatatugNavContextService);
  private readonly nav = inject(DatatugNavService);
  private readonly projects = inject(ProjectService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly agent = inject(AgentContextService, {optional: true});
  private readonly auth = inject(SneatAuthStateService, {optional: true});
  private readonly account = toSignal(this.auth?.authState ?? of(undefined), {initialValue: undefined});
  readonly project = toSignal(this.context.currentProject, {initialValue: undefined});
  private readonly params = toSignal(this.route.paramMap, {initialValue: undefined});
  private readonly envId = computed(() => this.params()?.get('environmentId') || undefined);
  private readonly readIdentity = computed(() => {
    const ref = this.project()?.ref;
    const security = ref && !['github', 'github.com', 'firestore'].includes(ref.storeId)
      ? this.agent?.contextFor(agentBaseUrl(ref.storeId)).securityContextId() : undefined;
    return JSON.stringify([ref, this.envId(), this.account()?.user?.uid, this.account()?.status, security]);
  });
  private readonly loadedIdentity = signal<string | undefined>(undefined);
  private readonly refreshToken = signal(0);
  readonly env = signal<IEnvironmentSummary | undefined>(undefined);
  readonly error = signal(false);
  protected readonly unavailableMessage = signal('');
  private readonly databases = signal<readonly ProjectDatabase[]>([]);
  private readonly databaseScope = signal<string | undefined>(undefined);
  protected readonly databaseLinksLoading = signal(false);
  protected readonly databaseLinksError = signal(false);
  protected readonly legacyAssignments = computed(() => !this.databaseLinksLoading() && !this.databaseLinksError()
    ? this.env()?.editionConnections?.filter(id => !this.databaseForConnection(id)) ?? [] : []);
  protected readonly managing = signal(false);
  protected readonly managementError = signal('');
  protected readonly manageIcon = ellipsisVertical;
  protected readonly addIcon = addOutline;
  protected readonly addingConnection = signal(false);
  protected readonly supportsAddConnection = computed(() => {
    const ref = this.project()?.ref;
    return !!ref && (['github', 'github.com'].includes(ref.storeId) || isLocalProjectRef(ref));
  });
  readonly presentation = computed(() => environmentPresentation(this.env() ?? {id: this.envId()}));
  readonly connections = computed(() =>
    Object.entries(this.env()?.connections || {}).filter(([, connection]) => !connection.archived),
  );
  private generation = 0;
  protected readonly canManage = computed(() => !!this.env() && this.env()?.id === this.envId() && this.loadedIdentity() === this.readIdentity());

  get defaultBackUrl(): string {
    return projectPageHref(this.project()?.ref, 'environments');
  }

  private readonly loadState = effect((onCleanup) => {
    this.refreshToken();
    const id = this.envId(), identity = this.readIdentity(), generation = ++this.generation;
    const project = untracked(() => this.project());
    this.env.set(undefined); this.loadedIdentity.set(undefined); this.databases.set([]); this.databaseScope.set(undefined);
    this.databaseLinksLoading.set(false); this.databaseLinksError.set(false);
    this.error.set(false); this.managementError.set('');
    this.unavailableMessage.set('');
    if (!project || !id) { this.error.set(true); return; }
    const current = () => !this.destroyRef.destroyed && generation === this.generation && identity === this.readIdentity();
    const subscription = new Subscription();
    subscription.add(this.envService.getEnvSummary(project.ref, id, true).subscribe({
      next: summary => {
        if (!current()) return;
        if (!summary || summary.id !== id) { this.error.set(true); return; }
        this.env.set(summary); this.loadedIdentity.set(identity);
      },
      error: err => {
        if (!current()) return;
        if (err instanceof Error && err.message === ENVIRONMENT_DETAILS_UNAVAILABLE) this.unavailableMessage.set(err.message);
        this.error.set(true); this.errorLogger.logError(err, 'Failed to load environment summary');
      },
    }));
    this.databaseLinksLoading.set(true);
    subscription.add(this.projects.getSummary(project.ref, true).subscribe({
      next: summary => {
        if (!current()) return;
        this.databaseLinksLoading.set(false);
        if (!summary) { this.databaseLinksError.set(true); return; }
        this.databases.set(summary.databases ?? []); this.databaseScope.set(identity);
      },
      error: () => { if (current()) { this.databaseLinksLoading.set(false); this.databaseLinksError.set(true); } },
    }));
    onCleanup(() => subscription.unsubscribe());
  });

  protected retry(): void {
    this.loadedIdentity.set(undefined);
    this.refreshToken.update(value => value + 1);
  }

  protected databaseForConnection(id: string): ProjectDatabase | undefined {
    if (!this.canManage() || this.databaseScope() !== this.readIdentity() || !this.env()?.editionConnections?.includes(id)) return undefined;
    const matches = this.databases().filter(database => database.connectionId === id);
    return matches.length === 1 ? matches[0] : undefined;
  }

  protected databaseHref(database: ProjectDatabase): string | undefined {
    const project = this.project();
    return project && this.databaseForConnection(database.connectionId) === database ? projectPageHref(project.ref, ['database', database.id]) : undefined;
  }

  protected openDatabase(event: Event, database: ProjectDatabase): void {
    const project = this.project();
    if (!project || this.databaseForConnection(database.connectionId) !== database) { event.preventDefault(); return; }
    if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)) return;
    event.preventDefault();
    this.nav.goDatabase(project, database.id);
  }

  protected async manageEnvironment(): Promise<void> {
    const project = this.project(), env = this.env(), generation = this.generation, identity = this.loadedIdentity();
    if (!project || !env || !identity || !this.canManage() || this.managing() || this.addingConnection() || this.error()) return;
    const current = () => !this.destroyRef.destroyed && generation === this.generation &&
      identity === this.readIdentity() && env === this.env() && env.id === this.envId();
    this.managing.set(true);
    this.managementError.set('');
    try {
      const result = await this.injector.get(ProjectLifecycleService).manage(project.ref, {kind: 'environment', id: env.id}, this.presentation().label, {environment: env.id, scopeCurrent: current});
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete') this.nav.goProject(project, 'environments', {replaceUrl: true});
      else this.retry();
    } catch {
      if (current()) this.managementError.set('Project usage could not be opened. Try again.');
    } finally { this.managing.set(false); }
  }

  protected async addConnection(): Promise<void> {
    const project = this.project(), env = this.env(), identity = this.loadedIdentity();
    if (!project || !env || !identity || !this.canManage() || !this.supportsAddConnection() || this.managing() || this.addingConnection()) return;
    const current = () => !this.destroyRef.destroyed && identity === this.readIdentity() && env === this.env();
    this.addingConnection.set(true); this.managementError.set('');
    try {
      const github = ['github', 'github.com'].includes(project.ref.storeId);
      if (!github && (!(await this.injector.get(ProjectMutationService).allow(project.ref, 'Add connection')) || !current())) return;
      if (!github && !isLocalProjectRef(project.ref)) return;
      const modal = github
        ? await this.injector.get(ModalController).create({id: 'project-fork-dialog', component: ProjectForkDialogComponent,
          componentProps: {projectRef: project.ref, action: 'Add connection', scopeCurrent: current}})
        : await this.injector.get(ModalController).create({component: PublicOvdbConnectionDialogComponent, cssClass: 'public-ovdb-connection-dialog', backdropDismiss: false,
          componentProps: {projectRef: project.ref, environmentId: env.id, scopeCurrent: current}});
      if (!current()) { modal.remove(); return; }
      const guard = effect(() => { if (!current()) untracked(() => void modal.dismiss(undefined, 'scope-changed')); }, {injector: this.injector});
      const unregisterDestroy = this.destroyRef.onDestroy(() => void modal.dismiss(undefined, 'scope-changed'));
      try {
        const dismissed = modal.onDidDismiss<{refresh?: boolean}>();
        await modal.present();
        if (!current()) await modal.dismiss(undefined, 'scope-changed');
        const result = await dismissed;
        if (!github && current() && result.data?.refresh) this.retry();
      } finally { unregisterDestroy(); guard.destroy(); }
    } catch { if (current()) this.managementError.set('Add connection could not be opened. Try again.'); }
    finally { this.addingConnection.set(false); }
  }

  goDb(catalogId: string): void {
    const project = this.project(), id = this.envId();
    if (project && this.canManage() && id)
      this.nav.goCatalog(project, id, catalogId);
  }
}
