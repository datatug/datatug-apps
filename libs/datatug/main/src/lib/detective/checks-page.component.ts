import { ProjectItemVisibilityService } from '../project/lifecycle/project-item-visibility.service';
import { DemoMutationActionsComponent } from '../project/new-project/demo-mutation-actions.component';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import { WorkArtifactLinksComponent } from '../work/work-artifact-links.component';
import { EvidenceCopyLinkComponent } from '../evidence/evidence-copy-link.component';
import type { EvidenceLink } from '../evidence/evidence-link';
import { BusinessClockChipComponent } from '../source-workspace/business-clock-chip.component';
import { HttpErrorResponse } from '@angular/common/http';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import { WatchClientService } from '../watch/watch-client.service';
import {
  isSharedProjectRef,
  projectRefToString,
} from '../core/project-context';
import { useNativeRunLifetime } from '../evidence/native-run-lifetime';
import {
  EvidenceSharePanelComponent,
  EvidenceShareSelection,
} from '../evidence/evidence-share-panel.component';
import { requireAppliedInputMatch } from '../evidence/applied-evidence';
import { RetainedRunIntent } from '../evidence/run-intent';
import { SessionDetectiveRunComponent } from '../session-context/session-detective-run.component';
import { SessionWorkspaceService } from '../session-context/session-workspace.service';
import { CommonModule, DOCUMENT } from '@angular/common';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonCheckbox,
  IonMenuButton,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { catchError, firstValueFrom, forkJoin, map, of } from 'rxjs';
import { projectPageHref } from '../nav/project-page-href';
import { IEnvironmentFull } from '../models/definition/environments';
import { IQueryDef } from '../models/definition/query-def';
import { QueriesService } from '../queries/queries.service';
import { ProjectService } from '../services/project/project.service';
import {
  DetectiveClientService,
  detectiveErrorMessage,
} from './detective-client.service';
import {
  caseRunLinkMessage,
  detectiveParameterName,
  detectiveSlug,
  compatibleCaseInput,
  compatibleCaseInputs,
  displayInputValue,
  expectedOnKindChange,
  parseExpectedValue,
  parseInputValue,
  rowCountProblem,
  validParameterBindings,
  validValidatorBindings,
} from './detective-forms';
import { useDetectivePageContext } from './detective-page-context';
import {
  CheckBinding,
  CheckDefinition,
  CheckInput,
  CheckRun,
  CheckStep,
  CheckStepResult,
  DetectiveInputValue,
  DetectiveState,
  PublishedValidator,
  QueryValidators,
  ValidatorDefinition,
} from './models';
import { ValidationRunResultsComponent } from './validation-run-results.component';
import { DetectiveDemoStarterComponent } from './detective-demo-starter.component';
import { DetectiveAiPanelComponent } from './detective-ai-panel.component';
import { checkConsumers, inspectCheck } from './check-inspection';
import { ListCardComponent } from '../components/list-card/list-card.component';
import { matchesListFilter } from '../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
} from '../components/list-card/list-sort';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { sortByNameOrCreatedAt } from '../lists/created-at-sort';
import { ellipsisVertical, shieldCheckmarkOutline } from 'ionicons/icons';
import { summarizeCheck } from './check-summary';
import { ProductActivityService } from '../services/product-activity.service';
import { activityProjectFromRef } from '../services/product-activity-projection';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../services/repo/github/github-user-token';
import { PublicDemoChecksComponent } from './public-demo-checks.component';
import { isPublicChecksProject } from './public-demo-checks.service';

const NEW_CHECK = (): CheckDefinition => ({
  id: '',
  title: '',
  description: '',
  version: 0,
  inputs: [],
  steps: [],
});
const NEW_VALIDATOR = (): ValidatorDefinition => ({
  id: '',
  scope: 'row',
  kind: 'non-null',
  severity: 'error',
});
interface QueryInputRow extends CheckInput {
  value: string;
  end: string;
}

type RetainedRunLink = EvidenceLink;

