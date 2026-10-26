import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type FactLayer,
  InvestigationContextService,
} from '@sneat/datatug-semantic';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { routingParamStoreId } from '../../../core/datatug-routing-params';
import { IncidentClientService } from '../../../incidents/incident-client.service';
import {
  useIncidentPageReads,
  type IncidentReadAdmission,
} from '../../../incidents/incident-page-reads';
import { incidentContextQueryParams } from '../../../incidents/incident-route-context';
import {
  incidentPageCommands,
  incidentPageQueryParams,
  incidentProjectRefFromUrl,
} from '../../../incidents/incident-navigation';
import {
  equalProjectRef,
  type IProjectRef,
} from '../../../core/project-context';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../../../services/repo/github/github-user-token';
import {
  IncidentFactView,
  AppendIncidentEventRequest,
  IncidentRequestContext,
} from '../../../incidents/models';
import { IncidentReadPanelsComponent } from './incident-read-panels.component';
import { agentBaseUrl } from '../../../services/repo/agent-url';
import { projectPageHref } from '../../../nav/project-page-href';
import { ProductActivityService } from '../../../services/product-activity.service';
import { activityProjectFromRef } from '../../../services/product-activity-projection';
import { SneatAuthStateService } from '@sneat/auth-core';
import { resolveIncidentRouteScope } from '../../../incidents/incident-route-context';

/**
 * The incident detail page. Its route (`incidents/:storeId/:incidentId`)
 * embeds the full {@link IncidentDetail}-identifying `IncidentRef` — the
 * store id and the incident id — rather than relying on ambient nav context,
 * so a link produced under one product profile opens the identical page
 * under another (hub `product-profiles` REQ:no-profile-private-data,
 * AC:deep-link-works-in-other-profile: "no 404, no redirect to a profile
 * home, and no capability missing from the page").
 *
 * The route IncidentRef remains authoritative on refresh. Project/environment
 * request scope is URL-carried alongside it, while the current
 * securityContextId is always read from AgentContextService at request time.
 */
