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
import { toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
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
import { combineLatest, firstValueFrom, fromEvent, map, takeUntil } from 'rxjs';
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
} from './data-access.models';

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
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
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
  private readonly projects = inject(ProjectQueryApiService);
  private readonly pending = inject(PendingTasks);
  private readonly auth = toSignal(inject(SneatAuthStateService).authState);
  private readonly parameters = toSignal(
    combineLatest(this.route.pathFromRoot.map((route) => route.paramMap)).pipe(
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
  private readonly lifetime = new AbortController();
  private clockReceivedAt = 0;
  private clockServerTime = 0;

  protected readonly signedIn = computed(
    () =>
      this.auth()?.status === 'authenticated' &&
      !!this.auth()?.user?.uid &&
      this.auth()?.user?.isAnonymous !== true,
  );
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
  protected readonly connectionQuery = computed(() => ({
    connectionId: this.connectionId(),
  }));
  private readonly identity = computed(() =>
    JSON.stringify([
      this.auth()?.user?.uid,
      this.ref(),
      this.connectionId(),
      this.grantId(),
      this.priorGrantId(),
      this.creating(),
    ]),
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
  protected readonly form = new FormGroup({
    reason: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(2000),
        Validators.pattern(/\S/),
      ],
    }),
    duration: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(1)],
    }),
  });
  protected readonly note = new FormControl('', {
    nonNullable: true,
    validators: [Validators.maxLength(2000)],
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
    inject(DestroyRef).onDestroy(() => this.lifetime.abort());
    effect((onCleanup) => {
      const key = this.identity();
      this.revision();
      const ref = this.ref();
      const connection = this.connectionId();
      const controller = new AbortController();
      onCleanup(() => controller.abort());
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
  }

  protected reload(): void {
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
    return { connectionId: this.connectionId(), priorGrant: view.grant.id };
  }

  protected async configure(): Promise<void> {
    const settings = this.protection();
    const change = this.configuration.getRawValue();
    if (
      this.busy() ||
      this.loading() ||
      !settings?.canConfigure ||
      this.configuration.invalid ||
      !settings.durationChoicesSeconds.includes(change.maxReadSeconds) ||
      change.roles.some((role) => !settings.roleChoices.includes(role))
    )
      return;
    const key = this.identity();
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
        this.lifetime.signal,
      );
      if (key === this.identity()) this.reload();
    } catch (error) {
      if (key === this.identity()) this.error.set(accessError(error));
    } finally {
      if (key === this.identity()) this.busy.set(false);
    }
  }

  protected async submit(): Promise<void> {
    this.submitted.set(true);
    const protection = this.protection();
    const { reason, duration } = this.form.getRawValue();
    if (
      this.busy() ||
      this.loading() ||
      !protection?.canRequest ||
      this.form.invalid ||
      !protection.durationChoicesSeconds.includes(duration)
    )
      return;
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
    this.busy.set(true);
    this.error.set('');
    try {
      const created = await this.api.request(
        this.scope(),
        {
          permissions: ['data.read'],
          scope: { connection: protection.connection.id, requires: [] },
          reason: reason.trim(),
          expiresAt: new Date(this.serverNow() + duration * 1000).toISOString(),
          ...(priorGrant ? { priorGrant } : {}),
        },
        this.lifetime.signal,
      );
      if (key !== this.identity()) return;
      await this.router.navigate([this.detailHref(created)], {
        queryParams: this.connectionQuery(),
        replaceUrl: true,
      });
    } catch (error) {
      if (key === this.identity()) this.error.set(accessError(error));
    } finally {
      if (key === this.identity()) this.busy.set(false);
    }
  }

  protected async decide(
    action: 'approve' | 'refuse' | 'revoke',
  ): Promise<void> {
    const view = this.selected();
    if (
      this.busy() ||
      !view ||
      this.note.invalid ||
      (action === 'revoke' ? !view.canRevoke : !view.canApprove)
    )
      return;
    const key = this.identity();
    this.busy.set(true);
    this.error.set('');
    try {
      await this.api.decide(
        this.scope(),
        view,
        action,
        this.note.getRawValue().trim(),
        this.lifetime.signal,
      );
      if (key === this.identity()) this.reload();
    } catch (error) {
      if (key === this.identity()) this.error.set(accessError(error));
    } finally {
      if (key === this.identity()) this.busy.set(false);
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
