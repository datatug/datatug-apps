// node --import ./ts-extensionless.mjs --test *.unit.ts
// The guard modules import each other without extensions (what Playwright's TypeScript loader wants); plain Node needs ".ts".
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
// Resolve only this Node-safe public test entrypoint, exactly as declared for Nx/TypeScript.
const workspaceRoot = new URL('../../../../', import.meta.url);
const sharedAlias = '@sneat/core/testing/fake-github';
const sharedEntry = './libs/testing/src/node/fake-github.ts';
const sharedMapping = JSON.parse(
  readFileSync(new URL('tsconfig.base.json', workspaceRoot), 'utf8'),
).compilerOptions.paths[sharedAlias];
if (
  !Array.isArray(sharedMapping) ||
  sharedMapping.length !== 1 ||
  sharedMapping[0] !== sharedEntry
)
  throw new Error('Shared GitHub test entrypoint must match tsconfig.');
const sharedUrl = new URL(sharedEntry, workspaceRoot).href;
register(
  'data:text/javascript,' +
    encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === ${JSON.stringify(sharedAlias)}) return next(${JSON.stringify(sharedUrl)}, context);
  try { return await next(specifier, context); }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && !/\\.[cm]?[jt]s$/.test(specifier)) return next(specifier + '.ts', context);
    throw error;
  }
}`),
  import.meta.url,
);