@Component({
  selector: 'sneat-datatug-incident-detail',
  templateUrl: './incident-detail-page.component.html',
  imports: [
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonButton,
    IonMenuButton,
    IonTitle,
    IonContent,
    IonCard,
    IonCardContent,
    IonList,
    IonItem,
    IonLabel,
    IonNote,
    IncidentReadPanelsComponent,
  ],
})
export class IncidentDetailPageComponent {
  private readonly router = inject(Router);
  private readonly investigationContext = inject(InvestigationContextService);
  private readonly incidentClient = inject(IncidentClientService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly productActivity = inject(ProductActivityService);
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  /**
   * A publication-only fence, not an auth owner: a same-UID credential
   * replacement invalidates work started before it.
   */
  private readonly credentialGeneration = signal(0);
  /** The exact native read origin captured before dispatch, plus its authority/visit. */
  private readonly readAdmission = signal<
    | {
        readonly admission: IncidentReadAdmission;
        readonly credentialGeneration: number;
        readonly visit: number;
      }
    | undefined
  >(undefined);
  /** The same origin, only once its matching result settled in this live visit. */
  private readonly settledRead = signal<
    | {
        readonly admission: IncidentReadAdmission;
        readonly credentialGeneration: number;
        readonly visit: number;
      }
    | undefined
  >(undefined);
  private lastPublishedVisitKey: string | undefined;
  private readonly publicationVisit = signal(0);
  private readonly publicationVisible = signal(true);
  private enteredOnce = false;
  protected readonly contextMutationError = signal<string | undefined>(
    undefined,
  );
  protected readonly contextMutationInFlight = signal<string | undefined>(
    undefined,
  );
  private readonly pendingContextMutations = new Map<
    string,
    AppendIncidentEventRequest
  >();
  private readonly page = useIncidentPageReads({
    onTargetChange: () => {
      this.readAdmission.set(undefined);
      this.settledRead.set(undefined);
      this.lastPublishedVisitKey = undefined;
      this.contextMutationInFlight.set(undefined);
      this.contextMutationError.set(undefined);
      this.pendingContextMutations.clear();
    },
    onReadStart: (admission) => {
      // This callback runs inside the native read effect: reading the host's
      // visit/credential signals here would make that read react to them, so
      // capture their values untracked.
      const start = untracked(() => ({
        admission,
        credentialGeneration: this.credentialGeneration(),
        visit: this.publicationVisit(),
      }));
      this.readAdmission.set(start);
      this.settledRead.set(undefined);
      this.lastPublishedVisitKey = undefined;
    },
    onReadSettled: (admission, result) => {
      const start = this.readAdmission();
      if (!start || start.admission.readId !== admission.readId) return;
      if (
        result.kind !== 'ok' ||
        !this.publicationVisible() ||
        this.destroyRef.destroyed ||
        this.credentialGeneration() !== start.credentialGeneration ||
        this.publicationVisit() !== start.visit
      ) {
        // A read that was pending when the page was left, or whose authority
        // changed, is never admitted afterwards; a re-entry does not revive it.
        this.settledRead.set(undefined);
        return;
      }
      this.settledRead.set(start);
    },
  });
  private readonly routeParams = this.page.routeParams;
  protected readonly incidentId = this.page.incidentId;
  protected readonly requestContext = this.page.requestContext;
  protected readonly incident = this.page.incident;
  protected readonly events = this.page.events;
  protected readonly isLoading = this.page.isLoading;
  protected readonly isTimelineLoading = this.page.isTimelineLoading;
  protected readonly unavailableMessage = this.page.unavailableMessage;
  protected readonly timelineMessage = this.page.timelineMessage;
  protected readonly statusSentences = this.page.statusSentences;
  protected readonly hypotheses = this.page.hypotheses;
  protected readonly evidence = this.page.evidence;
  protected readonly participants = this.page.participants;
  protected readonly projects = this.page.projects;

  constructor() {
    const invalidateCredential = (): void => {
      // Firebase authState does not announce a same-UID token replacement,
      // forget or refusal; the accepted GitHub authority event does.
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
      this.auth.authState
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          // A new principal invalidates pending work and admitted facts.
          this.credentialGeneration.update((n) => n + 1);
        });
    // A real, currently displayed detail read is the visit; a timeline
    // refresh, an error, a history (`at`) repaint or a stale response is not.
    effect(() => {
      const incident = this.incident();
      const start = this.settledRead();
      const visible = this.publicationVisible();
      const visit = this.publicationVisit();
      if (!incident || !start || !visible) return;
      const { admission, credentialGeneration } = start;
      // Neither a later credential nor a newer read may adopt this result.
      if (credentialGeneration !== this.credentialGeneration()) return;
      if (admission.at || !admission.project) return;
      // The URL project must be the read's own project, not a later address
      // that happens to share the four-field Incident scope.
      if (admission.project.projectId !== admission.context.scope.project) return;
      if (
        incident.ref.storeId !== admission.context.scope.storeId ||
        incident.ref.incidentId !== admission.incidentId
      )
        return;
      const project = activityProjectFromRef(admission.project);
      if (!project) return;
      // This exact full project/context must still be the current address.
      if (!this.incidentUrlStillNames(admission)) return;
      const visitKey = JSON.stringify([admission.readId, visit]);
      if (this.lastPublishedVisitKey === visitKey) return;
      this.lastPublishedVisitKey = visitKey;
      // Build both payloads before either publication: a reentrant listener
      // navigating away cannot change what the other listeners receive.
      const opened = {
        signal: 'incident.opened' as const,
        project,
        incident: {
          storeId: admission.context.scope.storeId,
          incidentId: admission.incidentId,
        },
      };
      const loaded = {
        signal: 'route.loaded' as const,
        project,
        routeKind: 'incident',
        assetIds: [admission.incidentId],
      };
      this.productActivity.publish(opened);
      // The first publication may have made a listener leave, navigate or switch
      // authority synchronously: only then is a second distinct fact allowed.
      if (
        !this.publicationVisible() ||
        this.publicationVisit() !== visit ||
        this.credentialGeneration() !== credentialGeneration ||
        this.settledRead() !== start ||
        !this.incidentUrlStillNames(admission)
      )
        return;
      this.productActivity.publish(loaded);
    });
  }

  /**
   * True while the current URL still names the exact complete project and
   * Incident scope that this read was dispatched with. It never supplies the
   * payload; it only revokes an admission whose address changed underneath it.
   */
  private incidentUrlStillNames(admission: IncidentReadAdmission): boolean {
    let project: IProjectRef | undefined;
    try {
      project = incidentProjectRefFromUrl(this.router.url);
    } catch {
      return false;
    }
    if (!project || !equalProjectRef(project, admission.project)) return false;
    const context = admission.context;
    const urlScope = resolveIncidentRouteScope(
      this.page.queryParams(),
      {},
      this.routeParams().get(routingParamStoreId) || undefined,
    );
    if (
      !urlScope ||
      urlScope.agentStoreId !== context.agentStoreId ||
      urlScope.storeId !== context.scope.storeId ||
      urlScope.project !== context.scope.project ||
      urlScope.environment !== context.scope.environment
    )
      return false;
    const current = this.requestContext();
    return (
      !!current &&
      current.agentStoreId === context.agentStoreId &&
      current.scope.securityContextId === context.scope.securityContextId
    );
  }

