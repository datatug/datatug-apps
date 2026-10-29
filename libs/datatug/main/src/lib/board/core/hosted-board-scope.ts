import { computed, effect, inject, Injectable, Injector, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { cloudRefusalOf } from '@datatug/friendly-error';
import { firstValueFrom, forkJoin, map, Observable } from 'rxjs';
import {
  DetectiveClientService,
  DetectiveRequestContext,
  detectiveErrorMessage,
} from '../../detective/detective-client.service';
import { useDetectivePageContext } from '../../detective/detective-page-context';
import { IProjectRef } from '../../core/project-context';
import { ProjectEnvironmentStateService } from '../../services/project/project-environment-state.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';

/** What a board page needs to know about the current project: its environments and whether boards can be read or saved. */
export interface HostedBoardAccess {
  readonly environments?: readonly string[];
  readonly capabilities: {
    readonly canRead: boolean;
    readonly canWrite: boolean;
  };
}

/**
 * The words for a refused board admission. A DataTug Cloud project names DataTug Cloud and its refusal (status and
 * code); a Detective project in a Space keeps the Detective words.
 */
export function hostedBoardAccessError(
  error: unknown,
  cloudProject: boolean,
): string {
  if (!cloudProject) return detectiveErrorMessage(error, true);
  const refusal = cloudRefusalOf(error);
  if (refusal)
    return `DataTug Cloud refused access to this project's boards (${refusal}).`;
  return (error as { status?: unknown } | null)?.status === 0
    ? 'Could not reach DataTug Cloud. Check your connection and retry.'
    : "Could not open this project's boards on DataTug Cloud. Retry.";
}

/** Current server capability is an affordance; every asset operation reauthorizes. */
@Injectable()
export class HostedBoardScope {
  readonly page = useDetectivePageContext();
  private readonly client = inject(DetectiveClientService);
  private readonly injector = inject(Injector);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  readonly state = signal<HostedBoardAccess | undefined>(undefined);
  private readonly stateIdentity = signal<string | undefined>(undefined);
  readonly error = signal('');
  readonly loading = signal(false);
  private readonly revision = signal(0);
  /**
   * A DataTug Cloud project (`create_cloud_project` made it in its own Space; `dedicatedSpace` in its summary).
   * datatug-cloud keeps Detective (`detective/state`) closed on these projects, so their boards are admitted through
   * the reads it does open for them: `environments/state` and `projects/capabilities`, as the Overview, Queries and
   * query pages read them. Until the summary says so, a Space project keeps the Detective admission, as the Overview
   * keeps its legacy behaviour; the summary's arrival re-admits through the Cloud reads.
   */
  readonly cloudProject = computed(
    () => this.page.project()?.summary?.dedicatedSpace === true,
  );
  readonly environment = computed(() => this.params().get('environment') || '');
  readonly environments = computed(() => this.state()?.environments ?? []);
  readonly admitted = computed(
    () =>
      !!this.page.context()?.principal &&
      this.stateIdentity() === this.page.identity() &&
      !!this.state()?.capabilities.canRead &&
      this.environments().includes(this.environment()),
  );
  readonly canWrite = computed(
    () => this.admitted() && this.state()?.capabilities.canWrite === true,
  );
  readonly identity = computed(() =>
    JSON.stringify([this.page.identity(), this.environment()]),
  );
  constructor() {
    effect((onCleanup) => {
      this.revision();
      const context = this.page.context();
      const identity = this.page.identity();
      const cloudProject = this.cloudProject();
      const ref = this.page.ref();
      this.stateIdentity.set(undefined);
      this.state.set(undefined);
      this.error.set('');
      this.loading.set(false);
      if (!context || context.kind !== 'cloud' || !context.principal || !ref)
        return;
      let cancelled = false;
      this.loading.set(true);
      void firstValueFrom(this.read(context, ref, cloudProject))
        .then((state) => {
          if (!cancelled) {
            this.stateIdentity.set(identity);
            this.state.set(state);
          }
        })
        .catch((error) => {
          if (!cancelled)
            this.error.set(hostedBoardAccessError(error, cloudProject));
        })
        .finally(() => {
          if (!cancelled) this.loading.set(false);
        });
      onCleanup(() => {
        cancelled = true;
      });
    });
  }
  private read(
    context: DetectiveRequestContext,
    ref: IProjectRef,
    cloudProject: boolean,
  ): Observable<HostedBoardAccess> {
    if (!cloudProject) return this.client.state(context);
    return forkJoin([
      this.injector.get(ProjectEnvironmentStateService).read(ref),
      this.injector.get(ProjectQueryApiService).capabilities(ref),
    ]).pipe(
      map(([environments, capabilities]) => ({
        environments: environments.environments.map((e) => e.id),
        capabilities: {
          canRead: capabilities.queryRead === true,
          canWrite:
            capabilities.queryRead === true && capabilities.querySave === true,
        },
      })),
    );
  }
  refresh(): void {
    this.revision.update((n) => n + 1);
  }
  deny(error: unknown): void {
    this.stateIdentity.set(undefined);
    this.state.set(undefined);
    this.error.set(hostedBoardAccessError(error, this.cloudProject()));
  }
  choose(environment: string): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { environment: environment || null },
      queryParamsHandling: 'merge',
    });
  }
}
