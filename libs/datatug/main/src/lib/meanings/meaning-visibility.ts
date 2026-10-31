import type {
  MeaningEntity,
  MeaningField,
  MeaningIdentity,
} from './project-meanings-contract';

export function meaningArchived(
  meaning: MeaningIdentity,
  archived: ReadonlySet<string>,
): boolean {
  return archived.has(
    JSON.stringify(['meaning', `${meaning.documentId}/${meaning.conceptId}`]),
  );
}

export function activeMeaningFields(
  fields: readonly MeaningField[],
  archived: ReadonlySet<string>,
): MeaningField[] {
  return fields.filter((field) => !meaningArchived(field, archived));
}

/** A discovery projection only. The source catalog remains complete for selected details and semantic references. */
export function activeMeaningEntities(
  entities: readonly MeaningEntity[],
  archived: ReadonlySet<string>,
): MeaningEntity[] {
  return entities
    .filter((entity) => !meaningArchived(entity, archived))
    .map((entity) => ({
      ...entity,
      fields: activeMeaningFields(entity.fields, archived),
    }));
}
