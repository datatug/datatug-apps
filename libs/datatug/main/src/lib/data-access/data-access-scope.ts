import { AccessScope } from './data-access.models';

/** Presentation validation only; Core authorizes the actual operation. */
export function supportedAccessScope(
  value: unknown,
  connection: string,
): value is AccessScope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const scope = value as AccessScope;
  if (
    Object.keys(scope).some(
      (key) => !['connection', 'requires', 'objects'].includes(key),
    ) ||
    scope.connection !== connection ||
    !Array.isArray(scope.requires)
  )
    return false;
  if (!Object.hasOwn(scope, 'objects')) return scope.requires.length === 0;
  if (
    !Array.isArray(scope.objects) ||
    scope.objects.length === 0 ||
    scope.requires.length !== 1 ||
    scope.requires[0] !== 'objects.exact'
  )
    return false;
  const seen = new Set<string>();
  return scope.objects.every((object) => {
    if (
      !object ||
      typeof object !== 'object' ||
      Object.keys(object).some((key) => !['namespace', 'name'].includes(key)) ||
      !canonicalName(object.name) ||
      (object.namespace !== '' && !canonicalName(object.namespace))
    )
      return false;
    const key = JSON.stringify([object.namespace, object.name]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function accessScopeKey(scope: AccessScope): string {
  return JSON.stringify([
    scope.connection,
    scope.requires,
    scope.objects?.map((object) => [object.namespace, object.name]),
  ]);
}

export function accessScopeLabel(scope: AccessScope): string {
  if (!scope.objects?.length) return 'Entire connection';
  const names = scope.objects.map(
    (object) =>
      (object.namespace ? `${JSON.stringify(object.namespace)}.` : '') +
      JSON.stringify(object.name),
  );
  return `Only ${names.join(', ')}`;
}

function canonicalName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/(^\p{White_Space}|\p{White_Space}$)/u.test(value) &&
    !/[\p{Cc}*?[\]]/u.test(value) &&
    new TextEncoder().encode(value).length <= 256 &&
    // JSON can contain unpaired UTF-16 surrogates; don't display a different
    // identifier after UTF-8 replacement on the server.
    !/[\uD800-\uDFFF]/u.test(value)
  );
}
