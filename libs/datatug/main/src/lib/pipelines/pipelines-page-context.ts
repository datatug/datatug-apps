import { computed, inject } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, of, switchMap } from 'rxjs';
import { PipelinesApiService } from './pipelines-api.service';
import { isLocalProjectRef } from '../core/project-context';
import { useDetectivePageContext } from '../detective/detective-page-context';
import {
  projectPageHref,
  projectRouterCommands,
} from '../nav/project-page-href';
import type { PipelinesContext } from './pipelines-api.service';

/** Ids are folder names of the project: the same shape the agent accepts. */
export const PIPELINE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function pipelineIdError(id: string, taken: readonly string[]): string {
  if (!id) return 'Give the pipeline a name.';
  if (!PIPELINE_ID_PATTERN.test(id))
    return 'Use lowercase letters, digits, "-" or "_" (at most 64), starting with a letter or digit.';
  if (taken.includes(id)) return `A pipeline named "${id}" already exists.`;
  return '';
}

/**
 * What every pipelines page needs from where it is: the project of the route, whether it is served by a local
 * agent (pipelines run there and nowhere else), and the session with that agent.
 */
export function usePipelinesPageContext() {
  const scope = useDetectivePageContext();
  const ref = scope.ref;
  /** Pipelines are built and run by `datatug serve`: GitHub, Space and cloud projects have no runner. */
  const supported = computed(() => isLocalProjectRef(ref()));
  const agent = computed(() => {
    if (!supported()) return undefined;
    const context = scope.context();
    return context?.kind === 'agent' ? context : undefined;
  });
  const context = computed<PipelinesContext | undefined>(
    () => {
      const current = agent();
      return current
        ? { agentStoreId: current.agentStoreId, project: current.project }
        : undefined;
    },
    { equal: (a, b) => a?.agentStoreId === b?.agentStoreId && a?.project === b?.project },
  );
  const securityContextId = computed(() => agent()?.securityContextId ?? '');
  // The summary of a project served by an agent does not carry its environments: the agent lists them.
  const api = inject(PipelinesApiService);
  const listed = toSignal(
    toObservable(context).pipe(
      switchMap((current) =>
        current
          ? api
              .environments(current, ref()?.branch)
              .pipe(catchError(() => of([] as string[])))
          : of([] as string[]),
      ),
    ),
    { initialValue: [] as string[] },
  );
  const environments = computed(() => {
    const fromSummary = (scope.project()?.summary?.environments ?? []).map(
      (env) => env.id,
    );
    return [...new Set([...fromSummary, ...listed()])].sort();
  });
  const currentEnvironment = computed(
    () => scope.currentEnvironment()?.id ?? '',
  );
  const href = (...page: string[]) => projectPageHref(ref(), page);
  // A project address may carry a query (`?projectApi=local&branch=main`): a `routerLink` takes the path, and
  // keeps the query with `queryParamsHandling="preserve"`.
  const link = (...page: string[]) => projectRouterCommands(href(...page));
  return {
    ref,
    supported,
    context,
    securityContextId,
    environments,
    currentEnvironment,
    /** Addresses for a back button (`defaultHref`) and `router.navigateByUrl`. */
    listHref: computed(() => href('pipelines')),
    overviewHref: computed(() => href('overview')),
    pipelineUrl: (id: string) => href('pipeline', id),
    /** Router commands for `[routerLink]`. */
    listLink: computed(() => link('pipelines')),
    datasetsLink: computed(() => link('pipeline-datasets')),
    pipelineLink: (id: string) => link('pipeline', id),
  };
}