@Component({
  selector: 'sneat-datatug-checks-page',
  templateUrl: './checks-page.component.html',
  styleUrl: './detective-pages.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DemoMutationActionsComponent,
    WorkArtifactLinksComponent,
    EvidenceCopyLinkComponent,
    BusinessClockChipComponent,
    SessionDetectiveRunComponent,
    EvidenceSharePanelComponent,
    CommonModule,
    FormsModule,
    RouterLink,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonCheckbox,
    IonMenuButton,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTextarea,
    IonTitle,
    IonToolbar,
    ValidationRunResultsComponent,
    DetectiveDemoStarterComponent,
    DetectiveAiPanelComponent,
    PublicDemoChecksComponent,
    ListCardComponent,
    NoticeCardComponent,
    PageContentComponent,
  ],
})
export class ChecksPageComponent {
  private readonly sessionWorkspace = inject(SessionWorkspaceService, {
    optional: true,
  });
  protected readonly nativeSessionId = computed(() =>
    this.sessionWorkspace ? this.params()?.get('sessionId') || '' : '',
  );
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly client = inject(DetectiveClientService);
  private readonly visibility = inject(ProjectItemVisibilityService);
  private readonly projectService = inject(ProjectService);
  private readonly queriesService = inject(QueriesService);
  private readonly document = inject(DOCUMENT);
  protected readonly scope = useDetectivePageContext();
  private readonly destroyRef = inject(DestroyRef);
  private readonly productActivity = inject(ProductActivityService);
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  /**
   * A publication-only fence, not an auth owner: a same-UID credential
   * replacement invalidates work started before it.
   */
  private readonly credentialGeneration = signal(0);
  /** The exact pageIdentity whose load settled the data now shown. */
  private readonly admittedStateIdentity = signal<string | undefined>(
    undefined,
  );
  private readonly publicationVisit = signal(0);
  private readonly publicationVisible = signal(true);
  private enteredOnce = false;
  private readonly definitionSaveToken = signal<symbol | undefined>(undefined);
  private readonly resumeDefinitionSave = signal<(() => void) | undefined>(
    undefined,
  );
  private runLifetime = new AbortController();
  private readonly nativeRunLifetime = useNativeRunLifetime();
  private readonly evidenceInjector = inject(Injector);
  private readonly retainedIntent = new RetainedRunIntent();
  protected readonly evidenceSelection = signal<
    EvidenceShareSelection | undefined
  >(undefined);
  protected readonly retainedPending = signal(false);
  protected readonly retainedReviewed = signal(false);
  constructor() {
    const invalidateCredential = (): void => {
      // The actual no-detail GitHub authority event: a replaced/forgotten/
      // refused credential invalidates pending and admitted publications even
      // while the Firebase uid stays the same.
      this.credentialGeneration.update((n) => n + 1);
    };
    globalThis.addEventListener?.(
      GITHUB_SIGNED_OUT_EVENT,
      invalidateCredential,
    );
    globalThis.addEventListener?.(
      GITHUB_AUTHORITY_CHANGED_EVENT,
      invalidateCredential,
    );
    this.destroyRef.onDestroy(() => {
      globalThis.removeEventListener?.(
        GITHUB_SIGNED_OUT_EVENT,
        invalidateCredential,
      );
      globalThis.removeEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        invalidateCredential,
      );
    });
    if (this.auth)
      this.auth.authState.pipe(takeUntilDestroyed()).subscribe(() => {
        // A same-UID token replacement must also invalidate pending work.
        this.credentialGeneration.update((n) => n + 1);
      });
    this.nativeRunLifetime.changes$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalidateHeldRun());
    this.scope.scopeChanges$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalidateHeldRun());
    this.route.paramMap
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalidateHeldRun());
    this.route.queryParamMap
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.invalidateHeldRun());
    this.destroyRef.onDestroy(() => this.invalidateHeldRun());
  }
  private invalidateHeldRun(): void {
    this.runLifetime.abort();
    this.runLifetime = new AbortController();
    this.selectedRun.set(undefined);
    this.retainedRunLink.set(undefined);
    this.evidenceSelection.set(undefined);
    this.retainedIntent.clearHeld();
    this.retainedPending.set(false);
    this.retainedReviewed.set(false);
  }
  protected changeRunEnvironment(value: string): void {
    if (this.retainedPending()) return;
    this.invalidateHeldRun();
    this.environment.set(value);
  }
  protected chooseEvidence(
    selection: EvidenceShareSelection | undefined,
  ): void {
    if (!this.retainedPending()) this.evidenceSelection.set(selection);
  }
  protected async reviewRetainedRun(): Promise<void> {
    this.retainedReviewed.set(false);
    const identity = this.pageIdentity();
    try {
      await this.refresh();
      if (
        !this.destroyRef.destroyed &&
        this.isCurrentScope(identity) &&
        this.retainedPending()
      )
        this.retainedReviewed.set(true);
    } catch (error) {
      if (this.isCurrentScope(identity))
        this.error.set(detectiveErrorMessage(error, true));
    }
  }
  protected abandonRetainedRun(): void {
    if (!this.retainedReviewed() || this.busy()) return;
    this.retainedIntent.abandonReviewed();
    this.retainedPending.set(false);
    this.retainedReviewed.set(false);
    this.evidenceSelection.set(undefined);
  }

  protected readonly publicDemo = computed(
    () =>
      this.scope.ref()?.storeId === 'github.com' &&
      this.scope.ref()?.projectId === DEMO_PROJECT_REF.projectId,
  );
  protected readonly publicChecks = computed(() =>
    isPublicChecksProject(this.scope.ref()),
  );
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  protected readonly state = signal<DetectiveState | undefined>(undefined);
  protected readonly loading = signal(false);
  protected readonly runCapabilityHint = computed(() => {
    const capabilities = this.state()?.capabilities;
    if (this.loading() || !capabilities || capabilities.canRun) return '';
    return capabilities.localOnly
      ? 'Check execution is disabled on the connected local agent.'
      : 'Check execution is unavailable for this project on the connected service.';
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly messageOutcome = signal<'pass' | 'fail' | 'unknown'>(
    'pass',
  );
  protected readonly search = signal('');
  protected readonly draft = signal<CheckDefinition | undefined>(undefined);
  /** What still blocks Save Check (shown beside it); '' once the required fields are valid. */
  protected readonly draftRequiredProblem = computed(() => {
    const draft = this.draft();
    if (!draft) return '';
    if (!detectiveSlug.test(draft.id))
      return 'Give the Check a slug ID: lowercase letters, digits and hyphens, starting with a letter.';
    if (!draft.title.trim()) return 'Give the Check a title.';
    if (!draft.steps.length) return 'Add at least one step.';
    return '';
  });
  private readonly saveErrorRef =
    viewChild<ElementRef<HTMLElement>>('saveError');
  protected readonly validatorDraft = signal<PublishedValidator | undefined>(
    undefined,
  );
  protected readonly queryValidatorDraft = signal<QueryValidators | undefined>(
    undefined,
  );
  protected readonly queryInputRows = signal<QueryInputRow[]>([]);
  protected readonly olderRunsBusy = signal(false);
  protected readonly environment = signal('');
  protected readonly availableEnvironments = signal<IEnvironmentFull[]>([]);
  protected readonly environmentsLoading = signal(false);
  protected readonly environmentsError = signal('');
  protected readonly runInputText = signal<
    Record<string, { value: string; end: string }>
  >({});
  protected readonly selectedRun = signal<CheckRun | undefined>(undefined);
  /** The retained (shared) run this page just admitted, for its Copy link. */
  protected readonly retainedRunLink = signal<
    (RetainedRunLink & { readonly runId: string }) | undefined
  >(undefined);
  protected readonly runLinkNotice = signal<
    { runId: string; text: string } | undefined
  >(undefined);
  protected readonly queryDetails = signal<Record<string, IQueryDef | null>>(
    {},
  );
  protected readonly queryDetailsLoading = signal(false);
  protected readonly checkId = computed(
    () => this.params().get('checkId') || undefined,
  );
  protected readonly caseId = computed(
    () => this.queryParams().get('caseId') || undefined,
  );
  protected readonly validatorId = computed(
    () => this.queryParams().get('validator') || undefined,
  );
  protected readonly currentPublished = computed(() =>
    this.state()?.validators.find((item) => item.id === this.validatorId()),
  );
  protected readonly displayedPublishedValidators = computed(() => {
    const selected = this.currentPublished();
    return this.validatorId()
      ? selected
        ? [selected]
        : []
      : this.activePublishedValidators();
  });
  protected readonly queryId = computed(
    () => this.queryParams().get('query') || undefined,
  );

  protected readonly pageIdentity = computed(() => {
    const scope = this.scope.identity();
    return scope
      ? JSON.stringify([
          scope,
          this.checkId(),
          this.queryId(),
          this.caseId(),
          this.validatorId(),
        ])
      : undefined;
  });
  /** The exact page identity plus the credential generation that admitted it. */
  private admittedPageKey(identity: string | undefined): string | undefined {
    return identity === undefined
      ? undefined
      : JSON.stringify([
          identity,
          untracked(() => this.credentialGeneration()),
        ]);
  }
  private activeScopeIdentity = '';
  private draftScopeIdentity = '';
  private validatorDraftScopeIdentity = '';
  private queryValidatorDraftScopeIdentity = '';
  private prefilledCaseCheck = '';
  private readonly resetScope = effect(() => {
    const identity = this.pageIdentity() || '';
    if (identity === this.activeScopeIdentity) return;
    this.activeScopeIdentity = identity;
    this.admittedStateIdentity.set(undefined);
    this.definitionSaveToken.set(undefined);
    this.resumeDefinitionSave.set(undefined);
    this.draftScopeIdentity = '';
    this.validatorDraftScopeIdentity = '';
    this.queryValidatorDraftScopeIdentity = '';
    this.state.set(undefined);
    this.draft.set(undefined);
    this.validatorDraft.set(undefined);
    this.queryValidatorDraft.set(undefined);
    this.queryInputRows.set([]);
    this.runInputText.set({});
    this.selectedRun.set(undefined);
    this.retainedRunLink.set(undefined);
    this.runLinkNotice.set(undefined);
    this.queryDetails.set({});
    this.environment.set('');
    this.availableEnvironments.set([]);
    this.prefilledCaseCheck = '';
    this.olderRunsBusy.set(false);
    this.environmentsLoading.set(false);
    this.environmentsError.set('');
    this.loading.set(false);
    this.busy.set(false);
    this.error.set('');
    this.message.set('');
  });
  private lastRouteLoadedKey: string | undefined;
  /** A matching Check route has settled for the current project scope and visible visit. */
  private readonly publishRouteLoaded = effect(() => {
    const check = this.current();
    const identity = this.pageIdentity();
    const visible = this.publicationVisible();
    const visit = this.publicationVisit();
    if (!check || !identity || !visible) return;
    // The data shown must be the data this exact identity and credential admitted.
    if (this.admittedPageKey(identity) !== this.admittedStateIdentity()) return;
    const project = activityProjectFromRef(this.scope.ref());
    if (!project) return;
    const key = JSON.stringify([identity, check.id, visit]);
    if (this.lastRouteLoadedKey === key) return;
    this.lastRouteLoadedKey = key;
    this.productActivity.publish({
      signal: 'route.loaded',
      project,
      routeKind: 'check',
      assetIds: [check.id],
    });
  });

  ionViewWillEnter(): void {
    if (this.enteredOnce) this.publicationVisit.update((n) => n + 1);
    this.enteredOnce = true;
    this.publicationVisible.set(true);
    this.resumeDefinitionSave()?.();
  }

  ionViewWillLeave(): void {
    // A cached page can be hidden without being destroyed: no pending read or
    // run may publish into that hidden visit.
    this.publicationVisible.set(false);
    this.publicationVisit.update((n) => n + 1);
  }
  private beginDefinitionSave(identity: string | undefined) {
    const token = Symbol('definition-save');
    const visit = this.publicationVisit();
    const admission = this.admittedPageKey(identity);
    this.resumeDefinitionSave.set(undefined);
    this.definitionSaveToken.set(token);
    const sameAdmission = () =>
      !this.destroyRef.destroyed &&
      this.isCurrentScope(identity) &&
      this.admittedPageKey(identity) === admission;
    const current = () =>
      sameAdmission() &&
      this.publicationVisible() &&
      this.publicationVisit() === visit &&
      this.definitionSaveToken() === token;
    return {
      current,
      accepted: (settleBaseline: () => void) => {
        if (!sameAdmission() || this.definitionSaveToken() !== token)
          return false;
        // An acknowledged write still owns its submitted baseline after the
        // cached page leaves. Settle only that baseline on explicit re-entry;
        // never refresh, close the editor, or navigate from the old visit.
        const resume = () => {
          if (this.resumeDefinitionSave() !== resume) return;
          this.resumeDefinitionSave.set(undefined);
          if (sameAdmission()) settleBaseline();
        };
        this.resumeDefinitionSave.set(resume);
        if (current()) return true;
        if (this.publicationVisible()) resume();
        return false;
      },
      finish: () => {
        if (this.destroyRef.destroyed || this.definitionSaveToken() !== token)
          return;
        if (current()) this.resumeDefinitionSave()?.();
        this.definitionSaveToken.set(undefined);
        if (this.isCurrentScope(identity)) this.busy.set(false);
      },
    };
  }
  private isCurrentScope(identity: string | undefined): boolean {
    return !!identity && identity === this.pageIdentity();
  }
  protected readonly currentQueryValidators = computed(() =>
    this.state()?.queryValidators?.find(
      (item) => item.queryId === this.queryId(),
    ),
  );
  protected readonly sortOptions = [SORT_BY_NAME, SORT_BY_NEWEST] as const;
  protected readonly sort = signal<string>(SORT_BY_NAME.id);
  protected readonly direction = signal<ListSortDirection>('asc');
  protected readonly checkIcon = shieldCheckmarkOutline;
  protected readonly manageIcon = ellipsisVertical;
  protected readonly managing = signal(false);
  protected startNewPublished(): void {
    const identity = this.pageIdentity();
    if (
      !identity ||
      identity !== this.activeScopeIdentity ||
      !this.state()?.capabilities?.canWrite ||
      this.busy() ||
      this.managing() ||
      this.retainedPending() ||
      this.validatorDraft()
    )
      return;
    this.beginPromote({ ...NEW_VALIDATOR(), id: 'rule' });
  }
  protected async managePublished(
    validator: PublishedValidator,
  ): Promise<void> {
    const ref = this.scope.ref(),
      identity = this.pageIdentity();
    const current = () =>
      !this.destroyRef.destroyed &&
      this.isCurrentScope(identity) &&
      identity === this.activeScopeIdentity &&
      !!this.state()?.validators.includes(validator) &&
      !this.busy() &&
      !this.retainedPending() &&
      !this.validatorDraft() &&
      !this.draft();
    if (!ref || !current() || this.managing()) return;
    this.managing.set(true);
    try {
      const result = await this.evidenceInjector
        .get(ProjectLifecycleService)
        .manage(ref, { kind: 'validator', id: validator.id }, validator.title, {
          scopeCurrent: current,
        });
      if (current() && result?.refresh) await this.refresh();
    } catch {
      if (current())
        this.error.set('Validator usage could not be opened. Try again.');
    } finally {
      this.managing.set(false);
    }
  }
  protected async manageCheck(): Promise<void> {
    const check = this.current(),
      ref = this.scope.ref(),
      identity = this.pageIdentity();
    if (
      !check ||
      !ref ||
      !identity ||
      identity !== this.activeScopeIdentity ||
      this.busy() ||
      this.managing() ||
      this.draft() ||
      this.retainedPending()
    )
      return;
    const current = () =>
      !this.destroyRef.destroyed &&
      this.isCurrentScope(identity) &&
      this.current()?.id === check.id &&
      !this.draft() &&
      !this.busy() &&
      !this.retainedPending();
    this.managing.set(true);
    try {
      const result = await this.evidenceInjector
        .get(ProjectLifecycleService)
        .manage(ref, { kind: 'check', id: check.id }, check.title, {
          scopeCurrent: current,
        });
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete')
        await this.router.navigateByUrl(this.checksUrl(), { replaceUrl: true });
      else await this.refresh();
    } catch {
      if (current())
        this.error.set('Project usage could not be opened. Try again.');
    } finally {
      this.managing.set(false);
    }
  }
  /** The catalog rows: filtered by title, id, description and what each check looks at, then sorted. */
  protected readonly activeChecks = computed(() =>
    this.visibility.activeItems(this.state()?.checks),
  );
  protected readonly activePublishedValidators = computed(() =>
    this.visibility.activeItems(this.state()?.validators),
  );
  protected readonly checks = computed(() => {
    const search = this.search();
    const rows = this.activeChecks()
      .map((check) => ({
        check,
        summary: summarizeCheck(check),
        name: check.title || check.id,
        createdAt: check.createdAt,
      }))
      .filter((row) =>
        matchesListFilter(
          search,
          row.check.id,
          row.check.title,
          row.check.description,
          row.summary.targets,
          row.summary.expectations,
        ),
      );
    return sortByNameOrCreatedAt(rows, this.sort(), this.direction());
  });
  protected readonly current = computed(() =>
    this.state()?.checks.find((check) => check.id === this.checkId()),
  );
  protected readonly caseContext = computed(() =>
    this.state()?.cases.find((item) => item.id === this.caseId()),
  );
  protected readonly caseCheckCompatible = computed(() => {
    const check = this.current();
    const investigation = this.caseContext();
    if (!this.caseId()) return true;
    return (
      !!check &&
      !!investigation &&
      compatibleCaseInputs(check.inputs, investigation.context)
    );
  });
  private readonly prefillCaseInputs = effect(() => {
    const check = this.current();
    const investigation = this.caseContext();
    if (!check || !investigation || !this.caseId()) return;
    const key = `${investigation.id}/${check.id}`;
    if (this.prefilledCaseCheck === key) return;
    this.prefilledCaseCheck = key;
    this.useCaseContext(true);
  });
  protected readonly history = computed(() =>
    (this.state()?.runs || []).filter((run) => run.checkId === this.checkId()),
  );
  protected readonly queryHistory = computed(() =>
    (this.state()?.runs || []).filter(
      (run) =>
        run.kind === 'query-validators' && run.queryId === this.queryId(),
    ),
  );
  protected readonly displayedRun = computed(
    () => this.selectedRun() || this.history()[0],
  );
  protected readonly observedSources = computed(() => {
    const sources = new Set<string>();
    const visit = (steps: CheckStepResult[]) => {
      for (const step of steps) {
        if (step.source) sources.add(step.source);
        if (step.children) visit(step.children);
      }
    };
    visit(this.displayedRun()?.steps || []);
    return [...sources];
  });
  protected readonly displayedQueryRun = computed(
    () => this.selectedRun() || this.queryHistory()[0],
  );
  protected readonly inspection = computed(() => {
    const check = this.current();
    const state = this.state();
    return check && state ? inspectCheck(check, state) : undefined;
  });
  protected readonly usedBy = computed(() => {
    const id = this.checkId();
    const state = this.state();
    return id && state ? checkConsumers(id, state) : undefined;
  });
  private readonly loadQueryDetails = effect((onCleanup) => {
    const ref = this.scope.ref();
    const identity = this.pageIdentity();
    const ids = this.inspection()?.queryIds || [];
    this.queryDetails.set({});
    this.queryDetailsLoading.set(false);
    if (!ref || !ids.length) return;
    this.queryDetailsLoading.set(true);
    const subscription = forkJoin(
      ids.map((id) =>
        this.queriesService.getQuery(ref, id).pipe(
          map((query) => [id, query] as const),
          catchError(() => of([id, null] as const)),
        ),
      ),
    ).subscribe((queries) => {
      if (!this.isCurrentScope(identity)) return;
      this.queryDetails.set(Object.fromEntries(queries));
      this.queryDetailsLoading.set(false);
    });
    onCleanup(() => subscription.unsubscribe());
  });
  // Hosted environments are admitted by the server; local agents retain their
  // project_full source until both transports expose the same state field.
  private readonly loadEnvironments = effect((onCleanup) => {
    const ref = this.scope.ref();
    const identity = this.pageIdentity();
    this.availableEnvironments.set([]);
    this.environment.set('');
    this.environmentsError.set('');
    this.environmentsLoading.set(false);
    if (
      !ref ||
      this.scope.unsupported() ||
      this.scope.context()?.kind === 'cloud'
    )
      return;
    this.environmentsLoading.set(true);
    const subscription = this.projectService.getFull(ref).subscribe({
      next: (project) => {
        if (!this.isCurrentScope(identity)) return;
        this.availableEnvironments.set(project.environments || []);
        this.environmentsLoading.set(false);
      },
      error: () => {
        if (!this.isCurrentScope(identity)) return;
        this.environmentsError.set(
          'Could not load project environments from the agent.',
        );
        this.environmentsLoading.set(false);
      },
    });
    onCleanup(() => subscription.unsubscribe());
  });

  private readonly loadState = effect((onCleanup) => {
    const context = this.scope.context();
    const identity = this.pageIdentity();
    this.state.set(undefined);
    this.error.set('');
    if (!context) return;
    this.loading.set(true);
    // Capture the full admission before the native read is dispatched. The
    // response may only be admitted under this exact identity and credential;
    // a later credential change must never restamp the old response.
    const admittedKey = this.admittedPageKey(identity);
    const subscription = this.client.state(context).subscribe({
      next: (state) => {
        if (!this.isCurrentScope(identity)) return;
        this.state.set(state);
        this.admittedStateIdentity.set(admittedKey);
        if (context.kind === 'cloud') {
          this.availableEnvironments.set(
            (state.environments || []).map((id) => ({ id, title: id })),
          );
          this.environmentsLoading.set(false);
        }
        this.loading.set(false);
      },
      error: (error: unknown) => {
        if (!this.isCurrentScope(identity)) return;
        this.error.set(
          detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
        );
        this.loading.set(false);
      },
    });
    onCleanup(() => subscription.unsubscribe());
  });

  private readonly selectEnvironment = effect(() => {
    const active = this.scope.currentEnvironment()?.id;
    if (
      active &&
      this.availableEnvironments().some(
        (environment) => environment.id === active,
      ) &&
      !this.environment()
    )
      this.environment.set(active);
  });

  protected pageRoute(href: string): UrlTree {
    return this.router.parseUrl(href);
  }
  private sessionPageHref(page: string | string[]): string {
    const id = this.nativeSessionId();
    return projectPageHref(
      this.scope.ref(),
      id
        ? ['sessions', id, ...(typeof page === 'string' ? [page] : page)]
        : page,
    );
  }
  protected checksUrl(): string {
    return this.sessionPageHref('checks');
  }
  protected validatorUrl(id: string): UrlTree {
    const url = this.router.parseUrl(this.checksUrl());
    url.queryParams = { ...url.queryParams, validator: id };
    return url;
  }
  protected checkUrl(id: string): string {
    return this.sessionPageHref(['checks', id]);
  }
  protected caseUrl(): string {
    const caseId = this.caseId();
    return this.sessionPageHref(caseId ? ['detective', caseId] : 'detective');
  }
  protected queryUrl(id: string) {
    const url = projectPageHref(this.scope.ref(), ['query', id]);
    return this.router.parseUrl(
      `${url}${url.includes('?') ? '&' : '?'}id=${encodeURIComponent(id)}`,
    );
  }
  protected validatorSummary(validator: ValidatorDefinition): string {
    const target = validator.checkId
      ? ` → Check ${validator.checkId}`
      : validator.field
        ? ` · ${validator.field}${validator.otherField ? ` / ${validator.otherField}` : ''}`
        : '';
    return `${validator.scope} ${validator.kind || 'published'} · configured failure severity: ${validator.severity}${target}`;
  }
  protected recordedUpdateAt(value: string | undefined): string | undefined {
    if (!value) return undefined;
    const parsed = new Date(value);
    return Number.isFinite(parsed.valueOf()) && parsed.getUTCFullYear() > 1
      ? value
      : undefined;
  }
  protected checkInputLabel(name: string): string {
    return name
      .split(/[_\-\s]+/)
      .filter(Boolean)
      .map((part) =>
        part.toLowerCase() === 'id'
          ? 'ID'
          : part.charAt(0).toUpperCase() + part.slice(1),
      )
      .join(' ');
  }
  private focusRunResult(): void {
    // The results card is conditional on the returned run. Let Angular render
    // the signal before moving keyboard focus and scrolling it into view.
    setTimeout(() => {
      const result = this.document.getElementById('detective-check-run-result');
      result?.focus();
      const reducedMotion =
        this.document.defaultView?.matchMedia?.(
          '(prefers-reduced-motion: reduce)',
        ).matches ?? false;
      result?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }
  private notify(
    message: string,
    outcome: 'pass' | 'fail' | 'unknown' = 'pass',
  ): void {
    this.messageOutcome.set(outcome);
    this.message.set(message);
  }
  /**
   * A changed assertion must never carry an expectation into a save that Core's
   * row-count shape rejects: convert a whole number, keep anything else visible
   * and say what still has to change before the user saves.
   */
  private expectedPatch(
    validator: ValidatorDefinition,
    patch: Partial<ValidatorDefinition>,
  ): Partial<ValidatorDefinition> {
    if (!('kind' in patch) || patch.kind === validator.kind) return patch;
    if ('expected' in patch) return patch;
    const converted = expectedOnKindChange(patch.kind, validator.expected);
    if (converted !== validator.expected)
      return { ...patch, expected: converted };
    if (validator.expected) {
      const problem = rowCountProblem(
        patch.kind,
        validator.scope,
        validator.expected,
      );
      if (problem) this.error.set(problem);
    }
    return patch;
  }
  /** The first row-count assertion the project store would reject, if any. */
  private firstRowCountProblem(
    validators: readonly ValidatorDefinition[],
  ): string | undefined {
    for (const validator of validators) {
      const problem = rowCountProblem(
        validator.kind,
        validator.scope,
        validator.expected,
      );
      if (problem) return `Validator ${validator.id}: ${problem}`;
    }
    return undefined;
  }
  protected editQueryValidators(): void {
    const queryId = this.queryId();
    if (!queryId) return;
    this.queryValidatorDraftScopeIdentity = this.pageIdentity() || '';
    this.queryValidatorDraft.set(
      structuredClone(
        this.currentQueryValidators() || {
          queryId,
          version: 0,
          validators: [],
        },
      ),
    );
  }
  protected addQueryValidator(): void {
    this.queryValidatorDraft.update((draft) =>
      draft
        ? {
            ...draft,
            validators: [
              ...draft.validators,
              {
                ...NEW_VALIDATOR(),
                id: `validator-${draft.validators.length + 1}`,
              },
            ],
          }
        : draft,
    );
  }
  protected updateQueryValidator(
    index: number,
    patch: Partial<ValidatorDefinition>,
  ): void {
    const current = this.queryValidatorDraft()?.validators[index];
    const applied = current ? this.expectedPatch(current, patch) : patch;
    this.queryValidatorDraft.update((draft) =>
      draft
        ? {
            ...draft,
            validators: draft.validators.map((validator, i) =>
              i === index ? { ...validator, ...applied } : validator,
            ),
          }
        : draft,
    );
  }
  protected usePublishedQueryValidator(
    index: number,
    validatorId: string,
  ): void {
    this.updateQueryValidator(index, {
      validatorId,
      kind: validatorId ? '' : 'non-null',
    });
  }
  protected removeQueryValidator(index: number): void {
    this.queryValidatorDraft.update((draft) =>
      draft
        ? {
            ...draft,
            validators: draft.validators.filter((_, i) => i !== index),
          }
        : draft,
    );
  }
  protected addQueryValidatorBinding(index: number): void {
    const validator = this.queryValidatorDraft()?.validators[index];
    if (validator)
      this.updateQueryValidator(index, {
        bindings: [...(validator.bindings || []), { input: '' }],
      });
  }
  protected updateQueryValidatorBinding(
    index: number,
    bindingIndex: number,
    patch: Partial<CheckBinding>,
  ): void {
    const validator = this.queryValidatorDraft()?.validators[index];
    if (validator)
      this.updateQueryValidator(index, {
        bindings: (validator.bindings || []).map((binding, i) =>
          i === bindingIndex ? { ...binding, ...patch } : binding,
        ),
      });
  }
  protected removeQueryValidatorBinding(
    index: number,
    bindingIndex: number,
  ): void {
    const validator = this.queryValidatorDraft()?.validators[index];
    if (validator)
      this.updateQueryValidator(index, {
        bindings: (validator.bindings || []).filter(
          (_, i) => i !== bindingIndex,
        ),
      });
  }
  protected setQueryExpected(index: number, raw: string): void {
    const kind = this.queryValidatorDraft()?.validators[index]?.kind;
    try {
      this.updateQueryValidator(index, {
        expected: parseExpectedValue(raw, kind),
      });
      this.error.set('');
    } catch (error) {
      // A rejected row count must not leave the previous count to be saved.
      if (kind === 'row-count')
        this.updateQueryValidator(index, { expected: undefined });
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    }
  }
  protected async saveQueryValidators(): Promise<void> {
    if (!this.state()?.capabilities?.canWrite || this.loading() || this.busy())
      return;
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const draft = this.queryValidatorDraft();
    if (
      !context ||
      !draft ||
      identity !== this.queryValidatorDraftScopeIdentity
    )
      return;
    if (
      !draft.queryId ||
      draft.validators.some((validator) => !detectiveSlug.test(validator.id))
    ) {
      this.error.set('Each Validator needs a slug ID.');
      return;
    }
    if (!validValidatorBindings(draft.validators)) {
      this.error.set(
        'Binding input names must use the Check parameter name format (up to 128 characters).',
      );
      return;
    }
    const expectedProblem = this.firstRowCountProblem(draft.validators);
    if (expectedProblem) {
      this.error.set(expectedProblem);
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const response = await firstValueFrom(
        this.client.action(context, {
          type: 'save-query-validators',
          queryValidators: draft,
        }),
      );
      if (!this.isCurrentScope(identity)) return;
      if (!response.queryValidators)
        throw new Error(
          'The project store did not return the query Validators.',
        );
      await this.refresh();
      if (!this.isCurrentScope(identity)) return;
      if (this.queryValidatorDraft() !== draft) {
        this.notify(
          'The earlier Validators were saved; your newer edits remain open.',
        );
        return;
      }
      this.queryValidatorDraft.set(undefined);
      this.notify(`Saved local Validators for ${draft.queryId}.`);
    } catch (error) {
      if (
        !this.isCurrentScope(identity) ||
        this.queryValidatorDraft() !== draft
      )
        return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      if (this.isCurrentScope(identity)) this.busy.set(false);
    }
  }
  protected addQueryInput(): void {
    this.queryInputRows.update((all) => [
      ...all,
      {
        name: '',
        type: 'string',
        cardinality: 'scalar',
        value: '',
        end: '',
      },
    ]);
  }
  protected updateQueryInput(
    index: number,
    patch: Partial<QueryInputRow>,
  ): void {
    this.queryInputRows.update((all) =>
      all.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }
  protected removeQueryInput(index: number): void {
    this.queryInputRows.update((all) => all.filter((_, i) => i !== index));
  }
  protected async runQueryValidators(): Promise<void> {
    if (!this.state()?.capabilities?.canRun || this.loading() || this.busy())
      return;
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const queryId = this.queryId();
    if (!context || !queryId) return;
    const environment = this.environment().trim();
    if (!environment) {
      this.error.set('Select a logical environment before validating.');
      return;
    }
    const inputs: Record<string, DetectiveInputValue> = {};
    try {
      for (const row of this.queryInputRows()) {
        const name = row.name.trim();
        if (
          !detectiveParameterName.test(name) ||
          !row.value.trim() ||
          inputs[name]
        )
          throw new Error('Each query input needs a unique name and value.');
        inputs[name] = parseInputValue(
          row.value,
          row.type,
          row.cardinality,
          row.end,
        );
      }
    } catch (error) {
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const response = await firstValueFrom(
        this.client.action(context, {
          type: 'run-query-validators',
          queryId,
          environment,
          inputs,
          caseId: this.caseId(),
        }),
      );
      if (!this.isCurrentScope(identity)) return;
      if (!response.run)
        throw new Error('The project store did not return a Validator run.');
      await this.refresh();
      if (!this.isCurrentScope(identity)) return;
      this.selectedRun.set(response.run);
      const linkText = caseRunLinkMessage(
        this.caseId(),
        response.run.id,
        response.caseLinkStatus,
        response.run.executionStatus,
      );
      this.runLinkNotice.set(
        linkText ? { runId: response.run.id, text: linkText } : undefined,
      );
      this.notify(
        `Validator run ${response.run.id}: ${response.run.outcome}.${linkText ? ` ${linkText}` : ''}`,
        response.run.outcome,
      );
      this.focusRunResult();
    } catch (error) {
      if (!this.isCurrentScope(identity)) return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      if (this.isCurrentScope(identity)) this.busy.set(false);
    }
  }
  protected async loadOlderRuns(): Promise<void> {
    if (!this.state()?.capabilities?.canRun) return;
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const state = this.state();
    if (!context || !state?.runsHasMore || !state.runsNextCursor) return;
    this.olderRunsBusy.set(true);
    this.error.set('');
    try {
      const older = await firstValueFrom(
        this.client.state(context, state.runsNextCursor),
      );
      if (!this.isCurrentScope(identity)) return;
      const seen = new Set(state.runs.map((run) => run.id));
      this.state.set({
        ...older,
        runs: [...state.runs, ...older.runs.filter((run) => !seen.has(run.id))],
      });
    } catch (error) {
      if (!this.isCurrentScope(identity)) return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      if (this.isCurrentScope(identity)) this.olderRunsBusy.set(false);
    }
  }

  protected startNew(): void {
    if (
      !this.state()?.capabilities?.canWrite ||
      this.loading() ||
      this.busy() ||
      this.pageIdentity() !== this.activeScopeIdentity
    )
      return;
    this.draftScopeIdentity = this.pageIdentity() || '';
    this.draft.set(NEW_CHECK());
    this.error.set('');
  }
  protected startEdit(): void {
    if (
      !this.state()?.capabilities?.canWrite ||
      this.loading() ||
      this.busy() ||
      this.pageIdentity() !== this.activeScopeIdentity
    )
      return;
    const check = this.current();
    if (check) {
      this.draftScopeIdentity = this.pageIdentity() || '';
      this.draft.set(structuredClone(check));
    }
  }
  protected cancelEdit(): void {
    this.draft.set(undefined);
    this.error.set('');
  }
  protected updateDraft(patch: Partial<CheckDefinition>): void {
    this.draft.update((draft) => (draft ? { ...draft, ...patch } : draft));
  }
  protected addInput(): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({
        inputs: [
          ...draft.inputs,
          { name: '', type: 'string', cardinality: 'scalar' },
        ],
      });
  }
  protected updateInput(index: number, patch: Partial<CheckInput>): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({
        inputs: draft.inputs.map((input, i) =>
          i === index ? { ...input, ...patch } : input,
        ),
      });
  }
  protected removeInput(index: number): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({ inputs: draft.inputs.filter((_, i) => i !== index) });
  }
  protected addStep(kind: CheckStep['kind']): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({
        steps: [
          ...draft.steps,
          {
            id: `step-${draft.steps.length + 1}`,
            kind,
            validators: [],
            bindings: [],
          },
        ],
      });
  }
  protected updateStep(index: number, patch: Partial<CheckStep>): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({
        steps: draft.steps.map((step, i) =>
          i === index ? { ...step, ...patch } : step,
        ),
      });
  }
  protected removeStep(index: number): void {
    const draft = this.draft();
    if (draft)
      this.updateDraft({ steps: draft.steps.filter((_, i) => i !== index) });
  }
  protected addBinding(stepIndex: number): void {
    const step = this.draft()?.steps[stepIndex];
    if (step)
      this.updateStep(stepIndex, {
        bindings: [...(step.bindings || []), { input: '' }],
      });
  }
  protected updateBinding(
    stepIndex: number,
    index: number,
    patch: Partial<CheckBinding>,
  ): void {
    const step = this.draft()?.steps[stepIndex];
    if (step)
      this.updateStep(stepIndex, {
        bindings: (step.bindings || []).map((binding, i) =>
          i === index ? { ...binding, ...patch } : binding,
        ),
      });
  }
  protected removeBinding(stepIndex: number, index: number): void {
    const step = this.draft()?.steps[stepIndex];
    if (step)
      this.updateStep(stepIndex, {
        bindings: (step.bindings || []).filter((_, i) => i !== index),
      });
  }
  protected addValidator(stepIndex: number): void {
    const step = this.draft()?.steps[stepIndex];
    if (step)
      this.updateStep(stepIndex, {
        validators: [
          ...(step.validators || []),
          {
            ...NEW_VALIDATOR(),
            id: `validator-${(step.validators || []).length + 1}`,
          },
        ],
      });
  }
  protected updateValidator(
    stepIndex: number,
    index: number,
    patch: Partial<ValidatorDefinition>,
  ): void {
    const step = this.draft()?.steps[stepIndex];
    const current = (step?.validators || [])[index];
    const applied = current ? this.expectedPatch(current, patch) : patch;
    if (step)
      this.updateStep(stepIndex, {
        validators: (step.validators || []).map((validator, i) =>
          i === index ? { ...validator, ...applied } : validator,
        ),
      });
  }
  protected usePublishedValidator(
    stepIndex: number,
    index: number,
    validatorId: string,
  ): void {
    this.updateValidator(stepIndex, index, {
      validatorId,
      kind: validatorId ? '' : 'non-null',
    });
  }
  protected removeValidator(stepIndex: number, index: number): void {
    const step = this.draft()?.steps[stepIndex];
    if (step)
      this.updateStep(stepIndex, {
        validators: (step.validators || []).filter((_, i) => i !== index),
      });
  }
  protected addValidatorBinding(stepIndex: number, index: number): void {
    const validator = this.draft()?.steps[stepIndex]?.validators?.[index];
    if (validator)
      this.updateValidator(stepIndex, index, {
        bindings: [...(validator.bindings || []), { input: '' }],
      });
  }
  protected updateValidatorBinding(
    stepIndex: number,
    index: number,
    bindingIndex: number,
    patch: Partial<CheckBinding>,
  ): void {
    const validator = this.draft()?.steps[stepIndex]?.validators?.[index];
    if (validator)
      this.updateValidator(stepIndex, index, {
        bindings: (validator.bindings || []).map((binding, i) =>
          i === bindingIndex ? { ...binding, ...patch } : binding,
        ),
      });
  }
  protected removeValidatorBinding(
    stepIndex: number,
    index: number,
    bindingIndex: number,
  ): void {
    const validator = this.draft()?.steps[stepIndex]?.validators?.[index];
    if (validator)
      this.updateValidator(stepIndex, index, {
        bindings: (validator.bindings || []).filter(
          (_, i) => i !== bindingIndex,
        ),
      });
  }
  protected setExpected(stepIndex: number, index: number, raw: string): void {
    const kind = this.draft()?.steps[stepIndex]?.validators?.[index]?.kind;
    try {
      this.updateValidator(stepIndex, index, {
        expected: parseExpectedValue(raw, kind, 'required'),
      });
      this.error.set('');
    } catch (error) {
      // A rejected row count must not leave the previous count to be saved.
      if (kind === 'row-count')
        this.updateValidator(stepIndex, index, { expected: undefined });
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    }
  }

  /** Brings the error next to Save Check into view after a failed save. */
  private revealSaveError(): void {
    if (!this.error()) return;
    afterNextRender(
      () =>
        this.saveErrorRef()?.nativeElement.scrollIntoView?.({
          block: 'center',
          behavior: 'smooth',
        }),
      { injector: this.evidenceInjector },
    );
  }

  protected async save(): Promise<void> {
    try {
      await this.saveDraft();
    } finally {
      this.revealSaveError();
    }
  }

  private async saveDraft(): Promise<void> {
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const draft = this.draft();
    if (
      this.destroyRef.destroyed ||
      !this.publicationVisible() ||
      !context ||
      !draft ||
      identity !== this.draftScopeIdentity ||
      !this.state()?.capabilities?.canWrite ||
      this.loading() ||
      this.busy()
    )
      return;
    if (
      !detectiveSlug.test(draft.id) ||
      !draft.title.trim() ||
      !draft.steps.length
    ) {
      this.error.set('Use a slug ID, a title, and at least one step.');
      return;
    }
    if (
      draft.inputs.some((input) => !detectiveParameterName.test(input.name))
    ) {
      this.error.set(
        'Check input names must start with a letter and use letters, digits, underscores or hyphens (up to 128 characters).',
      );
      return;
    }
    if (
      draft.steps.some(
        (step) =>
          !validParameterBindings(step.bindings) ||
          !validValidatorBindings(step.validators),
      )
    ) {
      this.error.set(
        'Binding input names must start with a letter and use letters, digits, underscores or hyphens (up to 128 characters).',
      );
      return;
    }
    const expectedProblem = this.firstRowCountProblem(
      draft.steps.flatMap((step) => step.validators || []),
    );
    if (expectedProblem) {
      this.error.set(expectedProblem);
      return;
    }
    const save = this.beginDefinitionSave(identity);
    this.busy.set(true);
    this.error.set('');
    try {
      const response = await firstValueFrom(
        this.client.action(context, { type: 'save-check', check: draft }),
      );
      if (
        !response.check ||
        response.check.id !== draft.id ||
        !Number.isSafeInteger(response.check.version) ||
        response.check.version !== draft.version + 1
      )
        throw new Error('The project store did not return the saved Check.');
      const acceptedVersion = response.check.version;
      const settleBaseline = () => {
        const retained = this.draft();
        if (retained?.id === draft.id && retained.version === draft.version)
          this.draft.set({ ...retained, version: acceptedVersion });
      };
      if (!save.accepted(settleBaseline)) return;
      await this.refresh(save.current);
      if (!save.current()) return;
      if (this.draft() !== draft) {
        const newer = this.draft();
        if (newer?.id === draft.id && newer.version === draft.version)
          this.draft.set({ ...newer, version: response.check.version });
        this.notify(
          'The earlier Check was saved; your newer edits remain open.',
        );
        return;
      }
      this.draft.set(undefined);
      this.notify(
        `Saved Check ${response.check.id} · version ${response.check.version}.`,
      );
      await this.router.navigateByUrl(this.checkUrl(response.check.id), {
        replaceUrl: draft.version === 0,
      });
    } catch (error) {
      if (!save.current() || this.draft() !== draft) return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      save.finish();
    }
  }

  protected beginPromote(validator: ValidatorDefinition): void {
    if (validator.validatorId) return;
    this.validatorDraftScopeIdentity = this.pageIdentity() || '';
    this.validatorDraft.set({
      id: '',
      title: '',
      version: 0,
      validator: structuredClone(validator),
    });
    this.focusPublishedEditor();
  }
  protected editPublished(validator: PublishedValidator): void {
    if (
      !this.state()?.validators.includes(validator) ||
      this.pageIdentity() !== this.activeScopeIdentity ||
      !this.state()?.capabilities?.canWrite ||
      this.busy() ||
      this.managing()
    )
      return;
    this.validatorDraftScopeIdentity = this.pageIdentity() || '';
    this.validatorDraft.set(structuredClone(validator));
    this.focusPublishedEditor();
  }
  private focusPublishedEditor(): void {
    const identity = this.pageIdentity(),
      draft = this.validatorDraft();
    setTimeout(() => {
      if (
        this.destroyRef.destroyed ||
        !this.isCurrentScope(identity) ||
        draft !== this.validatorDraft()
      )
        return;
      const editor = this.document.getElementById('published-validator-editor');
      editor?.focus();
      const reducedMotion =
        this.document.defaultView?.matchMedia?.(
          '(prefers-reduced-motion: reduce)',
        ).matches ?? false;
      editor?.scrollIntoView({
        behavior: reducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }
  protected updatePublished(patch: Partial<PublishedValidator>): void {
    this.validatorDraft.update((draft) =>
      draft ? { ...draft, ...patch } : draft,
    );
  }
  protected updatePublishedDefinition(
    patch: Partial<ValidatorDefinition>,
  ): void {
    const current = this.validatorDraft()?.validator;
    const applied = current ? this.expectedPatch(current, patch) : patch;
    this.validatorDraft.update((draft) =>
      draft
        ? { ...draft, validator: { ...draft.validator, ...applied } }
        : draft,
    );
  }
  protected addPublishedBinding(): void {
    const validator = this.validatorDraft()?.validator;
    if (validator)
      this.updatePublishedDefinition({
        bindings: [...(validator.bindings || []), { input: '' }],
      });
  }
  protected updatePublishedBinding(
    index: number,
    patch: Partial<CheckBinding>,
  ): void {
    const validator = this.validatorDraft()?.validator;
    if (validator)
      this.updatePublishedDefinition({
        bindings: (validator.bindings || []).map((binding, i) =>
          i === index ? { ...binding, ...patch } : binding,
        ),
      });
  }
  protected removePublishedBinding(index: number): void {
    const validator = this.validatorDraft()?.validator;
    if (validator)
      this.updatePublishedDefinition({
        bindings: (validator.bindings || []).filter((_, i) => i !== index),
      });
  }
  protected setPublishedExpected(raw: string): void {
    const kind = this.validatorDraft()?.validator.kind;
    try {
      this.updatePublishedDefinition({
        expected: parseExpectedValue(raw, kind),
      });
      this.error.set('');
    } catch (error) {
      // A rejected row count must not leave the previous count to be saved.
      if (kind === 'row-count')
        this.updatePublishedDefinition({ expected: undefined });
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    }
  }
  protected async savePublished(): Promise<void> {
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const validator = this.validatorDraft();
    if (
      this.destroyRef.destroyed ||
      !this.publicationVisible() ||
      !context ||
      !validator ||
      identity !== this.validatorDraftScopeIdentity ||
      this.busy() ||
      this.managing() ||
      !this.state()?.capabilities?.canWrite
    )
      return;
    if (!detectiveSlug.test(validator.id) || !validator.title.trim()) {
      this.error.set('Published Validator needs a slug ID and title.');
      return;
    }
    if (!validParameterBindings(validator.validator.bindings)) {
      this.error.set(
        'Binding input names must use the Check parameter name format (up to 128 characters).',
      );
      return;
    }
    const expectedProblem = rowCountProblem(
      validator.validator.kind,
      validator.validator.scope,
      validator.validator.expected,
    );
    if (expectedProblem) {
      this.error.set(expectedProblem);
      return;
    }
    const save = this.beginDefinitionSave(identity);
    this.busy.set(true);
    this.error.set('');
    try {
      const response = await firstValueFrom(
        this.client.action(context, { type: 'save-validator', validator }),
      );
      if (
        !response.validator ||
        response.validator.id !== validator.id ||
        !Number.isSafeInteger(response.validator.version) ||
        response.validator.version !== validator.version + 1
      )
        throw new Error('The project store did not return the Validator.');
      const acceptedVersion = response.validator.version;
      const settleBaseline = () => {
        const retained = this.validatorDraft();
        if (
          retained?.id === validator.id &&
          retained.version === validator.version
        )
          this.validatorDraft.set({ ...retained, version: acceptedVersion });
      };
      if (!save.accepted(settleBaseline)) return;
      await this.refresh(save.current);
      if (!save.current()) return;
      if (this.validatorDraft() !== validator) {
        const newer = this.validatorDraft();
        if (newer?.id === validator.id && newer.version === validator.version)
          this.validatorDraft.set({
            ...newer,
            version: response.validator.version,
          });
        this.notify(
          'The earlier Validator was saved; your newer edits remain open.',
        );
        return;
      }
      this.validatorDraft.set(undefined);
      this.notify(`Published Validator ${response.validator.id}.`);
      await this.router.navigateByUrl(
        this.validatorUrl(response.validator.id),
        { replaceUrl: validator.version === 0 },
      );
    } catch (error) {
      if (!save.current() || this.validatorDraft() !== validator) return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      save.finish();
    }
  }

  protected setRunInput(
    name: string,
    key: 'value' | 'end',
    value: string,
  ): void {
    if (this.retainedPending()) return;
    this.runLifetime.abort();
    this.runLifetime = new AbortController();
    this.selectedRun.set(undefined);
    this.runInputText.update((all) => ({
      ...all,
      [name]: {
        value: all[name]?.value || '',
        end: all[name]?.end || '',
        [key]: value,
      },
    }));
  }
  protected useCaseContext(automatic = false): void {
    const check = this.current();
    const investigation = this.caseContext();
    if (!check || !investigation) return;
    if (!this.caseCheckCompatible()) {
      this.error.set(
        'This Check does not declare every confirmed Case set or range with a matching type. Choose a compatible Check before running Case evidence.',
      );
      return;
    }
    const next = { ...this.runInputText() };
    let added = 0;
    for (const input of check.inputs) {
      const value = investigation.context[input.name];
      if (!compatibleCaseInput(input, value)) continue;
      if (automatic && next[input.name]?.value.trim()) continue;
      if (input.cardinality === 'range') {
        if (value?.type !== 'range') continue;
        next[input.name] = {
          value: displayInputValue(value.start),
          end: displayInputValue(value.end),
        };
      } else if (input.cardinality === 'set') {
        if (value?.type !== 'set') continue;
        next[input.name] = { value: displayInputValue(value), end: '' };
      } else {
        if (!value || value.type === 'set' || value.type === 'range') continue;
        next[input.name] = { value: displayInputValue(value), end: '' };
      }
      added++;
    }
    this.runInputText.set(next);
    if (added)
      this.notify(
        `${added} matching Case inputs copied for review. Run uses the values shown below.`,
      );
  }
  protected createWatch(): void {
    const check = this.current(),
      ref = this.scope.ref();
    if (!check || !ref) return;
    const inputs: Record<string, DetectiveInputValue> = {};
    try {
      for (const input of check.inputs) {
        const text = this.runInputText()[input.name];
        if (text?.value.trim())
          inputs[input.name] = parseInputValue(
            text.value,
            input.type,
            input.cardinality,
            text.end,
          );
      }
      this.evidenceInjector.get(WatchClientService).seed = {
        project: ref.projectId,
        projectRef: projectRefToString(ref) || '',
        principal: this.scope.context()?.principal || '',
        check,
        environment: this.environment(),
        inputs,
      };
      const url = this.router.parseUrl(projectPageHref(ref, ['watch', 'new']));
      url.queryParams = {
        ...url.queryParams,
        checkId: check.id,
        ...(isSharedProjectRef(ref) ? { env: this.environment() } : {}),
      };
      void this.router.navigateByUrl(url);
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : 'Review the Check inputs before creating a Watch.',
      );
    }
  }
  protected async run(): Promise<void> {
    if (!this.state()?.capabilities?.canRun || this.loading() || this.busy())
      return;
    const context = this.scope.context();
    const identity = this.pageIdentity();
    const credentialGeneration = this.credentialGeneration();
    const publicationVisit = this.publicationVisit();
    const check = this.current();
    if (this.nativeSessionId()) {
      this.error.set(
        'Use the native session input preview. Legacy execution is unavailable in a session.',
      );
      return;
    }
    if (
      !context ||
      !check ||
      identity !== this.activeScopeIdentity ||
      this.busy()
    )
      return;
    if (this.caseId() && !this.caseCheckCompatible()) {
      this.error.set(
        'This Check cannot run as evidence for this Case because its confirmed set or range inputs do not match the Check schema.',
      );
      return;
    }
    const environment = this.environment().trim();
    if (!environment) {
      this.error.set('Select a logical environment before running.');
      return;
    }
    const inputs: Record<string, DetectiveInputValue> = {};
    try {
      for (const input of check.inputs) {
        const text = this.runInputText()[input.name];
        if (!text?.value?.trim() && !input.required) continue;
        if (!text?.value?.trim()) throw new Error(`${input.name} is required.`);
        inputs[input.name] = parseInputValue(
          text.value,
          input.type,
          input.cardinality,
          text.end,
        );
      }
    } catch (error) {
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
      return;
    }
    const selection = this.evidenceSelection();
    if (
      selection &&
      (selection.identity !== this.scope.identity() ||
        selection.environment !== environment ||
        selection.choice.evidence.context.scope.environmentId !== environment)
    ) {
      this.error.set(
        'The applied selection belongs to a previous scope. Choose it again.',
      );
      return;
    }
    if (selection) {
      try {
        requireAppliedInputMatch(selection.choice, inputs);
      } catch (error) {
        this.error.set(
          error instanceof Error ? error.message : 'Review the applied input.',
        );
        return;
      }
    }
    let signal = this.runLifetime.signal;
    if (context.kind === 'cloud') {
      try {
        const ref = this.scope.ref();
        if (!ref) return;
        signal = AbortSignal.any([
          signal,
          this.nativeRunLifetime.capture(ref, context.principal, {
            environment,
          }).signal,
        ]);
      } catch (error) {
        this.error.set(
          error instanceof Error
            ? error.message
            : 'Current scope is unavailable.',
        );
        return;
      }
    }
    this.busy.set(true);
    this.error.set('');
    try {
      const action = {
        type: 'run-check' as const,
        checkId: check.id,
        caseId: this.caseId(),
        environment,
        inputs,
        ...(selection ? { evidence: selection.choice.evidence } : {}),
      };
      const intent =
        context.kind === 'cloud'
          ? await this.retainedIntent.prepare(
              JSON.stringify([identity, environment, check.version]),
              action,
            )
          : undefined;
      if (
        signal.aborted ||
        !this.isCurrentScope(identity) ||
        environment !== this.environment()
      )
        return;
      if (intent) this.retainedPending.set(true);
      const response = await firstValueFrom(
        this.client.action(context, action, undefined, {
          signal,
          ...(intent ? { operationId: intent.operationId } : {}),
        }),
      );
      if (
        signal.aborted ||
        !this.isCurrentScope(identity) ||
        environment !== this.environment()
      )
        return;
      if (!response.run)
        throw new Error('The project store did not return a run.');
      if (
        selection &&
        (response.run.actor !== context.principal ||
          response.run.checkId !== check.id ||
          response.run.environment !== environment)
      )
        throw new Error(
          'The actual retained Check run could not be verified. Retry the original operation.',
        );
      let admittedRun = response.run;
      let retainedLink: RetainedRunLink | undefined;
      if (selection && response.run.executionStatus === 'completed') {
        const projectRef = this.scope.ref();
        if (
          !projectRef ||
          !Number.isSafeInteger(response.run.definition?.version) ||
          response.run.definition.version < 1
        )
          throw new Error(
            'The returned Check definition version is unavailable. Retry its original receipt.',
          );
        const checkRunRef = {
          kind: 'check-run' as const,
          checkRun: {
            storeId: projectRef.storeId,
            projectId: projectRef.projectId,
            environment,
            checkId: response.run.checkId,
            checkVersion: response.run.definition.version,
            runId: response.run.id,
          },
        };
        const retained = await this.evidenceInjector
          .get(RetainedEvidenceApiService)
          .read(
            { projectRef, environment, actor: context.principal || '' },
            checkRunRef,
            signal,
          );
        if (!('run' in retained))
          throw new Error(
            'The retained Check receipt did not identify an actual Check run.',
          );
        const selected = selection.choice.evidence.context,
          binding = selected.bindings[0];
        if (
          retained.run.actor !== context.principal ||
          retained.manifest.incidentRef !==
            selection.choice.evidence.incidentRef ||
          retained.manifest.sessionId !== selected.sessionId ||
          retained.manifest.entryId !== binding?.entryId ||
          retained.manifest.revisionId !== binding?.revisionId ||
          retained.manifest.identityDomain !== selected.scope.identityDomain
        )
          throw new Error(
            'The retained Check manifest does not match the explicitly shared context.',
          );
        if (
          signal.aborted ||
          !this.isCurrentScope(identity) ||
          environment !== this.environment()
        )
          return;
        admittedRun = retained.run;
        retainedLink = { environment, target: checkRunRef };
      }
      if (intent && response.run.executionStatus === 'completed') {
        this.retainedIntent.confirm();
        this.retainedPending.set(false);
        this.retainedReviewed.set(false);
      }
      await this.refresh();
      if (!this.isCurrentScope(identity)) return;
      this.selectedRun.set(admittedRun);
      this.retainedRunLink.set(
        retainedLink ? { ...retainedLink, runId: admittedRun.id } : undefined,
      );
      const linkText = caseRunLinkMessage(
        this.caseId(),
        response.run.id,
        response.caseLinkStatus,
        response.run.executionStatus,
      );
      this.runLinkNotice.set(
        linkText ? { runId: response.run.id, text: linkText } : undefined,
      );
      this.notify(
        `Run ${response.run.id}: ${response.run.outcome}.${response.run.definition?.version !== check.version ? ` Actual admitted Check version ${response.run.definition?.version}; the displayed request used version ${check.version}. This is a different actual definition, not a requested-version confirmation.` : ''}${linkText ? ` ${linkText}` : ''}`,
        response.run.outcome,
      );
      this.focusRunResult();
      // Publication is strictly additive: every ordinary receipt effect above
      // has already completed under the original native guards.
      this.publishCheckCompleted(
        admittedRun,
        identity,
        credentialGeneration,
        environment,
        publicationVisit,
      );
    } catch (error) {
      this.retainedIntent.rejectConflict(error);
      if (this.retainedIntent.hasPending) this.retainedPending.set(true);
      if (
        error instanceof HttpErrorResponse &&
        [401, 403].includes(error.status)
      ) {
        this.selectedRun.set(undefined);
        this.retainedRunLink.set(undefined);
        this.evidenceSelection.set(undefined);
        this.state.set(undefined);
      }
      if (!this.isCurrentScope(identity)) return;
      this.error.set(
        detectiveErrorMessage(error, this.scope.context()?.kind === 'cloud'),
      );
    } finally {
      if (this.isCurrentScope(identity)) this.busy.set(false);
    }
  }
  /**
   * The additive publication fence for one run: leaving (even when the cached
   * page is re-entered before the run finishes) or changing authority stops the
   * new fact permanently. Native run/execution and receipt ownership are
   * untouched and use the original guards above.
   */
  private isRunPublicationCurrent(
    identity: string | undefined,
    credentialGeneration: number,
    environment: string,
    publicationVisit: number,
  ): boolean {
    return (
      !this.destroyRef.destroyed &&
      this.publicationVisible() &&
      this.publicationVisit() === publicationVisit &&
      this.credentialGeneration() === credentialGeneration &&
      this.isCurrentScope(identity) &&
      environment === this.environment()
    );
  }

  /**
   * Publishes the actual admitted run's own Check ID and outcome. The complete
   * publication fence is additive only: it can withhold this new fact, never
   * the ordinary run/action/receipt work that already completed. A pending/
   * error/unknown outcome, a validator result or a requested-but-not-admitted
   * version is never a completion.
   */
  private publishCheckCompleted(
    run: CheckRun,
    identity: string | undefined,
    credentialGeneration: number,
    environment: string,
    publicationVisit: number,
  ): void {
    if (
      !this.isRunPublicationCurrent(
        identity,
        credentialGeneration,
        environment,
        publicationVisit,
      )
    )
      return;
    if (run.executionStatus !== 'completed') return;
    if (run.outcome !== 'pass' && run.outcome !== 'fail') return;
    const project = activityProjectFromRef(this.scope.ref());
    if (!project || !run.checkId) return;
    this.productActivity.publish({
      signal: 'check.completed',
      project,
      checkId: run.checkId,
      outcome: run.outcome,
    });
  }
  protected viewRun(run: CheckRun): void {
    this.selectedRun.set(run);
    if (this.runLinkNotice()?.runId !== run.id)
      this.runLinkNotice.set(undefined);
  }

  protected async refresh(current: () => boolean = () => true): Promise<void> {
    const context = this.scope.context();
    const identity = this.pageIdentity();
    if (context) {
      const state = await firstValueFrom(this.client.state(context));
      if (this.isCurrentScope(identity) && current()) this.state.set(state);
    }
  }
}
