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
import { ActivatedRoute, ParamMap } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCheckbox,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTitle,
  IonToggle,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline,
  checkmarkOutline,
  copyOutline,
  flaskOutline,
  gitCompareOutline,
  trashOutline,
} from 'ionicons/icons';
import { Subscription, timer } from 'rxjs';
import { isLocalProjectRef } from '../core/project-context';
import { useDetectivePageContext } from '../detective/detective-page-context';
import { projectPageHref } from '../nav/project-page-href';
import type { IQueryFolder } from '../models/definition/query-def';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { RECONCILE_DEV_HARNESS } from './reconcile-dev-harness';
import {
  ReconcileClientService,
  reconcileErrorMessage,
  type ReconcileAgentContext,
} from './reconcile-client.service';
import {
  isValidProfileId,
  reconcileCandidates,
  reconcileCheckStep,
  reconcileRunCommand,
  reconcileSaveCommand,
  selectCandidates,
  suggestProfileId,
} from './reconcile-presentation';
import { ReconcileResultComponent } from './reconcile-result.component';
import {
  ENVIRONMENT_KINDS,
  FIELD_POLICIES,
  PRESENCES,
  type EnvironmentKind,
  type FieldPolicy,
  type InstanceSelector,
  type Presence,
  type ReconcileCandidate,
  type ReconcileMode,
  type ReconcileResponse,
  type ReconcileRules,
} from './reconcile.models';

addIcons({
  addOutline,
  checkmarkOutline,
  copyOutline,
  flaskOutline,
  gitCompareOutline,
  trashOutline,
});

interface FieldPolicyRow {
  readonly id: number;
  readonly column: string;
  readonly policy: FieldPolicy;
}

const DEFAULT_LIMIT = 100;

function flattenQueryIds(folder: IQueryFolder | null | undefined): string[] {
  const ids: string[] = [];
  const walk = (node: IQueryFolder, path: string) => {
    for (const item of node.items ?? [])
      if (item.id) ids.push(path ? `${path}/${item.id}` : item.id);
    for (const child of node.folders ?? [])
      walk(child, path ? `${path}/${child.id}` : child.id);
  };
  if (folder) walk(folder, '');
  return [...new Set(ids)].sort();
}

