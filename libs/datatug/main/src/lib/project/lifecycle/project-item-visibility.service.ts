import { Injectable, Injector, inject } from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { Observable, catchError, map, of, switchMap, throwError } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { validLifecycleCatalog } from './project-lifecycle-contract';
import { isAgentStoreId } from '../../nav/nav-models';
import { isReadOnlyDemoProject } from '../../services/project/project-mutation-policy';

/** Applies DataTug archive metadata to lists read directly from GitHub source files. Details and execution never use this projection. */
@Injectable({ providedIn: 'root' })
export class ProjectItemVisibilityService {
  private readonly injector = inject(Injector);
  archived(
    ref: IProjectRef,
    options: { required?: boolean } = {},
  ): Observable<ReadonlySet<string>> {
    // This immutable demo is never a writable DataTug archive scope, including
    // for signed-in visitors. Its source lists must not call an unrelated API.
    if (isReadOnlyDemoProject(ref)) return of(new Set<string>());
    if (isAgentStoreId(ref.storeId))
      return this.readArchived(ref, options.required === true);
    const auth = this.injector.get(SneatAuthStateService, null);
    const unauthenticated = () =>
      options.required
        ? throwError(() => new Error('Sign in to verify active project items.'))
        : of(new Set<string>());
    if (!auth) return unauthenticated();
    return auth.authState.pipe(
      switchMap((state) => {
        if (state.status !== 'authenticated' || !state.user?.uid)
          return unauthenticated();
        return this.readArchived(ref, options.required === true);
      }),
    );
  }
  private readArchived(
    ref: IProjectRef,
    required: boolean,
  ): Observable<ReadonlySet<string>> {
    return this.injector
      .get(ProjectQueryApiService)
      .lifecycleCatalog(ref, true)
      .pipe(
        map((catalog) => {
          if (!validLifecycleCatalog(catalog, true))
            throw new Error(
              'The project archive could not be verified. Refresh to retry.',
            );
          return new Set(
            catalog.items.flatMap((item) =>
              item.ref ? [JSON.stringify([item.ref.kind, item.ref.id])] : [],
            ),
          );
        }),
        catchError((error) =>
          !required && [401, 403, 404, 501].includes(error?.status)
            ? of(new Set<string>())
            : throwError(() => error),
        ),
      );
  }
  /** Response annotations affect discovery only; callers retain the complete owning DTO for details and references. */
  activeItems<T extends { readonly archived?: boolean }>(
    items: readonly T[] | undefined,
  ): T[] {
    return (items ?? []).filter((item) => item.archived !== true);
  }
  active<T extends { readonly id: string; readonly archived?: boolean }>(
    ref: IProjectRef,
    kind: string,
    source: Observable<T[]>,
  ): Observable<T[]> {
    return this.archived(ref).pipe(
      switchMap((archived) =>
        source.pipe(
          map((items) =>
            items.filter(
              (item) =>
                item.archived !== true &&
                !archived.has(JSON.stringify([kind, item.id])),
            ),
          ),
        ),
      ),
    );
  }
}
