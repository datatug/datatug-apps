import { ellipsisHorizontalOutline } from 'ionicons/icons';
import { hostedIncidentManagementUnavailable, useIncidentManagement } from '../incidents/incident-management';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { BusinessClockChipComponent } from '../source-workspace/business-clock-chip.component';
import { IncidentEmptyStateComponent } from '../incidents/incident-empty-state.component';
import { incidentStarterDraft } from '../incidents/incident-starter-draft';
import { useNativeRunLifetime } from '../evidence/native-run-lifetime';
import { MappedContextInputComponent, MappedInputChoice } from './mapped-context-input.component';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonInput,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonTextarea,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { firstValueFrom, Observable } from 'rxjs';
import { projectPageHref } from '../nav/project-page-href';
import {
  DetectiveClientService,
  detectiveErrorMessage,
  detectiveOperationId,
} from './detective-client.service';
import { useDetectivePageContext } from './detective-page-context';
import {
  HostedIncidentView,
  HostedIncidentAction,
  HostedProjectIncident,
  HostedProjectIncidents,
} from './hosted-linkage.models';
import { HostedIncidentConversationComponent } from './hosted-incident-conversation.component';
import { DetectiveCase, DetectiveState, DetectiveInputValue } from './models';

/** A private, hosted Incident workflow. Agent incident pages keep their own route family. */
@Component({
  selector: 'sneat-datatug-hosted-incidents-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageContentComponent,
    BusinessClockChipComponent,
    RouterLink,
    IncidentEmptyStateComponent,
    HostedIncidentConversationComponent,
    MappedContextInputComponent,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonInput,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonMenuButton,
    IonSelect,
    IonSelectOption,
    IonSpinner,
    IonTextarea,
    IonTitle,
    IonToolbar,
  ],
  styles: `.incident-manage-action { min-width: 44px; min-height: 44px; margin-inline: 4px; }`,
  template: `
    <ion-header>
      <ion-toolbar color="light">
        <ion-buttons slot="start">
          <ion-menu-button />
          <ion-back-button [defaultHref]="listHref()" />
        </ion-buttons>
        <ion-title>Incidents<sneat-datatug-business-clock /></ion-title>
        @if (mode() === 'detail') { @if (incident(); as item) {
          <ion-buttons slot="end"><ion-button class="incident-manage-action" fill="clear" color="medium" aria-label="Manage Incident" title="Manage Incident" [disabled]="!incidentManagement.canManage(item)" (click)="manageIncident(item)"><ion-icon slot="icon-only" [icon]="manageIcon" /></ion-button></ion-buttons>
        } }
        @if (mode() === 'list' && canWrite() && incidents()?.length && !loading() && !loadError() && !scopeLoading() && !scopeError()) {
          <ion-buttons slot="end">
            <ion-button fill="solid" color="primary" [routerLink]="newHref()" [queryParams]="{type: 'incident', environment: environment()}">Create Incident</ion-button>
          </ion-buttons>
        }
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <main class="detective-page">
        <sneat-datatug-page-content>
        @if (scope.unsupported() || scope.context()?.kind === 'agent') {
          <p role="status">Hosted Incidents need a private Space project.</p>
        } @else if (!scope.context()) {
          <p role="status">Connecting to your project…</p>
        } @else {
          @if (scopeError()) {
            <p role="alert">{{ scopeError() }}</p>
            <ion-button (click)="reloadScope()">Retry</ion-button>
            <ion-button fill="clear" [routerLink]="listHref()">Open Incidents list</ion-button>
          } @else if (scopeLoading()) {
            <p role="status"><ion-spinner name="dots" /> Loading project environments…</p>
          } @else {
            <ion-item>
              <ion-label>Environment</ion-label>
              <ion-select aria-label="Incident environment" [value]="environment()" [disabled]="busy() || conversationBusy()"
                (ionChange)="selectEnvironment($event.detail.value)">
                @for (name of environments(); track name) {
                  <ion-select-option [value]="name">{{ name }}</ion-select-option>
                }
              </ion-select>
            </ion-item>
            @if (mode() === 'list') {
              @if (!canWrite()) {
                <p role="status">You can view Incidents in this project, but cannot create them.</p>
              }
              @if (loading()) {
                <p role="status"><ion-spinner name="dots" /> Loading Incidents…</p>
              } @else if (loadError()) {
                <p role="alert">{{ loadError() }}</p>
                <ion-button (click)="retryLoad()">Retry</ion-button>
              } @else if (incidents(); as items) {
                @if (items.length) {
                  <ion-list aria-label="Project Incidents">
                    @for (item of items; track item.ref.storeId + '/' + item.ref.incidentId) {
                      <ion-item>
                        <ion-label><h2><a [routerLink]="detailHref(item)" [queryParams]="environmentQuery()">{{ item.ref.incidentId }} — {{ item.title }}</a></h2><p>{{ item.status }}</p></ion-label>
                        <ion-buttons slot="end"><ion-button class="incident-manage-action" fill="clear" color="medium" aria-label="Manage Incident" title="Manage Incident" [disabled]="!incidentManagement.canManage(item)" (click)="manageIncident(item)"><ion-icon slot="icon-only" [icon]="manageIcon" /></ion-button></ion-buttons>
                      </ion-item>
                    }
                  </ion-list>
                } @else {
                  <sneat-datatug-incident-empty-state [createLink]="newHref()" [queryParams]="{type: 'incident', environment: environment()}" [canCreate]="canWrite()" />
                }
              }
            } @else if (mode() === 'new') {
              <h1>{{ isTestDraft() ? 'Try a test incident' : 'New Incident' }}</h1>
              @if (isTestDraft()) {
                <p role="status">This is an editable example. Change the title and description below. Choosing Create incident saves a real incident in this private project and environment.</p>
              } @else {
                <p>Record the problem now. A Detective Case can be started later.</p>
              }
              <ion-item>
                <ion-label position="stacked">Title</ion-label>
                <ion-input aria-label="Incident title" [value]="title()"
                  (ionInput)="title.set($event.detail.value || '')" />
              </ion-item>
              <ion-item>
                <ion-label position="stacked">Description</ion-label>
                <ion-textarea aria-label="Incident description" [value]="description()"
                  (ionInput)="description.set($event.detail.value || '')" />
              </ion-item>
              <p>Optionally add context using fields mapped in this project and environment.</p>
              <ion-button fill="outline" (click)="loadMappedInputs()" [disabled]="busy() || !canWrite() || !environment()">Choose mapped incident inputs</ion-button>
              @if (mappedError()) { <p role="alert">{{mappedError()}}</p> }
              <sneat-datatug-mapped-context-input [choices]="mappedChoices()" [disabled]="busy()" (valuesChanged)="setMappedInputs($event)" />
              @if (!canWrite()) {
                <p role="status">You can view Incidents in this project, but cannot create them.</p>
              }
              @if (saveError()) { <p role="alert">{{ saveError() }}</p> }
              <!-- Same submit shape as the local Report an incident page: one solid
                   full-width primary right under the last field, Cancel clear. -->
              @if (savedIncident(); as saved) {
                <p role="status">Incident saved. Open its detail to continue.</p>
                <ion-button expand="block" fill="solid" color="primary" (click)="openSavedIncident()">Open saved Incident</ion-button>
              } @else {
              <ion-button expand="block" fill="solid" color="primary" (click)="create()" [disabled]="!canWrite() || busy() || !title().trim() || !environment()">
                @if (busy()) { <ion-spinner slot="start" name="dots" /> }
                Create incident
              </ion-button>
              }
              <ion-button expand="block" fill="clear" [routerLink]="listHref()" (click)="cancelDraft()"
                [disabled]="busy()" [queryParams]="environmentQuery()">Cancel</ion-button>
            } @else {
              @if (loading()) {
                <p role="status"><ion-spinner name="dots" /> Loading Incident…</p>
              } @else if (loadError()) {
                <p role="alert">{{ loadError() }}</p>
                <ion-button (click)="retryLoad()">Retry</ion-button>
              } @else if (incident(); as item) {
                <h1>{{ item.ref.incidentId }} — {{ item.title }}</h1>
                <p>{{ item.status }}</p>
                @if (item.workItemId) { <ion-button fill="outline" [routerLink]="workHref(item)">Open work item</ion-button> }
                @if (item.description) { <p>{{ item.description }}</p> }
                @if (scope.context(); as context) {
                  @if (context.kind === 'cloud') {
                    <sneat-datatug-hosted-incident-conversation [context]="context" [environment]="environment()"
                      [parentBusy]="busy()" (mutationBusy)="conversationBusy.set($event)"
                      [incidentRef]="item.ref" [canWrite]="canWrite()" [checks]="state()?.checks || []"
                      (incidentUpdated)="updateConversationIncident($event)" />
                  }
                }
                <h2>Investigation</h2>
                @if (linkedCases().length) {
                  <ion-list aria-label="Linked Detective Cases">
                    @for (linked of linkedCases(); track linked.id) {
                      <ion-item button detail [routerLink]="caseHref(linked.id)">
                        <ion-label><h3>{{ linked.title }}</h3><p>Detective Case {{ linked.id }}</p></ion-label>
                      </ion-item>
                    }
                  </ion-list>
                } @else {
                  <p>No Detective Case has been started for this Incident.</p>
                }
                @if (saveError()) { <p role="alert">{{ saveError() }}</p> }
                @if (!canWrite()) {
                  <p role="status">You can view this Incident, but cannot start a Detective Case in this project.</p>
                }
                @if (savedCase(); as saved) {
                  <p role="status">Detective Case {{ saved.id }} saved for this Incident.</p>
                  <ion-button (click)="openSavedCase()">Open saved Detective Case</ion-button>
                } @else {
                <ion-button (click)="startCase()" [disabled]="!canWrite() || busy() || conversationBusy()">
                  @if (busy()) { <ion-spinner slot="start" name="dots" /> }
                  Investigate in a Detective Case
                </ion-button>
                }
                <ion-button fill="clear" [routerLink]="listHref()"
                  [queryParams]="environmentQuery()">Back to Incidents</ion-button>
              }
            }
          }
        }
        </sneat-datatug-page-content>
      </main>
    </ion-content>
  `,
  styleUrl: './detective-pages.scss',
})
export class HostedIncidentsPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly manageIcon = ellipsisHorizontalOutline;
  private readonly destroyRef = inject(DestroyRef);
  private readonly client = inject(DetectiveClientService);
  protected readonly scope = useDetectivePageContext();
  private readonly routeData = toSignal(this.route.data, { initialValue: this.route.snapshot.data });
  private readonly routeParams = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly routeQuery = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  protected readonly mode = computed(() => this.routeData()['incidentMode'] as 'list' | 'new' | 'detail');
  protected readonly environments = signal<string[]>([]);
  protected readonly environment = signal('');
  protected readonly scopeLoading = signal(false);
  protected readonly scopeError = signal('');
  protected readonly loading = signal(false);
  protected readonly loadError = signal('');
  protected readonly incidents = signal<HostedIncidentView[] | undefined>(undefined);
  protected readonly incident = signal<HostedIncidentView | undefined>(undefined);
  protected readonly state = signal<DetectiveState | undefined>(undefined);
  protected readonly canWrite = computed(() => this.state()?.capabilities?.canWrite === true);
  protected readonly linkedCases = computed(() => {
    const item = this.incident();
    const ref = item && `${item.ref.storeId}/${item.ref.incidentId}`;
    return ref ? (this.state()?.cases || []).filter((entry) => entry.incidentRefs.includes(ref)) : [];
  });
  protected readonly isTestDraft = computed(() => this.routeQuery().get('draft') === 'test');
  protected readonly title = signal('');
  protected readonly description = signal('');
  private readonly seedTestDraft = effect(() => {
    const isTest = this.isTestDraft();
    if (isTest) untracked(() => this.seedEmptyTestDraft());
  });
  private seedEmptyTestDraft(): void {
    if (this.isTestDraft() && !this.title() && !this.description()) {
      this.title.set(incidentStarterDraft.title);
      this.description.set(incidentStarterDraft.description);
    }
  }
  protected cancelDraft(): void {
    if (this.busy()) return;
    this.title.set('');
    this.description.set('');
    this.clearMappedInputs();
    this.pendingCreate = undefined;
    this.savedIncident.set(undefined);
    this.saveError.set('');
  }
  private readonly mutationLifetime = useNativeRunLifetime();
  private readonly contextApi = inject(SessionContextApiService);
  private mappedLifetime = new AbortController();
  constructor() {
    this.scope.scopeChanges$.pipe(takeUntilDestroyed()).subscribe(() => this.clearMappedInputs());
    this.route.paramMap.pipe(takeUntilDestroyed()).subscribe(() => this.mutationLifetime.invalidate());
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(() => this.mutationLifetime.invalidate());
    this.destroyRef.onDestroy(() => this.mappedLifetime.abort());
  }
  private clearMappedInputs(): void {
    this.mappedLifetime.abort(); this.mappedLifetime = new AbortController();
    this.mappedHeld.set(undefined); this.mappedValues.set(undefined); this.mappedError.set('');
  }

  private readonly mappedHeld = signal<
    { key: string; choices: readonly MappedInputChoice[] } | undefined
  >(undefined);
  private readonly mappedValues = signal<
    | { key: string; values: Readonly<Record<string, DetectiveInputValue>> }
    | undefined
  >(undefined);
  private readonly mappedKey = computed(() =>
    JSON.stringify([this.scope.identity(), this.environment()]),
  );
  protected readonly mappedChoices = computed(() =>
    this.mappedHeld()?.key === this.mappedKey()
      ? (this.mappedHeld()?.choices ?? [])
      : [],
  );
  protected readonly mappedError = signal('');
  protected setMappedInputs(
    values: Readonly<Record<string, DetectiveInputValue>>,
  ) {
    this.mappedValues.set({ key: this.mappedKey(), values });
  }
  protected async loadMappedInputs(): Promise<void> {
    const ref = this.scope.ref(),
      key = this.mappedKey();
    if (!ref || !this.canWrite() || !this.environment()) return;
    this.clearMappedInputs();
    const signal = this.mappedLifetime.signal;
    try {
      const capabilities = await this.contextApi.capabilities(ref, signal);
      if (signal.aborted || key !== this.mappedKey() || this.destroyRef.destroyed) return;
      if (capabilities.actorId !== this.scope.context()?.principal) throw new Error('Mapped inputs are not available for this signed-in actor.');
      this.mappedHeld.set({
        key,
        choices: (capabilities.subjects ?? []).filter(
          (item) => item.scope.environmentId === this.environment(),
        ),
      });
    } catch (error) {
      if (!signal.aborted && key === this.mappedKey() && !this.destroyRef.destroyed)
        this.mappedError.set(detectiveErrorMessage(error, true));
    }
  }

  protected readonly conversationBusy = signal(false);
  protected readonly busy = signal(false);
  protected readonly saveError = signal('');
  protected readonly savedIncident = signal<{ href: string; environment: string } | undefined>(undefined);
  protected readonly savedCase = signal<{ id: string; href: string } | undefined>(undefined);
  private readonly reloadKey = signal(0);
  private readonly scopeKey = signal(0);
  private pendingCreate?: { key: string; operationId: string };
  private pendingCaseDraft?: { key: string; draft: { id: string; title: string; operationId: string } };
  private activeRecordIdentity?: string;
  protected readonly incidentManagement = useIncidentManagement(
    () => this.scope.ref(),
    () => [this.scope.context(), this.routeData(), this.routeParams().get('incidentStoreId'), this.routeParams().get('incidentId'), this.routeQuery().keys.map(key => [key, this.routeQuery().getAll(key)]), this.environment()],
    () => this.scope.context()?.kind === 'cloud' && this.mode() !== 'new' && !this.scopeLoading() && !this.scopeError() && !this.loading() && !this.loadError() && !this.busy() && !this.conversationBusy(),
    () => this.environment(), hostedIncidentManagementUnavailable,
  );
  protected async manageIncident(item: HostedIncidentView): Promise<void> {
    try { await this.incidentManagement.manage(item); }
    catch { if (!this.destroyRef.destroyed) this.saveError.set('Incident management could not be opened. Try again.'); }
  }
  protected workHref(item: HostedIncidentView): string { return projectPageHref(this.scope.ref(), ['work', item.workItemId || '']); }


  private readonly loadScope = effect((onCleanup) => {
    this.scopeKey();
    const context = this.scope.context();
    const identity = this.scope.identity();
    const requested = this.routeQuery().get('environment');
    if (!context || context.kind !== 'cloud' || !identity) return;
    let cancelled = false;
    this.environment.set('');
    this.state.set(undefined);
    this.environments.set([]);
    this.scopeLoading.set(true);
    this.scopeError.set('');
    firstValueFrom(this.client.state(context)).then((state) => {
      if (cancelled) return;
      this.state.set(state);
      const environments = state.environments || [];
      this.environments.set(environments);
      if (requested && !environments.includes(requested)) {
        this.scopeError.set(`Environment ${requested} is unavailable in this project. Open the Incidents list and choose an available environment.`);
      } else {
        this.environment.set(requested || environments[0] || '');
      }
      if (!environments.length) this.scopeError.set('This project has no Incident environment.');
    }).catch((error) => {
      if (!cancelled) this.scopeError.set(detectiveErrorMessage(error, true));
    }).finally(() => { if (!cancelled) this.scopeLoading.set(false); });
    onCleanup(() => { cancelled = true; });
  });

  private readonly loadRecord = effect((onCleanup) => {
    this.reloadKey();
    const context = this.scope.context();
    const environment = this.environment();
    const mode = this.mode();
    const incidentId = this.routeParams().get('incidentId');
    const incidentStoreId = this.routeParams().get('incidentStoreId');
    const recordIdentity = JSON.stringify([this.scope.identity(), mode, environment, incidentStoreId, incidentId]);
    if (recordIdentity !== this.activeRecordIdentity) {
      this.activeRecordIdentity = recordIdentity;
      this.incident.set(undefined);
      this.incidents.set(undefined);
      this.savedCase.set(undefined);
      this.savedIncident.set(undefined);
      this.pendingCreate = undefined;
      this.pendingCaseDraft = undefined;
    }
    if (!context || context.kind !== 'cloud' || !environment || mode === 'new') return;
    let cancelled = false;
    const managementKey = this.incidentManagement.identity();
    this.loading.set(true);
    this.loadError.set('');
    const request: Observable<HostedProjectIncidents | HostedProjectIncident> = mode === 'list'
      ? this.client.projectIncidents(context, environment)
      : this.client.projectIncident(context, environment, `${incidentStoreId || ''}/${incidentId || ''}`);
    firstValueFrom(request).then((response) => {
      if (cancelled) return;
      if ('incidents' in response) {
        this.incidents.set(response.incidents);
        this.incidentManagement.acceptLoad(managementKey, response.incidents);
      } else {
        this.incident.set(response.incident);
        if (response.incident.ref.storeId === incidentStoreId && response.incident.ref.incidentId === incidentId)
          this.incidentManagement.acceptLoad(managementKey, [response.incident]);
      }
    }).catch((error) => {
      if (!cancelled) this.loadError.set(detectiveErrorMessage(error, true));
    }).finally(() => { if (!cancelled) this.loading.set(false); });
    onCleanup(() => { cancelled = true; });
  });

  protected updateConversationIncident(item: HostedIncidentView): void {
    const current = this.incident();
    if (current && item.ref.storeId === current.ref.storeId && item.ref.incidentId === current.ref.incidentId && item.lastSeq >= current.lastSeq) {
      this.incidentManagement.replace(current, item);
      this.incident.set(item);
    }
  }

  protected listHref(): string { return projectPageHref(this.scope.ref(), 'incidents'); }
  protected newHref(): string { return projectPageHref(this.scope.ref(), 'work/new'); }
  protected detailHref(item: HostedIncidentView): string {
    return projectPageHref(this.scope.ref(), ['incidents', item.ref.storeId, item.ref.incidentId]);
  }
  protected caseHref(id: string): string {
    return projectPageHref(this.scope.ref(), ['detective', id]);
  }
  protected environmentQuery() { return { environment: this.environment() }; }
  protected selectEnvironment(value: string): void {
    if (this.busy() || this.conversationBusy() || !this.environments().includes(value)) return;
    this.clearMappedInputs();
    this.environment.set(value);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        environment: value,
        ...(this.mode() === 'new' && this.isTestDraft() ? { draft: 'test' } : {}),
      },
      replaceUrl: true,
    });
  }
  protected retryLoad(): void { this.reloadKey.update((key) => key + 1); }
  protected reloadScope(): void { this.scopeKey.update((key) => key + 1); }
  ionViewWillEnter(): void { this.seedEmptyTestDraft(); this.reloadScope(); }

  protected async create(): Promise<void> {
    const context = this.scope.context();
    const title = this.title().trim();
    const environment = this.environment();
    if (!context || context.kind !== 'cloud' || !this.canWrite() || !title || !environment || this.busy() || this.savedIncident()) return;
    const identity = this.scope.identity();
    const projectRef = this.scope.ref();
    this.busy.set(true);
    this.saveError.set('');
    try {
      if (!projectRef) return;
      const lifetime = this.mutationLifetime.capture(projectRef, context.principal);
      const mapped =
        this.mappedValues()?.key === this.mappedKey()
          ? this.mappedValues()?.values
          : {};
      const inputs = mapped ?? {};
      const action: HostedIncidentAction = {
        type: 'create',
        title,
        description: this.description().trim(),
        environment,
        ...(Object.keys(inputs).length ? { context: inputs } : {}),
      };
      // Keep an ambiguous create's server operation ID across a page reload. The key is a
      // digest of the exact request and authenticated scope; no Incident text is stored.
      const retryKey = await this.retryKey('incident-create', identity, action);
      let operationId = this.pendingCreate?.key === retryKey
        ? this.pendingCreate.operationId : detectiveOperationId();
      try {
        const pending = sessionStorage.getItem(retryKey);
        if (pending?.startsWith('operation-')) operationId = pending;
        else sessionStorage.setItem(retryKey, operationId);
      } catch { /* Session storage can be disabled; in-memory retries still work. */ }
      this.pendingCreate = { key: retryKey, operationId };
      if (this.destroyRef.destroyed || this.scope.identity() !== identity || this.environment() !== environment) return;
      const result = await firstValueFrom(this.client.incidentAction(context, action, operationId, lifetime.signal));
      const item = result.incident;
      if (!item?.ref?.incidentId || !item.ref.storeId)
        throw new Error('The server did not return a hosted Incident reference.');
      try {
        if (sessionStorage.getItem(retryKey) === operationId) sessionStorage.removeItem(retryKey);
      } catch { /* Storage availability does not change a confirmed server response. */ }
      if (this.pendingCreate?.key === retryKey) this.pendingCreate = undefined;
      if (this.destroyRef.destroyed) return;
      const href = projectPageHref(projectRef, ['incidents', item.ref.storeId, item.ref.incidentId]);
      this.savedIncident.set({ href, environment });
      if (this.scope.identity() !== identity || this.environment() !== environment) {
        this.saveError.set('Incident saved in the earlier project or environment. Open the saved Incident to continue.');
        return;
      }
      await this.openSavedIncident();
    } catch (error) {
      if (!this.destroyRef.destroyed) this.saveError.set(detectiveErrorMessage(error, true));
    } finally { this.busy.set(false); }
  }

  protected async openSavedIncident(): Promise<void> {
    const saved = this.savedIncident();
    if (!saved) return;
    try {
      if (!await this.router.navigate([saved.href], {
        queryParams: { environment: saved.environment }, replaceUrl: true,
      })) this.saveError.set('Incident saved, but navigation did not complete. Open the saved Incident to retry.');
    } catch {
      this.saveError.set('Incident saved, but navigation did not complete. Open the saved Incident to retry.');
    }
  }

  protected async startCase(): Promise<void> {
    const context = this.scope.context();
    const item = this.incident();
    if (item?.workItemId && context?.kind === 'cloud') {
      await this.router.navigate([projectPageHref(this.scope.ref(), ['work', 'new'])], {queryParams: {type: 'case', parent: item.workItemId}});
      return;
    }
    const environment = this.environment();
    if (!context || context.kind !== 'cloud' || !this.canWrite() || !item || !environment || this.busy() || this.conversationBusy() || this.loading() || this.loadError() || this.savedCase()) return;
    if (`${item.ref.storeId}/${item.ref.incidentId}` !== `${this.routeParams().get('incidentStoreId')}/${this.routeParams().get('incidentId')}`) return;
    const identity = this.scope.identity();
    const projectRef = this.scope.ref();
    const incidentRef = `${item.ref.storeId}/${item.ref.incidentId}`;
    this.busy.set(true);
    this.saveError.set('');
    try {
      if (!projectRef) return;
      const lifetime = this.mutationLifetime.capture(projectRef, context.principal);
      const retryKey = await this.retryKey('incident-start-case', identity, [environment, incidentRef]);
      let draft: { id: string; title: string; operationId: string } | undefined;
      try {
        const stored = sessionStorage.getItem(retryKey);
        if (stored) {
          const parsed: unknown = JSON.parse(stored);
          if (this.isCaseRetryDraft(parsed)) draft = parsed;
        }
      } catch { /* Session storage can be disabled or contain an invalid prior value. */ }
      draft ??= this.pendingCaseDraft?.key === retryKey ? this.pendingCaseDraft.draft : undefined;
      draft ??= {
        id: `incident-${crypto.randomUUID()}`,
        title: `Investigate ${item.title}`,
        operationId: detectiveOperationId(),
      };
      this.pendingCaseDraft = { key: retryKey, draft };
      try { sessionStorage.setItem(retryKey, JSON.stringify(draft)); } catch { /* In-memory retries remain available. */ }
      if (this.destroyRef.destroyed || this.scope.identity() !== identity || this.environment() !== environment) return;
      const newCase: DetectiveCase = {
        id: draft.id, title: draft.title, status: 'active', version: 0,
        context: {}, incidentRefs: [], scenarioRefs: [], runRefs: [],
        evidence: [], findings: [], timeline: [],
      };
      const response = await firstValueFrom(this.client.incidentAction(context, {
        type: 'start-case', incidentRef,
        environment, case: newCase, ifMatch: 0,
      }, draft.operationId, lifetime.signal));
      if (!response.case?.id) throw new Error('The server did not return the new Detective Case.');
      try {
        if (sessionStorage.getItem(retryKey) === JSON.stringify(draft)) sessionStorage.removeItem(retryKey);
      } catch { /* Storage availability does not change a confirmed server response. */ }
      if (this.pendingCaseDraft?.key === retryKey) this.pendingCaseDraft = undefined;
      if (this.destroyRef.destroyed) return;
      this.savedCase.set({ id: response.case.id, href: projectPageHref(projectRef, ['detective', response.case.id]) });
      if (this.scope.identity() !== identity || this.environment() !== environment) {
        this.saveError.set('Detective Case saved in the earlier project or environment. Open the saved Case to continue.');
        return;
      }
      await this.openSavedCase();
    } catch (error) {
      if (!this.destroyRef.destroyed) this.saveError.set(detectiveErrorMessage(error, true));
    } finally { this.busy.set(false); }
  }

  protected async openSavedCase(): Promise<void> {
    const saved = this.savedCase();
    if (!saved) return;
    try {
      if (!await this.router.navigateByUrl(saved.href))
        this.saveError.set('Detective Case saved, but navigation did not complete. Open the saved Case to retry.');
    } catch {
      this.saveError.set('Detective Case saved, but navigation did not complete. Open the saved Case to retry.');
    }
  }

  private async retryKey(kind: string, identity: string | undefined, payload: unknown): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([identity, payload])));
    return `datatug:${kind}:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
  }

  private isCaseRetryDraft(value: unknown): value is { id: string; title: string; operationId: string } {
    if (!value || typeof value !== 'object') return false;
    const draft = value as Record<string, unknown>;
    return typeof draft['id'] === 'string' && draft['id'].startsWith('incident-')
      && typeof draft['title'] === 'string' && draft['title'].startsWith('Investigate ')
      && typeof draft['operationId'] === 'string' && draft['operationId'].startsWith('operation-');
  }
}
