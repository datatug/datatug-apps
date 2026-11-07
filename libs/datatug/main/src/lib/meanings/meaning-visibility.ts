import type {
  MeaningEntity,
  MeaningField,
  MeaningIdentity,
  ProjectMeaningsCatalog,
} from './project-meanings-contract';

export function meaningArchived(
  meaning: MeaningIdentity,
  archived: ReadonlySet<string> | undefined,
): boolean {
  return (
    archived?.has(
      JSON.stringify(['meaning', `${meaning.documentId}/${meaning.conceptId}`]),
    ) ?? false
  );
}

export function activeMeaningFields(
  fields: readonly MeaningField[],
  archived: ReadonlySet<string> | undefined,
): MeaningField[] {
  if (!archived) return [];
  return fields.filter((field) => !meaningArchived(field, archived));
}

/** A discovery projection only. The source catalog remains complete for selected details and semantic references. */
export function activeMeaningEntities(
  entities: readonly MeaningEntity[],
  archived: ReadonlySet<string> | undefined,
): MeaningEntity[] {
  if (!archived) return [];
  return entities
    .filter((entity) => !meaningArchived(entity, archived))
    .map((entity) => ({
      ...entity,
      fields: activeMeaningFields(entity.fields, archived),
    }));
}

/** Compare two ordinary reads of the same retained snapshot, without replacing complete definitions. */
export function archivedMeaningsFromDiscovery(
  complete: ProjectMeaningsCatalog,
  active: ProjectMeaningsCatalog,
): ReadonlySet<string> {
  if (
    complete.version !== active.version ||
    complete.revision !== active.revision ||
    complete.writable !== active.writable ||
    complete.referencesComplete !== active.referencesComplete ||
    complete.lifecycleComplete !== active.lifecycleComplete ||
    complete.scope.storage !== active.scope.storage ||
    complete.scope.project !== active.scope.project ||
    complete.scope.spaceID !== active.scope.spaceID ||
    complete.scope.branch !== active.scope.branch
  )
    throw new Error(
      'Meanings changed while active discovery was read. Reload to retry.',
    );
  const identities = (catalog: ProjectMeaningsCatalog): Set<string> =>
    new Set(
      catalog.entities
        .flatMap((entity) => [entity, ...entity.fields])
        .filter((item) => item.documentId === 'project')
        .map((item) =>
          JSON.stringify(['meaning', `${item.documentId}/${item.conceptId}`]),
        ),
    );
  const all = identities(complete),
    shown = identities(active);
  if ([...shown].some((key) => !all.has(key)))
    throw new Error(
      'Active meanings contain an unknown project identity. Reload to retry.',
    );
  return new Set([...all].filter((key) => !shown.has(key)));
}
