import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButtons,
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { projectPageHref } from '../nav/project-page-href';
import {
  DetectiveClientService,
  detectiveErrorMessage,
} from './detective-client.service';
import { useDetectivePageContext } from './detective-page-context';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { DetectiveState } from './models';
import { ellipsisVertical } from 'ionicons/icons';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';

@Component({
  selector: 'sneat-datatug-scenario-detail-page',
  templateUrl: './scenario-detail-page.component.html',
  styleUrl: './detective-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageContentComponent,
    CommonModule,
    RouterLink,
    IonBackButton,
    IonBadge,
    IonButtons,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
})
export class ScenarioDetailPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly client = inject(DetectiveClientService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly scope = useDetectivePageContext();
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly scenarioId = computed(() =>
    this.params().get('scenarioId'),
  );
  private readonly pageIdentity = computed(() => {
    const scope = this.scope.identity();
    return scope ? JSON.stringify([scope, this.scenarioId()]) : undefined;
  });
  protected readonly casesHref = computed(() =>
    projectPageHref(this.scope.ref(), 'detective'),
  );
  protected readonly casesUrl = computed(() =>
    this.router.parseUrl(this.casesHref()),
  );
  protected readonly editUrl = computed(() => {
    const url = this.casesHref();
    return this.router.parseUrl(
      `${url}${url.includes('?') ? '&' : '?'}editScenario=${encodeURIComponent(this.scenarioId() || '')}`,
    );
  });
  protected readonly canEdit = computed(
    () => this.canManage() && !!this.state()?.capabilities?.canWrite,
  );
  protected readonly state = signal<DetectiveState | undefined>(undefined);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly managing = signal(false);
  protected readonly manageIcon = ellipsisVertical;
  private readonly loadedIdentity = signal<string | undefined>(undefined);
  private readonly refreshToken = signal(0);
  protected readonly scenario = computed(() =>
    this.state()?.scenarios.find((item) => item.id === this.scenarioId()),
  );
  protected readonly canManage = computed(
    () =>
      !!this.scenario() &&
      !this.loading() &&
      !!this.loadedIdentity() &&
      this.loadedIdentity() === this.pageIdentity(),
  );

  protected async manageScenario(): Promise<void> {
    const item = this.scenario(),
      ref = this.scope.ref(),
      identity = this.loadedIdentity();
    if (!item || !ref || !identity || !this.canManage() || this.managing())
      return;
    const current = () =>
      !this.destroyRef.destroyed &&
      identity === this.pageIdentity() &&
      this.scenario() === item &&
      this.scenarioId() === item.id;
    this.managing.set(true);
    try {
      const result = await this.injector
        .get(ProjectLifecycleService)
        .manage(ref, { kind: 'scenario', id: item.id }, item.title, {
          scopeCurrent: current,
        });
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete')
        await this.router.navigateByUrl(this.casesHref(), { replaceUrl: true });
      else this.retry();
    } catch {
      if (current())
        this.error.set('Project usage could not be opened. Try again.');
    } finally {
      this.managing.set(false);
    }
  }
  private enteredOnce = false;
  ionViewWillEnter(): void {
    if (this.enteredOnce) this.retry();
    this.enteredOnce = true;
  }

  protected retry(): void {
    this.loadedIdentity.set(undefined);
    this.refreshToken.update((value) => value + 1);
  }

  private readonly loadState = effect((onCleanup) => {
    this.refreshToken();
    const context = this.scope.context();
    const scopeIdentity = this.pageIdentity();
    const scenarioId = this.scenarioId();
    this.state.set(undefined);
    this.loadedIdentity.set(undefined);
    this.error.set('');
    if (!context || !scopeIdentity || !scenarioId) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    const subscription = this.client.state(context).subscribe({
      next: (state) => {
        if (
          this.pageIdentity() !== scopeIdentity ||
          this.scenarioId() !== scenarioId
        )
          return;
        this.state.set(state);
        this.loadedIdentity.set(scopeIdentity);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        if (
          this.pageIdentity() !== scopeIdentity ||
          this.scenarioId() !== scenarioId
        )
          return;
        this.error.set(detectiveErrorMessage(error, context.kind === 'cloud'));
        this.loading.set(false);
      },
    });
    onCleanup(() => subscription.unsubscribe());
  });
}