const csv = (value: string | null): string[] =>
  (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * Reconcile (spec `reconcile` REQ:drill-down, REQ:agent-endpoint): choose the instances of
 * one database model and a saved query (or a saved profile), set the consistency rule, run
 * it on the local agent and drill into the result. Read-only: it offers no fix or sync.
 *
 * Query parameters prefill the form, so the Overview suggestion and the CLI can link here:
 * `family`, `kind`, `tenant` (comma list), `env` (comma list), `query`, `profile`, `key`,
 * `baseline`. A development build also accepts `fixture=<name>` (recorded engine output).
 */
@Component({
  selector: 'sneat-datatug-reconcile-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonBackButton,
    IonBadge,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonCheckbox,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTitle,
    IonToggle,
    IonToolbar,
    NoticeCardComponent,
    PageContentComponent,
    ReconcileResultComponent,
  ],
  templateUrl: './reconcile-page.component.html',
  styleUrl: './reconcile-page.component.scss',
})
export class ReconcilePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly projects = inject(ProjectService);
  private readonly queries = inject(QueriesService);
  private readonly client = inject(ReconcileClientService);
  private readonly scope = useDetectivePageContext();

  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  protected readonly kinds = ENVIRONMENT_KINDS;
  protected readonly policies = FIELD_POLICIES;
  protected readonly presences = PRESENCES;

  /** Development builds only: `?fixture=` swaps the agent for recorded engine output. */
  protected readonly harness = RECONCILE_DEV_HARNESS;
  protected readonly fixture = signal('');
  protected readonly previewing = computed(
    () => !!this.harness && !!this.fixture(),
  );

  protected readonly projectRef = this.scope.ref;
  protected readonly backHref = computed(() =>
    projectPageHref(this.projectRef(), 'overview'),
  );
  /** Reconcile runs on the local agent; GitHub, Space and cloud projects have none. */
  protected readonly supported = computed(() => {
    if (this.previewing()) return true;
    const ref = this.projectRef();
    return !!ref && isLocalProjectRef(ref) && !ref.projectApi && !ref.branch;
  });
  private readonly agentContext = computed(
    (): ReconcileAgentContext | undefined => {
      const ref = this.projectRef();
      if (this.previewing())
        return {
          agentStoreId: ref?.storeId ?? 'preview',
          project: ref?.projectId ?? 'preview',
          securityContextId: 'preview',
        };
      const context = this.scope.context();
      return context?.kind === 'agent'
        ? {
            agentStoreId: context.agentStoreId,
            project: context.project,
            securityContextId: context.securityContextId,
          }
        : undefined;
    },
  );

  // Project inventory.
  private readonly loadedCandidates = signal<
    readonly ReconcileCandidate[] | undefined
  >(undefined);
  protected readonly candidatesError = signal('');
  protected readonly candidates = computed(() =>
    this.previewing()
      ? (this.harness?.candidates ?? [])
      : this.loadedCandidates(),
  );
  private readonly loadedQueryIds = signal<readonly string[]>([]);
  protected readonly queryIds = computed(() =>
    this.previewing() ? (this.harness?.queryIds ?? []) : this.loadedQueryIds(),
  );
  protected readonly families = computed(() =>
    [...new Set((this.candidates() ?? []).map((c) => c.family))].sort(),
  );
  protected readonly tenantOptions = computed(() =>
    [
      ...new Set(
        (this.candidates() ?? [])
          .filter((c) => !this.family() || c.family === this.family())
          .flatMap((c) => c.tenants ?? []),
      ),
    ].sort(),
  );

  // Sources.
  protected readonly source = signal<'query' | 'profile'>('query');
  protected readonly queryId = signal('');
  protected readonly profileId = signal('');
  protected readonly family = signal('');
  protected readonly kind = signal<EnvironmentKind | ''>('');
  protected readonly tenants = signal<readonly string[]>([]);
  /** Environments of the family match the person unticked; any untick makes the list explicit. */
  protected readonly excluded = signal<ReadonlySet<string>>(new Set());
  private readonly requestedEnvironments = signal<readonly string[]>([]);

  // Rule.
  protected readonly mode = signal<ReconcileMode>('consensus');
  protected readonly baseline = signal('');
  protected readonly keyText = signal('');
  protected readonly presence = signal<Presence>('required');
  protected readonly defaultField = signal<FieldPolicy>('identical');
  protected readonly fieldRows = signal<readonly FieldPolicyRow[]>([]);
  protected readonly groupsOnly = signal(false);
  protected readonly limit = signal(DEFAULT_LIMIT);
  private nextRowId = 1;

  // Run.
  protected readonly running = signal(false);
  protected readonly runError = signal('');
  protected readonly response = signal<ReconcileResponse | undefined>(
    undefined,
  );
  /** The query the shown result ran, for its "open the query" links. */
  protected readonly resultQueryId = signal<string | undefined>(undefined);
  protected readonly touched = signal(false);
  /** What the shown result ran with; a change since then makes the result stale. */
  private readonly ranWith = signal('');
  private run$?: Subscription;

  // Keep.
  protected readonly saveId = signal('');
  protected readonly copied = signal('');

  /** The family match before the person's unticks: what the instance list shows. */
  protected readonly matched = computed(() => {
    const candidates = this.candidates() ?? [];
    const selector: InstanceSelector = {
      ...(this.family() ? { family: this.family() } : {}),
      ...(this.kind() ? { kind: this.kind() as EnvironmentKind } : {}),
      ...(this.tenants().length ? { tenants: this.tenants() } : {}),
    };
    if (!selector.family) return [] as readonly ReconcileCandidate[];
    return candidates.filter(
      (c) =>
        c.family === selector.family &&
        (!selector.kind || c.kind === selector.kind) &&
        (!selector.tenants?.length ||
          (c.tenants ?? []).some((t) => selector.tenants?.includes(t))),
    );
  });

  protected readonly selector = computed((): InstanceSelector => {
    const excluded = this.excluded();
    const requested = this.requestedEnvironments();
    const environments = requested.length
      ? requested.filter((id) => !excluded.has(id))
      : excluded.size
        ? this.matched()
            .map((c) => c.environment)
            .filter((id) => !excluded.has(id))
        : [];
    return {
      ...(this.family() ? { family: this.family() } : {}),
      ...(this.kind() ? { kind: this.kind() as EnvironmentKind } : {}),
      ...(this.tenants().length ? { tenants: [...this.tenants()] } : {}),
      ...(environments.length
        ? { environments: [...new Set(environments)].sort() }
        : {}),
    };
  });

  /**
   * Every listed instance is unticked. The selector then carries no environments, which
   * would read as "the whole family": refuse it instead of running what no box shows.
   */
  private readonly noneTicked = computed(() => {
    const excluded = this.excluded();
    if (!excluded.size) return false;
    const requested = this.requestedEnvironments();
    const listed = requested.length
      ? requested
      : this.matched().map((c) => c.environment);
    return listed.length > 0 && listed.every((id) => excluded.has(id));
  });

  protected readonly selection = computed(() =>
    this.noneTicked()
      ? {
          ok: false as const,
          selected: [] as readonly ReconcileCandidate[],
          error: 'Tick at least two instances to compare.',
        }
      : selectCandidates(this.selector(), this.candidates() ?? []),
  );

  protected readonly keyColumns = computed(() => csv(this.keyText()));

  protected readonly rules = computed((): ReconcileRules => {
    const fields: Record<string, FieldPolicy> = {};
    for (const row of this.fieldRows())
      if (row.column.trim()) fields[row.column.trim()] = row.policy;
    return {
      key: this.keyColumns(),
      mode: this.mode(),
      ...(this.mode() === 'baseline' && this.baseline()
        ? { baseline: this.baseline() }
        : {}),
      ...(this.presence() !== 'required' ? { presence: this.presence() } : {}),
      ...(this.defaultField() !== 'identical'
        ? { defaultField: this.defaultField() }
        : {}),
      ...(Object.keys(fields).length ? { fields } : {}),
      ...(this.groupsOnly() ? { disclosure: 'groups-only' as const } : {}),
      ...(this.limit() && this.limit() !== DEFAULT_LIMIT
        ? { limit: this.limit() }
        : {}),
    };
  });

  /** Field-level problems, shown after the first Reconcile attempt. */
  protected readonly problems = computed(() => {
    const problems: Record<string, string> = {};
    if (this.source() === 'profile') {
      if (!isValidProfileId(this.profileId()))
        problems['profile'] =
          'Enter the profile id: lower-case letters, digits and dashes.';
      return problems;
    }
    if (!this.queryId().trim())
      problems['query'] = 'Choose the saved query that reads the dataset.';
    if (!this.selection().ok)
      problems['instances'] = (
        this.selection() as { readonly error: string }
      ).error;
    if (!this.keyColumns().length)
      problems['key'] =
        'Name the columns that identify the same record everywhere (not a surrogate id).';
    if (this.mode() === 'baseline') {
      const ids = this.selection().selected.map((c) => c.environment);
      if (!this.baseline() || !ids.includes(this.baseline()))
        problems['baseline'] = 'Choose the authoritative database.';
    } else if (this.presence() === 'subset' || this.presence() === 'superset')
      problems['presence'] = 'Subset and superset need a baseline.';
    return problems;
  });
  protected readonly valid = computed(
    () => Object.keys(this.problems()).length === 0,
  );

  protected readonly commandInput = computed(() =>
    this.source() === 'query' && this.valid()
      ? {
          queryId: this.queryId().trim(),
          selector: this.selector(),
          rules: this.rules(),
        }
      : undefined,
  );
  protected readonly runCommand = computed(() => {
    if (this.source() === 'profile')
      return isValidProfileId(this.profileId())
        ? `datatug reconcile --profile ${this.profileId()}`
        : '';
    const input = this.commandInput();
    return input ? reconcileRunCommand(input) : '';
  });
  protected readonly effectiveSaveId = computed(
    () => this.saveId().trim() || suggestProfileId(this.queryId().trim() || ''),
  );
  protected readonly saveCommand = computed(() => {
    const input = this.commandInput();
    return input && isValidProfileId(this.effectiveSaveId())
      ? reconcileSaveCommand(this.effectiveSaveId(), input)
      : '';
  });
  protected readonly checkStep = computed(() => {
    const id =
      this.source() === 'profile' ? this.profileId() : this.effectiveSaveId();
    return isValidProfileId(id) ? reconcileCheckStep(id) : '';
  });

  private readonly runInputs = computed(() =>
    JSON.stringify([
      this.source(),
      this.source() === 'profile' ? this.profileId() : this.queryId().trim(),
      this.selector(),
      this.rules(),
    ]),
  );
  /** The selection or rule changed after the shown result was read. */
  protected readonly stale = computed(
    () => !!this.response() && this.ranWith() !== this.runInputs(),
  );

  protected readonly baselineOptions = computed(() =>
    this.selection().selected.map((c) => c.environment),
  );

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.run$?.unsubscribe());

    effect(() => {
      const params = this.params();
      untracked(() => this.prefill(params));
    });

    effect((onCleanup) => {
      const ref = this.projectRef();
      const supported = this.supported() && !this.previewing();
      untracked(() => {
        this.loadedCandidates.set(undefined);
        this.candidatesError.set('');
        this.loadedQueryIds.set([]);
      });
      if (!ref || !supported) return;
      const full = this.projects.getFull(ref).subscribe({
        next: (project) =>
          this.loadedCandidates.set(reconcileCandidates(project)),
        error: () => {
          this.loadedCandidates.set([]);
          this.candidatesError.set(
            'Could not read the project’s environments and databases from the agent.',
          );
        },
      });
      const folder = this.queries.getLoadedQueriesFolder(ref).subscribe({
        next: (root) => this.loadedQueryIds.set(flattenQueryIds(root)),
        error: () => this.loadedQueryIds.set([]),
      });
      onCleanup(() => {
        full.unsubscribe();
        folder.unsubscribe();
      });
    });

    // One family in the project and none chosen: choose it.
    effect(() => {
      const families = this.families();
      if (families.length === 1 && !untracked(this.family))
        this.family.set(families[0]);
    });
  }

  private prefill(params: ParamMap): void {
    const get = (name: string) => params.get(name) ?? '';
    if (this.harness) this.fixture.set(get('fixture'));
    if (get('profile')) {
      this.source.set('profile');
      this.profileId.set(get('profile'));
    }
    if (get('query')) {
      this.source.set('query');
      this.queryId.set(get('query'));
    }
    if (get('family')) this.family.set(get('family'));
    const kind = get('kind');
    if ((ENVIRONMENT_KINDS as readonly string[]).includes(kind))
      this.kind.set(kind as EnvironmentKind);
    if (get('tenant')) this.tenants.set(csv(get('tenant')));
    this.requestedEnvironments.set(csv(get('env')));
    if (get('key')) this.keyText.set(get('key'));
    if (get('baseline')) {
      this.mode.set('baseline');
      this.baseline.set(get('baseline'));
    }
  }

  // Template handlers.
  protected setSource(value: unknown): void {
    if (value === 'query' || value === 'profile') this.source.set(value);
  }
  protected setFamily(value: unknown): void {
    this.family.set(typeof value === 'string' ? value : '');
    this.excluded.set(new Set());
    this.requestedEnvironments.set([]);
    this.tenants.set([]);
  }
  protected setKind(value: unknown): void {
    this.kind.set(
      (ENVIRONMENT_KINDS as readonly unknown[]).includes(value)
        ? (value as EnvironmentKind)
        : '',
    );
  }
  protected setTenants(value: unknown): void {
    this.tenants.set(
      Array.isArray(value)
        ? value.filter((v): v is string => typeof v === 'string')
        : [],
    );
  }
  protected included(environment: string): boolean {
    const requested = this.requestedEnvironments();
    return (
      !this.excluded().has(environment) &&
      (!requested.length || requested.includes(environment))
    );
  }
  protected setIncluded(environment: string, include: boolean): void {
    const requested = this.requestedEnvironments();
    if (requested.length && include && !requested.includes(environment))
      this.requestedEnvironments.set([...requested, environment]);
    this.excluded.update((set) => {
      const next = new Set(set);
      if (include) next.delete(environment);
      else next.add(environment);
      return next;
    });
  }
  protected setMode(value: unknown): void {
    if (value !== 'baseline' && value !== 'consensus') return;
    this.mode.set(value);
    if (
      value === 'consensus' &&
      this.presence() !== 'required' &&
      this.presence() !== 'any'
    )
      this.presence.set('required');
  }
  protected text(event: Event): string {
    const value = (event as CustomEvent<{ value?: unknown }>).detail?.value;
    return typeof value === 'string'
      ? value
      : value == null
        ? ''
        : String(value);
  }
  protected setLimit(value: string): void {
    const n = Number.parseInt(value, 10);
    this.limit.set(
      Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : DEFAULT_LIMIT,
    );
  }
  protected addFieldRow(): void {
    this.fieldRows.update((rows) => [
      ...rows,
      { id: this.nextRowId++, column: '', policy: 'instance-specific' },
    ]);
  }
  protected updateFieldRow(
    id: number,
    change: Partial<Omit<FieldPolicyRow, 'id'>>,
  ): void {
    this.fieldRows.update((rows) =>
      rows.map((row) => (row.id === id ? { ...row, ...change } : row)),
    );
  }
  protected removeFieldRow(id: number): void {
    this.fieldRows.update((rows) => rows.filter((row) => row.id !== id));
  }

  protected reconcile(): void {
    this.touched.set(true);
    if (!this.valid() || this.running()) return;
    const context = this.agentContext();
    if (!context) {
      this.runError.set(
        'This project agent has not given this page a security context yet. Reload the page, or run the command below in a terminal.',
      );
      return;
    }
    this.runError.set('');
    this.running.set(true);
    this.run$?.unsubscribe();
    const profile = this.source() === 'profile';
    const queryId = profile ? undefined : this.queryId().trim();
    const done = (response: ReconcileResponse) => {
      this.running.set(false);
      this.response.set(response);
      this.resultQueryId.set(queryId);
      if (profile) this.adoptProfileResult(response);
      this.ranWith.set(this.runInputs());
    };
    const failed = (error: unknown) => {
      this.running.set(false);
      this.runError.set(reconcileErrorMessage(error));
    };
    if (this.previewing()) {
      const response = this.harness?.response(this.fixture());
      this.run$ = timer(250).subscribe(() =>
        response
          ? done(response)
          : failed(new Error(`No recorded fixture "${this.fixture()}".`)),
      );
      return;
    }
    this.run$ = this.client
      .reconcile(
        context,
        profile
          ? { profileId: this.profileId() }
          : {
              queryId,
              instances: this.selector(),
              rules: this.rules(),
            },
      )
      .subscribe({ next: done, error: failed });
  }

  /** A profile run tells what rule it applied: show it, so the person can adjust and save a variant. */
  private adoptProfileResult(response: ReconcileResponse): void {
    const result = response.result;
    this.mode.set(result.mode);
    this.baseline.set(result.baseline ?? '');
    this.keyText.set(result.key.join(', '));
    this.presence.set(result.presence || 'required');
    this.groupsOnly.set(result.disclosure === 'groups-only');
    const family = result.instances.find((i) => i.instance.family)?.instance
      .family;
    if (family) this.family.set(family);
    this.requestedEnvironments.set(result.instances.map((i) => i.instance.id));
    this.excluded.set(new Set());
  }

  protected async copy(id: string, text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(id);
      timer(2000).subscribe(() => {
        if (this.copied() === id) this.copied.set('');
      });
    } catch {
      this.copied.set('');
    }
  }
}