  ionViewWillEnter(): void {
    if (this.enteredOnce) this.publicationVisit.update((n) => n + 1);
    this.enteredOnce = true;
    this.publicationVisible.set(true);
  }

  ionViewWillLeave(): void {
    // A cached page can be hidden without being destroyed: no pending read may
    // publish into that hidden visit.
    this.publicationVisible.set(false);
    this.publicationVisit.update((n) => n + 1);
  }

  protected readonly incidentListUrl = computed(() => {
    const context = this.requestContext();
    const tree = this.router.createUrlTree(
      [...incidentPageCommands(this.router.url)],
      {
        queryParams: incidentPageQueryParams(
          this.router.url,
          context ? incidentContextQueryParams(context) : undefined,
        ),
      },
    );
    return this.router.serializeUrl(tree);
  });
  protected readonly createCaseUrl = computed(() => {
    const context = this.requestContext();
    const incidentId = this.incidentId();
    if (!context || !incidentId) return undefined;
    const project = incidentProjectRefFromUrl(this.router.url) ?? {
      storeId: context.agentStoreId,
      projectId: context.scope.project,
    };
    const href = projectPageHref(project, 'detective');
    const incidentRef = `${context.scope.storeId}/${incidentId}`;
    return `${href}${href.includes('?') ? '&' : '?'}incident=${encodeURIComponent(incidentRef)}`;
  });
  protected readonly recordCommands = computed(() => {
    const storeId = this.routeParams().get(routingParamStoreId);
    const incidentId = this.incidentId();
    if (!storeId || !incidentId) {
      return undefined;
    }
    return incidentPageCommands(this.router.url, [
      storeId,
      incidentId,
      'record',
    ]);
  });
  protected readonly recordQueryParams = computed(() => {
    const context = this.requestContext();
    return incidentPageQueryParams(
      this.router.url,
      context ? incidentContextQueryParams(context) : undefined,
    );
  });
  protected readonly recordUrl = computed(() => {
    const commands = this.recordCommands();
    if (!commands) {
      return undefined;
    }
    return this.router.serializeUrl(
      this.router.createUrlTree([...commands], {
        queryParams: this.recordQueryParams(),
      }),
    );
  });
  protected readonly overlayFacts = computed(() =>
    (this.incident()?.canonicalContext.facts ?? []).filter(
      (fact) => !!fact.layer && fact.layer !== 'canonical',
    ),
  );

  protected eventSummary(event: {
    readonly type: string;
    readonly payload: unknown;
  }): string {
    if (
      event.type === 'note.added' &&
      event.payload &&
      typeof event.payload === 'object' &&
      'body' in event.payload &&
      typeof event.payload.body === 'string'
    ) {
      return event.payload.body;
    }
    return event.type;
  }

  protected factValue(fact: IncidentFactView): string {
    return 'redacted' in fact.value ? 'redacted' : String(fact.value.value);
  }

  protected isFactFinal(fact: IncidentFactView): boolean {
    const incident = this.incident();
    const layer = fact.layer;
    if (!layer || layer === 'canonical') {
      return true;
    }
    return !!(
      incident?.contextPromotions?.some(
        (item) =>
          item.fact.layer === layer &&
          item.fact.id === fact.id &&
          item.fact.scope.storeId === fact.scope?.storeId &&
          item.fact.scope.projectId === fact.scope?.projectId &&
          item.fact.scope.environment === fact.scope?.environment,
      ) || incident?.contextRejections?.some((item) => item.layer === layer)
    );
  }

  protected promote(fact: IncidentFactView): void {
    const context = this.requestContext();
    const incident = this.incident();
    const incidentId = this.incidentId();
    const layer = fact.layer;
    const factScope = fact.scope;
    const factEnvironment = factScope?.environment;
    if (
      !context ||
      !incident ||
      !incidentId ||
      !layer ||
      layer === 'canonical' ||
      !factScope ||
      !factEnvironment ||
      this.contextMutationInFlight() ||
      !this.investigationContext.isCurrentScope(
        this.investigationScope(context),
        agentBaseUrl(context.agentStoreId),
      )
    ) {
      return;
    }
    const mutationKey = `promote:${factScope.storeId}:${factScope.projectId}:${factScope.environment}:${fact.id}:${layer}`;
    const request = this.contextMutationRequest(mutationKey, () => ({
      ...context.scope,
      mutationId: `context-promote-${crypto.randomUUID()}`,
      incident: incident.ref,
      expectedSeq: incident.lastSeq,
      event: {
        at: new Date().toISOString(),
        type: 'context.fact.promoted',
        assertion: { kind: 'claim', confidence: 'confirmed' },
        ...(layer.startsWith('hypothesis:')
          ? {
              refs: [
                {
                  kind: 'hypothesis' as const,
                  id: layer.slice('hypothesis:'.length),
                },
              ],
            }
          : {}),
        payload: {
          fact: {
            scope: {
              storeId: factScope.storeId,
              projectId: factScope.projectId,
              environment: factEnvironment,
            },
            id: fact.id,
            layer,
          },
          role: 'affected',
        },
      },
    }));
    this.appendContextEvent(mutationKey, layer, request, fact);
  }

