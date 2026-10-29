import { equalProjectRef, type IProjectRef } from '../core/project-context';

/**
 * Each project once, by its ref: a Space project's brief key differs from its project id, so ids alone can list the
 * same project twice (journey REQ space-project-listing). The first occurrence wins.
 */
export function uniqueProjectsByRef<T>(
  items: readonly T[],
  refOf: (item: T) => IProjectRef,
): T[] {
  const kept: T[] = [];
  for (const item of items) {
    const ref = refOf(item);
    if (!kept.some((other) => equalProjectRef(refOf(other), ref)))
      kept.push(item);
  }
  return kept;
}

/** The open project first, then every other choice, never the open project twice. */
export function withCurrentProjectFirst<
  T extends { readonly ref: IProjectRef },
>(current: T, choices: readonly T[]): T[] {
  return uniqueProjectsByRef([current, ...choices], (choice) => choice.ref);
}
