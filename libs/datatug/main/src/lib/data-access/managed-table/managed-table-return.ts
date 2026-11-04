import { parseProjectUrl } from '../../nav/nav-models';
import { projectPageHref } from '../../nav/project-page-href';
import { localProjectStoreId } from '../../services/project/local-project-api.service';
import { tableIdentity } from '../../agent-links/table-identity';
import { AccessScope } from '../data-access.models';

/** Navigation intent only. The destination must reacquire discovery and authenticated table authority. */
export function managedTableReturn(path: string) {
  if (
    typeof path !== 'string' ||
    path.length > 2048 ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    /[#\\\p{Cc}]/u.test(path)
  )
    return undefined;
  const parsed = parseProjectUrl(path),
    url = new URL(path, 'https://datatug.app');
  if (
    !parsed.ok ||
    parsed.spaceID ||
    !localProjectStoreId(parsed.storeId) ||
    [...url.searchParams.keys()].some((key) => key !== 'schema') ||
    url.searchParams.getAll('schema').length > 1
  )
    return undefined;
  const match =
    /^(\/sessions\/([A-Za-z0-9_-]{1,128}))?\/env\/([A-Za-z0-9_-]{1,128})\/db\/([A-Za-z0-9_-]{1,128})\/table\/([^/]+)$/.exec(
      parsed.rest,
    );
  if (!match) return undefined;
  const object = tableIdentity(match[5], url.searchParams.get('schema'));
  if (
    ![object.schema, object.name].every((value) =>
      /^[A-Za-z0-9_-]{1,128}(?![\s\S])/.test(value),
    )
  )
    return undefined;
  return {
    ref: { storeId: parsed.storeId, projectId: parsed.projectId },
    environment: match[3],
    catalog: match[4],
    session: match[2],
    object,
    path,
  };
}
/** Only a server-returned exact single-table scope can choose a different B table on the original source. */
export function managedReturnForScope(
  path: string,
  scope: AccessScope,
): string | undefined {
  const source = managedTableReturn(path),
    object = scope.objects?.length === 1 ? scope.objects[0] : undefined;
  if (
    !source ||
    !object ||
    scope.requires.length !== 1 ||
    scope.requires[0] !== 'objects.exact' ||
    ![object.namespace, object.name].every((value) =>
      /^[A-Za-z0-9_-]{1,128}(?![\s\S])/.test(value),
    )
  )
    return undefined;
  const page = [
    ...(source.session ? ['sessions', source.session] : []),
    'env',
    source.environment,
    'db',
    source.catalog,
    'table',
    object.name,
  ];
  const href =
    projectPageHref(source.ref, page) +
    '?' +
    new URLSearchParams({ schema: object.namespace });
  return managedTableReturn(href) ? href : undefined;
}
