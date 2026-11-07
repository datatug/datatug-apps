import { IProjectSummary } from '../../models/definition/project';

/** Discovery projection only. The complete header and its schemas remain available to selected references. */
export function activeProjectSummaryItems<T extends {readonly archived?: boolean}>(
  summary: IProjectSummary | undefined,
  items: readonly T[] | undefined,
): T[] {
  return summary?.archiveDiscoveryStatus === 'pending' || summary?.archiveDiscoveryStatus === 'unavailable'
    ? []
    : (items ?? []).filter(item => !item.archived);
}

export function annotateProjectSummaryDiscovery(
  summary: IProjectSummary,
  archived: ReadonlySet<string> | undefined,
  status: NonNullable<IProjectSummary['archiveDiscoveryStatus']>,
): IProjectSummary {
  const annotate = <T extends {readonly id: string; readonly archived?: boolean}>(kind: string, items: readonly T[] | undefined): T[] | undefined =>
    archived && items ? items.map(item => ({...item, archived: item.archived === true || archived.has(JSON.stringify([kind, item.id]))})) : items ? [...items] : undefined;
  return {...summary, archiveDiscoveryStatus: status,
    dbModels: annotate('data-model', summary.dbModels),
    environments: annotate('environment', summary.environments),
    boards: annotate('board', summary.boards),
    entities: annotate('entity', summary.entities),
  };
}