  protected reject(fact: IncidentFactView): void {
    const context = this.requestContext();
    const incident = this.incident();
    const incidentId = this.incidentId();
    const layer = fact.layer;
    if (
      !context ||
      !incident ||
      !incidentId ||
      !layer ||
      layer === 'canonical' ||
      this.contextMutationInFlight() ||
      !this.investigationContext.isCurrentScope(
        this.investigationScope(context),
        agentBaseUrl(context.agentStoreId),
      )
    ) {
      return;
    }
    const mutationKey = `reject:${layer}`;
    const request = this.contextMutationRequest(mutationKey, () => ({
      ...context.scope,
      mutationId: `context-reject-${crypto.randomUUID()}`,
      incident: incident.ref,
      expectedSeq: incident.lastSeq,
      event: {
        at: new Date().toISOString(),
        type: 'context.fact.rejected',
        assertion: { kind: 'claim', confidence: 'confirmed' },
        ...(layer.startsWith('hypothesis:')
          ? {
              refs: [
                {
                  kind: 'hypothesis' as const,
                  id: layer.slice('hypothesis:'.length),
                },
              ],
            }
          : {}),
        payload: { layer },
      },
    }));
    this.appendContextEvent(mutationKey, layer, request);
  }

  private contextMutationRequest(
    key: string,
    create: () => AppendIncidentEventRequest,
  ): AppendIncidentEventRequest {
    const pending = this.pendingContextMutations.get(key);
    if (pending) {
      return pending;
    }
    const request = create();
    this.pendingContextMutations.set(key, request);
    return request;
  }

  private appendContextEvent(
    mutationKey: string,
    layer: Exclude<FactLayer, 'canonical'>,
    request: AppendIncidentEventRequest,
    promotedFact?: IncidentFactView,
  ): void {
    const context = this.requestContext();
    const incidentId = this.incidentId();
    if (!context || !incidentId) {
      return;
    }
    const scope = this.investigationScope(context);
    const baseUrl = agentBaseUrl(context.agentStoreId);
    const incidentOperationKey = this.incidentOperationKey(context, incidentId);
    this.contextMutationError.set(undefined);
    this.contextMutationInFlight.set(mutationKey);
    this.incidentClient
      .append(context, incidentId, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result) => {
        if (
          this.currentIncidentOperationKey() !== incidentOperationKey ||
          !this.investigationContext.isCurrentScope(scope, baseUrl) ||
          this.contextMutationInFlight() !== mutationKey
        ) {
          return;
        }
        this.contextMutationInFlight.set(undefined);
        if (result.kind !== 'ok') {
          this.contextMutationError.set(result.message);
          return;
        }
        this.pendingContextMutations.delete(mutationKey);
        this.incident.set(result.data.projection);
        if (promotedFact) {
          this.investigationContext.applyPromotion(
            promotedFact.id,
            layer,
            'affected',
          );
        }
        this.isTimelineLoading.set(true);
        this.incidentClient
          .events(context, incidentId)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe((timelineResult) => {
            if (
              this.currentIncidentOperationKey() !== incidentOperationKey ||
              !this.investigationContext.isCurrentScope(scope, baseUrl)
            ) {
              return;
            }
            this.isTimelineLoading.set(false);
            if (timelineResult.kind === 'ok') {
              this.events.set(timelineResult.data);
              this.timelineMessage.set(undefined);
            } else {
              this.timelineMessage.set(timelineResult.message);
            }
          });
      });
  }

  ionViewDidEnter(): void {
    const context = this.requestContext();
    if (context) {
      this.page.activateInvestigationContext(context);
    }
  }

  private investigationScope(context: IncidentRequestContext) {
    return {
      project: context.scope.project,
      environment: context.scope.environment,
      securityContextId: context.scope.securityContextId,
    };
  }

  private currentIncidentOperationKey(): string | undefined {
    const context = this.requestContext();
    const incidentId = this.incidentId();
    return context && incidentId
      ? this.incidentOperationKey(context, incidentId)
      : undefined;
  }

  private incidentOperationKey(
    context: IncidentRequestContext,
    incidentId: string,
  ): string {
    return JSON.stringify([
      context.agentStoreId,
      context.scope.storeId,
      context.scope.project,
      context.scope.environment,
      context.scope.securityContextId,
      incidentId,
    ]);
  }
}
