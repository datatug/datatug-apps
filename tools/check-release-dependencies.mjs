/** Main accepts registry versions, never Git sources (including version-looking Git tags).
 * Workspace links and checked-in vendored artifacts remain local dependencies.
 * Run explicitly on any branch; CI enforces it for main-target PRs/merge groups/main.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const number = '(?:0|[1-9]\\d*)';
const version = `${number}(?:\\.(?:${number}|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?`;
const range = new RegExp(`^(?:[~^<>=]*\\s*(?:${version}|[xX*])(?:\\s+(?:-\\s+)?[~^<>=]*\\s*(?:${version}|[xX*]))*)(?:\\s*\\|\\|\\s*[~^<>=]*\\s*(?:${version}|[xX*])(?:\\s+[~^<>=]*\\s*(?:${version}|[xX*]))*)*$`);
const gitSource = /(?:git(?:\+[^:]+)?:|github:|gitlab:|bitbucket:|ssh:|git@|https?:\/\/(?:codeload\.github\.com|github\.com|gitlab\.com|bitbucket\.org)\/|https?:\/\/[^\s]*\.git(?:[\/#]|$)|https?:\/\/[^\s]*[\/#][a-f\d]{7,64}(?:[\/?#.&]|$))/i;

export function isVersionDependency(value) {
  if (typeof value !== 'string') return false;
  if (value.startsWith('npm:')) {
    const separator = value.lastIndexOf('@');
    return separator > 4 && isVersionDependency(value.slice(separator + 1));
  }
  // These are explicit local inputs, rather than unpublished remote code.
  return /^(?:workspace:|file:|catalog:)/.test(value) || range.test(value);
}

export function checkDocuments(manifests, workspace, lock) {
  const failures = [];
  function dependencies(label, entries) {
    for (const [name, value] of Object.entries(entries ?? {})) {
      if (!isVersionDependency(value)) failures.push(`${label}: ${name} = ${JSON.stringify(value)}; publish and use a registry version`);
    }
  }
  for (const [file, manifest] of Object.entries(manifests)) {
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      dependencies(`${file}.${section}`, manifest[section]);
    }
    dependencies(`${file}.overrides`, manifest.overrides);
    dependencies(`${file}.resolutions`, manifest.resolutions);
    dependencies(`${file}.pnpm.overrides`, manifest.pnpm?.overrides);
  }
  dependencies('pnpm-workspace.yaml.overrides', workspace.overrides);
  dependencies('pnpm-workspace.yaml.catalog', workspace.catalog);
  for (const [name, catalog] of Object.entries(workspace.catalogs ?? {})) dependencies(`catalogs.${name}`, catalog);
  for (const [importer, contents] of Object.entries(lock.importers ?? {})) {
    for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      for (const [name, entry] of Object.entries(contents[section] ?? {})) {
        // Catalog references are validated through their catalog and the resolved version.
        if (!String(entry.specifier).startsWith('catalog:') && !isVersionDependency(entry.specifier)) {
          failures.push(`pnpm-lock.yaml.importers.${importer}.${section}.${name}: non-version specifier ${entry.specifier}`);
        }
      }
    }
  }
  // Inspect parsed keys AND values: Git can be hidden in a transitive package,
  // an override, an allowBuilds key, a tarball URL, or a gitHosted resolution.
  function walk(value, path) {
    if (typeof value === 'string' && gitSource.test(value)) failures.push(`${path}: Git source ${value}`);
    else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        if (key === 'deprecated') continue;
        if (gitSource.test(key)) failures.push(`${path}: Git source key ${key}`);
        if (key === 'gitHosted' && child === true) failures.push(`${path}: Git-hosted package resolution`);
        if (key === 'commit' && typeof child === 'string' && /^[a-f\d]{7,64}$/i.test(child)) failures.push(`${path}: commit resolution ${child}`);
        walk(child, `${path}.${key}`);
      }
    }
  }
  walk(workspace, 'pnpm-workspace.yaml');
  walk(lock, 'pnpm-lock.yaml');
  return failures;
}

export function checkRepository(root) {
  const workspace = parse(readFileSync(resolve(root, 'pnpm-workspace.yaml'), 'utf8'));
  // pnpm 12 stores toolchain and application locks in separate YAML documents.
  // Keep them separate: merging objects could mask a pin in an earlier document.
  const locks = parseAllDocuments(readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8')).map((document) => {
    if (document.errors.length) throw document.errors[0];
    const value = document.toJS();
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Lock document must be a mapping');
    return value;
  });
  if (!locks.length) throw new Error('Lockfile must contain at least one document');
  const tracked = new Set(execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0'));
  const files = new Set(['package.json']);
  // This immutable walkthrough corpus contains deliberately malformed JSON data,
  // not dependency manifests. Actual workspace/importer inputs are still added
  // below, even if a project explicitly points into the corpus.
  const packageCorpus = 'libs/datatug/main/src/lib/walkthroughs/fixtures/core-3c97408/package-corpus-v1/cases/';
  // Nx library manifests are tracked but need not be pnpm importers.
  for (const file of tracked) {
    if (file.endsWith('/package.json') && !file.startsWith(packageCorpus)) files.add(file);
  }
  for (const lock of locks) {
    for (const directory of Object.keys(lock.importers ?? {})) files.add(`${directory === '.' ? '' : `${directory}/`}package.json`);
  }
  for (const pattern of workspace.packages ?? []) {
    if (pattern.startsWith('!')) continue;
    for (const file of globSync(`${pattern === '.' ? '' : `${pattern}/`}package.json`, { cwd: root })) files.add(file);
  }
  function verifyLocalFiles(value, base, label) {
    if (typeof value === 'string') {
      const local = value.match(/(?:^|@)file:([^()]+)/);
      if (!local) return;
      const target = resolve(base, local[1]);
      const relative = target.slice(resolve(root).length + 1);
      if (!target.startsWith(`${resolve(root)}/`) || !tracked.has(relative)) {
        throw new Error(`Vendored dependency must be checked in: ${label}: ${value}`);
      }
      const actual = realpathSync(target);
      if (!actual.startsWith(`${realpathSync(root)}/`) || !tracked.has(actual.slice(realpathSync(root).length + 1))) {
        throw new Error(`Vendored dependency target must be checked in: ${label}: ${value}`);
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        verifyLocalFiles(key, base, label);
        verifyLocalFiles(child, base, `${label}.${key}`);
      }
    }
  }
  const manifests = {};
  for (const file of files) {
    if (!existsSync(resolve(root, file))) throw new Error(`Missing workspace manifest: ${file}`);
    manifests[file] = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
    verifyLocalFiles(manifests[file], resolve(root, file, '..'), file);
  }
  // The same local-file boundary applies when a catalog, override or transitive
  // lock entry provides the input instead of a direct manifest dependency.
  verifyLocalFiles(workspace, resolve(root), 'pnpm-workspace.yaml');
  for (const lock of locks) {
    const { importers = {}, ...resolvedLock } = lock;
    verifyLocalFiles(resolvedLock, resolve(root), 'pnpm-lock.yaml');
    for (const [importer, sections] of Object.entries(importers)) {
      for (const [section, entries] of Object.entries(sections)) {
        for (const [name, entry] of Object.entries(entries ?? {})) {
          for (const [field, value] of Object.entries(entry ?? {})) {
            verifyLocalFiles(value, field === 'specifier' ? resolve(root, importer) : resolve(root), `pnpm-lock.yaml.importers.${importer}.${section}.${name}.${field}`);
          }
        }
      }
    }
  }
  return [...checkDocuments(manifests, workspace, {}), ...locks.flatMap((lock) => checkDocuments({}, {}, lock))];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const failures = checkRepository(process.cwd());
  if (failures.length) {
    console.error(`Released dependency policy failed (${failures.length} findings):\n${failures.slice(0, 25).join('\n')}${failures.length > 25 ? '\nFurther findings omitted.' : ''}`);
    process.exitCode = 1;
  } else console.log('Released dependency policy passed.');
}
