import {
  managedTableReturn,
  managedReturnForScope,
} from './managed-table/managed-table-return';
import { RetainedTable } from './controlled/retained-table';
import {
  TableJson,
  TableNumber,
  wireObject,
  wireString,
} from './controlled/table-wire-json';
import { ControlledProductSessionService } from './controlled/controlled-product-session.service';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  PendingTasks,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  AbstractControl,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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
  IonInput,
  IonLabel,
  IonList,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  combineLatest,
  firstValueFrom,
  fromEvent,
  filter,
  map,
  merge,
  takeUntil,
} from 'rxjs';
import { PageContentComponent } from '../components/page-content/page-content.component';
import {
  IProjectRef,
  isSharedProjectIdentifier,
  isSharedProjectRef,
} from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { DataAccessApiService } from './data-access-api.service';
import {
  AccessGrantList,
  AccessGrantView,
  AccessProject,
  AccessProtectionView,
  AccessScope,
} from './data-access.models';
import { accessScopeKey, accessScopeLabel } from './data-access-scope';
import { AgentAccessComponent } from './agents/agent-access.component';

interface CatalogChoice {
  readonly id: string;
  readonly title?: string;
  readonly name?: string;
}

/** Entry, creation and details share one source-bound, cold-loadable project route. */
@Component({
  selector: 'sneat-datatug-data-access-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    PageContentComponent,
    AgentAccessComponent,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonInput,
    IonLabel,
    IonList,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTextarea,
    IonTitle,
    IonToolbar,
  ],
  templateUrl: './data-access-page.component.html',
})
export class DataAccessPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(DataAccessApiService);
  protected readonly controlled = inject(ControlledProductSessionService, {
    optional: true,
  });
  protected readonly controlledMode = computed(() => {
    const ref = this.ref();
    return (
      !!this.controlled &&
      !!ref?.spaceID &&
      this.controlled.controls({
        spaceID: ref.spaceID,
        projectId: ref.projectId,
      })
    );
  });
  private controlledConnection() {
    const ref = this.ref();
    if (!ref?.spaceID)
      throw new Error('Open controlled access from its Space project.');
    return {
      spaceID: ref.spaceID,
      projectId: ref.projectId,
      connectionId: this.connectionId(),
    };
  }
  protected readonly controlledAvailable = computed(
    () =>
      this.pageActive() &&
      this.controlledMode() &&
      !!this.controlled?.configured(this.controlledConnection()) &&
      !this.query().has('branch') &&
      !this.query().has('projectApi') &&
      !this.query().has('ref'),
  );
  private authorizationAttempt?: { revision?: number };
  protected readonly authorizationBusy = signal(false);
  protected readonly authorizationError = signal('');
  protected async productSignIn(): Promise<void> {
    if (this.authorizationBusy() || !this.controlledAvailable()) return;
    const attempt: { revision?: number } = {};
    this.authorizationAttempt = attempt;
    this.authorizationBusy.set(true);
    this.authorizationError.set('');
    try {
      const controlled = this.controlled;
      if (!controlled)
        throw new Error('Controlled authorization is unavailable.');
      const pending = controlled.authorize(
        this.controlledConnection(),
        this.router.url,
      );
      attempt.revision = controlled.revision();
      await pending;
    } catch {
      if (this.authorizationAttempt === attempt && this.pageActive())
        this.authorizationError.set(
          'Product sign-in was not completed. Return to this connection and try again.',
        );
    } finally {
      if (this.authorizationAttempt === attempt)
        this.authorizationBusy.set(false);
    }
  }
  protected async nativeReview(): Promise<void> {
    if (this.authorizationBusy() || !this.controlledAvailable()) return;
    const key = JSON.stringify([
      this.ref(),
      this.connectionId(),
      this.grantId(),
    ]);
    const connection = this.controlledConnection();
    const attempt: { revision?: number } = {};
    this.authorizationAttempt = attempt;
    this.authorizationBusy.set(true);
    this.authorizationError.set('');
    try {
      const controlled = this.controlled;
      if (!controlled)
        throw new Error('Controlled authorization is unavailable.');
      const pending = controlled.review(connection);
      attempt.revision = controlled.revision();
      await pending;
    } catch {
      if (
        this.authorizationAttempt === attempt &&
        this.pageActive() &&
        key ===
          JSON.stringify([this.ref(), this.connectionId(), this.grantId()])
      )
        this.authorizationError.set(
          'Fresh native review is unavailable or was cancelled.',
        );
    } finally {
      if (this.authorizationAttempt === attempt)
        this.authorizationBusy.set(false);
    }
  }
  protected leaveControlled(): void {
    this.controlled?.clear();
  }
  private readonly pageActive = signal(true);
  private cancelPendingControlledAuthorization(): void {
    const attempt = this.authorizationAttempt;
    if (attempt && attempt.revision === this.controlled?.revision())
      this.controlled?.cancelPendingAuthorization();
    this.authorizationAttempt = undefined;
  }
  ionViewWillEnter(): void {
    this.pageActive.set(true);
  }
  ionViewWillLeave(): void {
    if (this.controlledMode()) {
      this.pageActive.set(false);
      this.actions.abort();
      this.reads.abort();
      this.refresh.abort();
      this.tableOwner?.clear();
      this.catalog.set([]);
      this.protection.set(undefined);
      this.requests.set(undefined);
      this.authorizationBusy.set(false);
      this.authorizationError.set('');
      this.cancelPendingControlledAuthorization();
    }
  }
  private tableOwner?: RetainedTable;
  protected readonly tableBusy = signal(false);
  protected readonly tableError = signal('');
  protected readonly tableColumns = signal<readonly string[]>([]);
  protected readonly tableRows = signal<readonly (readonly string[])[]>([]);
  protected readonly tableForm = new FormGroup({
    namespace: new FormControl('', { nonNullable: true }),
    name: new FormControl('', { nonNullable: true }),
  });
  private purgeTable(): void {
    this.tableColumns.set([]);
    this.tableRows.set([]);
  }
  protected async previewTable(): Promise<void> {
    if (
      this.tableBusy() ||
      !this.controlledAvailable() ||
      this.controlled?.mode() !== 'product'
    )
      return;
    const settings = this.protection();
    if (!settings || settings.protection.readPosture !== 'exact-v1') return;
    const tuple = this.controlledConnection(),
      identity = this.controlled.currentIdentity();
    if (!identity) return;
    this.tableOwner?.clear();
    const key = this.identity();
    const transport = this.controlled.productTableContext(tuple),
      current = transport.current;
    const owner = new RetainedTable(
      { ...transport, current: () => current() && key === this.identity() },
      () => this.purgeTable(),
    );
    this.tableOwner = owner;
    this.tableBusy.set(true);
    this.tableError.set('');
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
    try {
      await owner.read(
        {
          connection: tuple,
          operation: {
            object: this.tableForm.getRawValue(),
            maxRows: 20,
            maxBytes: 65536,
          },
          nonce,
          subject: {
            realm: identity.realm,
            kind: 'user',
            id: identity.subject,
          },
          fingerprint: settings.connection.fingerprint,
        },
        (payload) => {
          if (this.tableOwner !== owner || key !== this.identity()) return;
          const value = wireObject(payload, ['columns', 'rows', 'preview']);
          this.tableColumns.set(
            (value['columns'].value as readonly TableJson[]).map(wireString),
          );
          this.tableRows.set(
            (value['rows'].value as readonly TableJson[]).map((row) =>
              (row.value as readonly TableJson[]).map((cell) =>
                cell.value instanceof TableNumber
                  ? cell.value.token
                  : typeof cell.value === 'string'
                    ? cell.value
                    : cell.raw,
              ),
            ),
          );
        },
      );
    } catch {
      if (this.tableOwner === owner)
        this.tableError.set(
          'Table preview is unavailable or its authority changed. Read again explicitly after access is current.',
        );
    } finally {
      if (this.tableOwner === owner) this.tableBusy.set(false);
    }
  }
  private readonly projects = inject(ProjectQueryApiService);
  private readonly pending = inject(PendingTasks);
  private readonly authEvents = inject(SneatAuthStateService).authState;
  private readonly auth = toSignal(this.authEvents);
  private readonly parameters = toSignal(
    combineLatest([
      ...this.route.pathFromRoot.map((route) => route.paramMap),
      // Use the injected route stream too: routed outlet proxies need not
      // appear as the same object in their parent chain.
      this.route.paramMap,
    ]).pipe(
      map((maps) =>
        Object.assign(
          {},
          ...maps.map((values) =>
            Object.fromEntries(
              values.keys.map((key) => [key, values.get(key)]),
            ),
          ),
        ),
      ),
    ),
    { initialValue: {} as Record<string, string | null> },
  );
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly revision = signal(0);
  private actions = new AbortController();
  private reads = new AbortController();
  private refresh = new AbortController();
  private readonly draftOwner = signal<string | undefined>(undefined);
  private readonly scopeRestored = signal(false);
  private clockReceivedAt = 0;
  private clockServerTime = 0;

  protected readonly signedIn = computed(() => {
    if (this.controlledMode()) {
      this.controlled?.revision();
      return (
        this.controlledAvailable() &&
        !!this.controlled?.signedIn(this.controlledConnection())
      );
    }
    return (
      this.auth()?.status === 'authenticated' &&
      !!this.auth()?.user?.uid &&
      this.auth()?.user?.isAnonymous !== true
    );
  });
  protected readonly ref = computed<IProjectRef | undefined>(() => {
    const params = this.parameters();
    const ref = {
      spaceID: params['spaceId'] ?? undefined,
      storeId: params['storeId'] ?? '',
      projectId: params['projectId'] ?? '',
    };
    return isSharedProjectRef(ref) ? ref : undefined;
  });
  protected readonly connectionId = computed(() => {
    const values = this.query().getAll('connectionId');
    return values.length === 1 && isSharedProjectIdentifier(values[0])
      ? values[0]
      : '';
  });
  protected readonly grantId = computed(
    () => this.parameters()['accessGrantId'] ?? '',
  );
  protected readonly priorGrantId = computed(
    () => this.query().get('priorGrant') ?? '',
  );
  protected readonly creating = computed(
    () => this.route.snapshot.data['newAccessRequest'] === true,
  );
  protected readonly projectHref = computed(() => projectPageHref(this.ref()));
  protected readonly listHref = computed(() =>
    projectPageHref(this.ref(), 'access'),
  );
  protected readonly newHref = computed(() =>
    projectPageHref(this.ref(), ['access', 'new']),
  );
  protected readonly tableReturn = computed(() => {
    if (!this.controlledAvailable()) return undefined;
    const value = this.query().getAll('tableReturn');
    return value.length === 1 && managedTableReturn(value[0])
      ? value[0]
      : undefined;
  });
  protected readonly returnTableHref = computed(() => {
    const path = this.tableReturn(),
      selected = this.selected();
    return path && selected
      ? managedReturnForScope(path, selected.grant.scope)
      : undefined;
  });
  protected readonly connectionQuery = computed(() => {
    const tableReturn = this.tableReturn();
    return {
      connectionId: this.connectionId(),
      ...(tableReturn ? { tableReturn } : {}),
    };
  });
  private readonly identity = computed(() =>
    JSON.stringify([
      this.controlledMode() ? this.pageActive() : true,
      this.controlledMode()
        ? [
            'controlled',
            this.controlled?.mode(),
            this.controlled?.currentIdentity(),
            this.controlled?.revision(),
          ]
        : [this.auth()?.user?.uid, this.auth()?.status],
      this.ref(),
      this.connectionId(),
      this.grantId(),
      this.priorGrantId(),
      this.creating(),
      this.query().get('tableReturn'),
    ]),
  );

  /** The project the agent access cards read, once signed in. */
  protected readonly accessProject = computed<AccessProject | undefined>(() => {
    const ref = this.ref();
    return ref?.spaceID && this.signedIn()
      ? { spaceID: ref.spaceID, projectId: ref.projectId }
      : undefined;
  });
  /** Reloads the agent access cards with the page's identity and Refresh. */
  protected readonly agentReloadKey = computed(() =>
    JSON.stringify([this.identity(), this.revision()]),
  );
  protected readonly catalog = signal<readonly CatalogChoice[]>([]);
  protected readonly protection = signal<AccessProtectionView | undefined>(
    undefined,
  );
  protected readonly requests = signal<AccessGrantList | undefined>(undefined);
  protected readonly selected = computed(() =>
    this.requests()?.grants.find((item) => item.grant.id === this.grantId()),
  );
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly submitted = signal(false);
  protected readonly scopeKey = accessScopeKey;
  protected readonly scopeLabel = accessScopeLabel;
  protected readonly form = new FormGroup({
    scope: new FormControl('connection', {
      nonNullable: true,
      validators: [Validators.required],
    }),
    reason: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        (control: AbstractControl) =>
          accessTextValidation(control.value, false),
      ],
    }),
    duration: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)],
    }),
  });
  protected readonly note = new FormControl('', {
    nonNullable: true,
    validators: [
      (control: AbstractControl) => accessTextValidation(control.value, true),
    ],
  });
  protected readonly configuration = new FormGroup({
    readPosture: new FormControl<'all' | 'none'>('all', { nonNullable: true }),
    maxReadSeconds: new FormControl(300, {
      nonNullable: true,
      validators: [Validators.min(1)],
    }),
    roles: new FormControl<string[]>([], { nonNullable: true }),
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.tableOwner?.clear());
    const destroy = inject(DestroyRef);
    this.tableForm.valueChanges
      .pipe(takeUntilDestroyed(destroy))
      .subscribe(() => this.tableOwner?.clear());
    destroy.onDestroy(() => {
      this.pageActive.set(false);
      this.cancelPendingControlledAuthorization();
      this.actions.abort();
      this.reads.abort();
      this.refresh.abort();
    });
    // Cancel synchronously, before a pending auth bridge can resolve a token
    // for the replacement principal. An Angular effect alone runs too late.
    merge(
      this.authEvents.pipe(filter(() => !this.controlledMode())),
      this.route.queryParamMap,
      this.route.paramMap,
      ...this.route.pathFromRoot.map((route) => route.paramMap),
    )
      .pipe(takeUntilDestroyed(destroy))
      .subscribe(() => {
        this.cancelPendingControlledAuthorization();
        this.authorizationBusy.set(false);
        this.actions.abort();
        this.reads.abort();
        this.refresh.abort();
        const owner = JSON.stringify([
          this.controlledMode()
            ? this.controlled?.currentIdentity()
            : this.auth()?.user?.uid,
          this.ref(),
          this.connectionId(),
          this.grantId(),
          this.creating(),
          this.priorGrantId(),
        ]);
        if (this.draftOwner() !== owner) {
          this.form.reset({ reason: '', duration: 0, scope: 'connection' });
          this.scopeRestored.set(false);
          this.note.reset('');
          this.configuration.reset({
            readPosture: 'all',
            maxReadSeconds: 300,
            roles: [],
          });
          this.submitted.set(false);
          this.draftOwner.set(owner);
        }
        this.revision.update((value) => value + 1);
      });
    effect(() => {
      if (!this.controlledMode()) return;
      const actor = JSON.stringify([
        this.controlled?.mode(),
        this.controlled?.currentIdentity(),
      ]);
      if (this.draftOwner() !== actor) {
        this.actions.abort();
        this.reads.abort();
        this.refresh.abort();
        this.form.reset({ reason: '', duration: 0, scope: 'connection' });
        this.note.reset('');
        this.configuration.reset({
          readPosture: 'all',
          maxReadSeconds: 300,
          roles: [],
        });
        this.scopeRestored.set(false);
        this.submitted.set(false);
        this.draftOwner.set(actor);
      }
    });
    effect((onCleanup) => {
      const key = this.identity();
      this.tableOwner?.clear();
      this.tableBusy.set(false);
      this.tableError.set('');
      this.revision();
      const ref = this.ref();
      const connection = this.connectionId();
      const controller = new AbortController();
      this.reads = controller;
      const actions = new AbortController();
      this.actions = actions;
      onCleanup(() => {
        controller.abort();
        actions.abort();
      });
      this.catalog.set([]);
      this.protection.set(undefined);
      this.requests.set(undefined);
      this.error.set('');
      this.busy.set(false);
      this.loading.set(false);
      if (ref && this.signedIn()) {
        this.loading.set(true);
        this.pending.run(() =>
          this.load(ref, connection, key, controller.signal),
        );
      }
    });
    effect((onCleanup) => {
      const key = this.identity();
      const view = this.selected();
      const protection = this.protection();
      const connectionId = this.connectionId();
      if (
        this.loading() ||
        this.busy() ||
        !this.signedIn() ||
        !protection ||
        !view ||
        !['requested', 'approved'].includes(view.effectiveState)
      )
        return;
      const scope = this.scope();
      const controller = new AbortController();
      this.refresh = controller;
      // The deadline only schedules a server read. The server alone decides
      // whether the grant has expired, and retains its original expiry.
      const remaining = Date.parse(view.grant.expiresAt) - this.serverNow();
      const delay =
        remaining > 0 ? Math.min(5000, Math.max(250, remaining)) : 5000;
      const timer = setTimeout(() => {
        if (controller.signal.aborted || key !== this.identity()) return;
        void this.pending.run(() =>
          this.refreshRequests(
            scope,
            connectionId,
            protection.connection.id,
            key,
            controller.signal,
          ),
        );
      }, delay);
      onCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    });
  }

  private async refreshRequests(
    scope: AccessProject,
    connectionId: string,
    protectionId: string,
    key: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const requests = await this.api.requests(
        scope,
        connectionId,
        protectionId,
        signal,
      );
      if (signal.aborted || key !== this.identity() || this.busy()) return;
      this.clockReceivedAt = performance.now();
      this.clockServerTime = Date.parse(requests.serverTime);
      this.requests.set(requests);
    } catch (error) {
      if (signal.aborted || key !== this.identity() || this.busy()) return;
      // Remove stale decision capabilities when their current state cannot
      // be checked. The existing Refresh action can retry the full load.
      this.requests.set(undefined);
      this.error.set(accessError(error));
    }
  }

  protected reload(): void {
    this.refresh.abort();
    this.revision.update((value) => value + 1);
  }

  protected chooseConnection(value: unknown): void {
    if (
      typeof value !== 'string' ||
      !this.catalog().some((choice) => choice.id === value)
    )
      return;
    void this.router.navigate([this.listHref()], {
      queryParams: { connectionId: value },
    });
  }

  protected detailHref(view: AccessGrantView): string {
    return projectPageHref(this.ref(), ['access', view.grant.id]);
  }

  protected requestAgainQuery(view: AccessGrantView): Record<string, string> {
    return { ...this.connectionQuery(), priorGrant: view.grant.id };
  }

  protected async configure(): Promise<void> {
    if (this.controlledMode() && !this.pageActive()) return;
    const settings = this.protection();
    const change = this.configuration.getRawValue();
    if (
      this.busy() ||
      this.loading() ||
      !settings?.canConfigure ||
      !['all', 'none'].includes(settings.protection.readPosture) ||
      this.configuration.invalid ||
      !settings.durationChoicesSeconds.includes(change.maxReadSeconds) ||
      change.roles.some((role) => !settings.roleChoices.includes(role))
    )
      return;
    const key = this.identity();
    const signal = this.actions.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.configure(
        this.scope(),
        this.connectionId(),
        {
          expectedRevision: settings.protection.revision,
          readPosture: change.readPosture,
          maxReadSeconds: change.maxReadSeconds,
          allowSelfApproval: false,
          delegations: change.roles.map((roleId) => ({
            roleId,
            permissions: ['data.read'],
            allowSelfApproval: false,
            maxReadSeconds: Math.min(
              change.maxReadSeconds,
              settings.delegations.find(
                (delegation) => delegation.roleId === roleId,
              )?.maxReadSeconds ?? change.maxReadSeconds,
            ),
          })),
        },
        signal,
      );
      if (!signal.aborted && key === this.identity()) this.reload();
    } catch (error) {
      if (!signal.aborted && key === this.identity())
        this.error.set(accessError(error));
    } finally {
      if (!signal.aborted && key === this.identity()) this.busy.set(false);
    }
  }

  protected async submit(): Promise<void> {
    if (this.controlledMode() && !this.pageActive()) return;
    this.submitted.set(true);
    const protection = this.protection();
    const { reason, duration, scope: selection } = this.form.getRawValue();
    if (
      this.busy() ||
      this.loading() ||
      !protection?.canRequest ||
      this.form.invalid ||
      !protection.durationChoicesSeconds.includes(duration)
    )
      return;
    const scope: AccessScope | undefined =
      selection === 'connection'
        ? protection.protection.readPosture === 'exact-v1'
          ? undefined
          : { connection: protection.connection.id, requires: [] }
        : protection.objectScopes?.find(
            (scope) => accessScopeKey(scope) === selection,
          );
    if (!scope) {
      this.error.set('Choose an available access scope before submitting.');
      return;
    }
    const priorGrant = this.priorGrantId();
    if (
      priorGrant &&
      !this.requests()?.grants.some(
        (view) => view.grant.id === priorGrant && view.canRequestAgain,
      )
    ) {
      this.error.set(
        'This earlier request is unavailable. Return to the request list.',
      );
      return;
    }
    const key = this.identity();
    const signal = this.actions.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      const created = await this.api.request(
        this.scope(),
        {
          permissions: ['data.read'],
          scope: structuredClone(scope),
          reason: reason.trim(),
          expiresAt: new Date(this.serverNow() + duration * 1000).toISOString(),
          ...(priorGrant ? { priorGrant } : {}),
        },
        signal,
      );
      if (signal.aborted || key !== this.identity()) return;
      await this.router.navigate([this.detailHref(created)], {
        queryParams: this.connectionQuery(),
        replaceUrl: true,
      });
    } catch (error) {
      if (!signal.aborted && key === this.identity())
        this.error.set(accessError(error));
    } finally {
      if (!signal.aborted && key === this.identity()) this.busy.set(false);
    }
  }

  protected async decide(
    action: 'approve' | 'refuse' | 'revoke',
  ): Promise<void> {
    if (this.controlledMode() && !this.pageActive()) return;
    const view = this.selected();
    if (
      this.busy() ||
      !view ||
      (action === 'revoke' ? !view.canRevoke : !view.canApprove)
    )
      return;
    if (this.note.invalid) {
      this.error.set('Use a note on one line, up to 256 UTF-8 bytes.');
      return;
    }
    const key = this.identity();
    const signal = this.actions.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.decide(
        this.scope(),
        view,
        action,
        this.note.getRawValue().trim(),
        signal,
      );
      if (!signal.aborted && key === this.identity()) this.reload();
    } catch (error) {
      if (!signal.aborted && key === this.identity())
        this.error.set(accessError(error));
    } finally {
      if (!signal.aborted && key === this.identity()) this.busy.set(false);
    }
  }

  private scope(): AccessProject {
    const ref = this.ref();
    if (!ref?.spaceID || !this.signedIn())
      throw new Error('Open access from a signed-in Space project.');
    return { spaceID: ref.spaceID, projectId: ref.projectId };
  }

  private serverNow(): number {
    return this.clockServerTime + performance.now() - this.clockReceivedAt;
  }

  private async load(
    ref: IProjectRef,
    connectionId: string,
    key: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      if (this.controlledMode()) {
        if (!this.controlledAvailable() || !connectionId)
          throw new Error('This controlled connection is unavailable.');
        // The cohort names an explicit connection; no implicit Firebase catalogue read.
        this.catalog.set([{ id: connectionId }]);
      } else {
        const catalog = await firstValueFrom(
          this.projects
            .connectionCatalog<{ connections: CatalogChoice[] }>(ref)
            .pipe(takeUntil(fromEvent(signal, 'abort'))),
        );
        if (signal.aborted || key !== this.identity()) return;
        if (
          !Array.isArray(catalog.connections) ||
          catalog.connections.some(
            (choice) => !isSharedProjectIdentifier(choice.id),
          )
        )
          throw new Error('The connection catalog is unavailable.');
        this.catalog.set(catalog.connections);
        if (this.query().has('connectionId') && !connectionId)
          throw new Error('Choose a valid connection.');
        if (!connectionId) return;
        if (!catalog.connections.some((choice) => choice.id === connectionId))
          throw new Error('This connection is unavailable in this project.');
      }
      const scope = this.scope();
      const protection = await this.api.protection(scope, connectionId, signal);
      if (signal.aborted || key !== this.identity()) return;
      const requests =
        protection.protection.revision === 0
          ? undefined
          : await this.api.requests(
              scope,
              connectionId,
              protection.connection.id,
              signal,
            );
      if (signal.aborted || key !== this.identity()) return;
      this.clockReceivedAt = performance.now();
      this.clockServerTime = Date.parse(
        requests?.serverTime ?? protection.serverTime,
      );
      this.protection.set(protection);
      this.requests.set(requests);
      if (
        protection.protection.readPosture === 'exact-v1' &&
        this.form.controls.scope.value === 'connection'
      )
        this.form.controls.scope.setValue('');
      if (this.creating() && !this.scopeRestored()) {
        const prior = requests?.grants.find(
          (view) => view.grant.id === this.priorGrantId(),
        );
        if (prior?.grant.scope.objects?.length) {
          const key = accessScopeKey(prior.grant.scope);
          this.form.controls.scope.setValue(key);
          if (
            !protection.objectScopes?.some(
              (scope) => accessScopeKey(scope) === key,
            )
          )
            this.error.set(
              'The earlier access scope is unavailable. Choose a scope explicitly.',
            );
        }
        const returningTable = this.tableReturn();
        if (!prior && returningTable) {
          const table = managedTableReturn(returningTable);
          const exact = protection.objectScopes?.find(
            (scope) =>
              scope.objects?.length === 1 &&
              scope.objects[0].namespace === table?.object.schema &&
              scope.objects[0].name === table?.object.name,
          );
          if (exact) this.form.controls.scope.setValue(accessScopeKey(exact));
        }
        this.scopeRestored.set(true);
      }
      if (protection.protection.readPosture !== 'exact-v1')
        this.configuration.setValue({
          readPosture: protection.protection.readPosture,
          maxReadSeconds: protection.maxReadSeconds,
          roles: protection.delegations.map((delegation) => delegation.roleId),
        });
      if (
        !protection.durationChoicesSeconds.includes(
          this.form.controls.duration.value,
        )
      )
        this.form.controls.duration.setValue(
          protection.durationChoicesSeconds.includes(300)
            ? 300
            : (protection.durationChoicesSeconds.at(-1) ?? 0),
        );
    } catch (error) {
      if (!signal.aborted && key === this.identity())
        this.error.set(accessError(error));
    } finally {
      if (!signal.aborted && key === this.identity()) this.loading.set(false);
    }
  }
}

function accessTextValidation(
  value: unknown,
  optional: boolean,
): ValidationErrors | null {
  if (typeof value !== 'string' || /\p{Cc}/u.test(value))
    return { canonicalText: true };
  const text = value.trim();
  if ((!optional && !text) || new TextEncoder().encode(text).length > 256)
    return { canonicalText: true };
  return null;
}

function accessError(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) return 'Sign in again, then refresh this request.';
  if (status === 403)
    return 'You cannot perform this action. Your access may have changed; refresh to check.';
  if (status === 409)
    return 'This request changed. Refresh before making another decision.';
  if (status === 503)
    return 'Access requests are unavailable here. Try again later.';
  return 'Could not complete this access action. Refresh and try again.';
}
