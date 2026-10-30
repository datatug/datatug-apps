import { ViteUserConfig } from 'vitest/config';
import angular from '@analogjs/vite-plugin-angular';
import { readdirSync, readFileSync } from 'fs';
import { join, relative } from 'path';

export interface BaseViteConfigOptions {
  dirname: string;
  name: string;
  reportsDirectory?: string;
  /**
   * `shared`: run spec files without a fresh module graph per file (`isolate: false`), so Angular, Ionic and
   * the app's own modules are evaluated once per worker instead of once per file, which is most of a TestBed
   * spec's run time. `src/test-setup.ts` must reset shared globals per file (see `resetSharedGlobals` in
   * libs/testing). Files that need their own module graph are left out and run by `mocking-only` instead:
   * - files that call `vi.mock`/`vi.doMock`/`vi.doUnmock`/`vi.resetModules`, because a module mock cannot apply
   *   to a module an earlier file in the same worker already loaded and a reset reloads Angular for every later
   *   file (no test environment);
   * - files carrying the explicit `// @vitest-module-isolation` marker, for a spec whose correctness depends on
   *   a stateful module singleton (such as one WASM instance per JS realm) that another file in the same worker
   *   could already have changed.
   * `mocking-only` runs just those files, isolated. They are two runs, not two Vitest projects: each project
   * starts its own Vite server and Angular compiler, which doubles the main process's memory past Node's default
   * heap.
   */
  moduleSharing?: 'shared' | 'mocking-only';
  /**
   * Opt in to the Angular plugin's `fastCompile` path for a real Vitest run. This is ignored unless the process was
   * started by Vitest (`VITEST=true`), so ordinary Nx config discovery and production/browser compilation keep the
   * plugin's default compiler.
   */
  fastCompile?: boolean;
}

const SPEC_FILES = ['src/**/*.spec.ts'];
const SPEC_FILE = /\.spec\.ts$/;
// A module mock, or a reset of the module registry: either changes the module graph that later files would share.
const MODULE_MOCK = /\bvi\.((do)?[mM]ock|doUnmock|resetModules)\(/;
/**
 * Generic opt-in for a spec that cannot share a module graph with another file: a stateful module singleton
 * (for example one Emscripten instance per JS realm, whose memory another spec in the worker may already have
 * grown) is only correct in a fresh module graph. This stays feature-neutral: the shared config must not name a
 * particular spec. The marker must be the first non-whitespace source line, so text inside a template literal
 * or a later comment cannot opt a file into isolation.
 */
export const MODULE_ISOLATION_MARKER = '@vitest-module-isolation';
const EXPLICIT_MODULE_ISOLATION = new RegExp(`^\\s*//\\s*${MODULE_ISOLATION_MARKER}\\b`);

function needsOwnModuleGraph(source: string): boolean {
  return MODULE_MOCK.test(source) || EXPLICIT_MODULE_ISOLATION.test(source);
}

/** The spec files under `src` (relative to `dirname`) that must run in a module graph of their own. */
export function specFilesNeedingModuleIsolation(dirname: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (SPEC_FILE.test(entry.name) && needsOwnModuleGraph(readFileSync(path, 'utf8')))
        files.push(relative(dirname, path));
    }
  };
  walk(join(dirname, 'src'));
  return files.sort();
}

export function createBaseViteConfig(
  options: BaseViteConfigOptions,
): ViteUserConfig {
  const { dirname, name, reportsDirectory, moduleSharing, fastCompile } = options;
  const useFastCompile = fastCompile === true && process.env['VITEST'] === 'true';

  const isolatedSpecs =
    moduleSharing === 'shared' || moduleSharing === 'mocking-only'
      ? specFilesNeedingModuleIsolation(dirname)
      : undefined;

  const rootPath = process.cwd();
  const relativeToRoot = join(
    dirname,
    Array(dirname.replace(rootPath, '').split('/').filter(Boolean).length)
      .fill('..')
      .join('/'),
    'node_modules/.vite',
    dirname.replace(rootPath, ''),
  );
  const coverageDir = join(
    dirname,
    Array(dirname.replace(rootPath, '').split('/').filter(Boolean).length)
      .fill('..')
      .join('/'),
    'coverage',
    dirname.replace(rootPath, ''),
  );

  return {
    root: dirname,
    cacheDir: relativeToRoot,
    resolve: {
      tsconfigPaths: true,
      dedupe: [
        '@angular/core',
        '@angular/common',
        '@angular/common/http',
        '@angular/platform-browser',
        '@angular/platform-browser-dynamic',
        '@angular/router',
        '@angular/fire',
        'rxjs',
      ],
    },
    plugins: [
      angular({
        jit: true,
        ...(useFastCompile ? { fastCompile: true } : {}),
        tsconfig: './tsconfig.spec.json',
      }),
    ],
    test: {
      name,
      watch: false,
      // Angular transforms use the compiler's program and external templates.
      // Vitest 5's persistent import mappings can retain an older component
      // constructor across runs even when its .ts source changed. Keep each
      // test process on fresh transforms; ordinary dependency/build caches stay.
      fsModuleCache: false,
      globals: true,
      // Every project runs in forks with a fresh module graph per spec file. Vitest 4 forces `isolate: false` for the
      // vm pools (`vmThreads`, `vmForks`), and there a module one file loaded, with that file's `vi.mock` factories
      // bound into it, is handed to the next file in the same worker: mocks leak and results depend on how files
      // spread over workers. Only `moduleSharing: 'shared'` opts out, on purpose, and it still excludes every spec
      // that declares or needs its own module graph. libs/testing's vite-config-base.spec.ts and
      // apps/datatug-app's test-isolation.spec.ts guard this.
      pool: 'forks',
      isolate: moduleSharing !== 'shared',
      environment: 'happy-dom',
      include:
        moduleSharing === 'mocking-only'
          ? (isolatedSpecs ?? [])
          : SPEC_FILES,
      ...(moduleSharing === 'shared' && {
        exclude: isolatedSpecs ?? [],
      }),
      setupFiles: [join(dirname, 'src/test-setup.ts')],
      reporters: ['default'],
      printConsoleTrace: false,
      coverage: {
        enabled: true,
        reportsDirectory: reportsDirectory || coverageDir,
        provider: 'v8' as const,
        reporter: ['text', 'json', 'json-summary', 'html', 'lcov'],
        all: true,
        include: ['src/**/*.ts'],
        exclude: [
          'src/**/*.spec.ts',
          'src/**/test-setup.ts',
          'src/**/*.stories.ts',
          'src/**/index.ts',
        ],
      },
      server: {
        deps: {
          inline: [
            '@ionic/angular',
            '@ionic/angular',
            '@angular/fire',
            /@angular\//,
            /@sneat\//,
            /@stencil\//,
            /tslib/,
          ],
        },
      },
    },
  } as ViteUserConfig;
}
