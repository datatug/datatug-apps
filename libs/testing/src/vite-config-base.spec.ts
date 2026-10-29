import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  createBaseViteConfig,
  MODULE_ISOLATION_MARKER,
  specFilesNeedingModuleIsolation,
} from '../../../vite.config.base';
import { createDatatugMainViteConfig } from '../../datatug/main/vite.config.mts';

const angularPlugin = vi.hoisted(() => ({
  options: [] as Record<string, unknown>[],
}));

vi.mock('@analogjs/vite-plugin-angular', () => ({
  default: (options: Record<string, unknown>) => {
    angularPlugin.options.push(options);
    return { name: 'test:analog-angular' };
  },
}));

type ViteAlias = { find: string | RegExp; replacement: string };

const lastAngularOptions = (): Record<string, unknown> =>
  angularPlugin.options[angularPlugin.options.length - 1] ?? {};

const withVitestEnv = <T>(value: string | undefined, run: () => T): T => {
  const previous = process.env.VITEST;
  try {
    if (value === undefined) delete process.env.VITEST;
    else process.env.VITEST = value;
    return run();
  } finally {
    if (previous === undefined) delete process.env.VITEST;
    else process.env.VITEST = previous;
  }
};

const aliasesOf = (config: { resolve?: { alias?: unknown } }): ViteAlias[] =>
  Array.isArray(config.resolve?.alias) ? (config.resolve.alias as ViteAlias[]) : [];

const sqlJsAliases = (config: {
  resolve?: { alias?: unknown };
}): { find: RegExp; replacement: string }[] =>
  aliasesOf(config).filter(
    (alias): alias is { find: RegExp; replacement: string } =>
      alias.find instanceof RegExp &&
      alias.find.source === '^sql\\.js$' &&
      alias.find.flags === '',
  );

/**
 * Guard for the shared Vitest config (datatug-apps#528). Every project built on `createBaseViteConfig` must run in
 * forks with a fresh module graph per spec file. Vitest 4 forces `isolate: false` for the vm pools (`vmThreads`,
 * `vmForks`), where a module one file loaded, with its `vi.mock` factories bound in, is handed to the next file in
 * the same worker: mocks leak and results depend on worker layout. Only `moduleSharing: 'shared'` may turn
 * isolation off, and it still needs forks. This spec fails if a later edit to vite.config.base.ts changes that.
 *
 * The partition also has to be exhaustive and disjoint: files that mock modules and explicitly marked stateful
 * specs run once in `mocking-only`, every other spec runs in the shared run.
 */
describe('createBaseViteConfig test isolation', () => {
  const dirname = resolve(__dirname, '..');
  const testConfig = (moduleSharing?: 'shared' | 'mocking-only') =>
    createBaseViteConfig({ dirname, name: 'guard', moduleSharing }).test;

  it('isolates every spec file in forks by default', () => {
    expect(testConfig()).toMatchObject({ pool: 'forks', isolate: true });
  });

  it('isolates the module-mocking run too', () => {
    expect(testConfig('mocking-only')).toMatchObject({
      pool: 'forks',
      isolate: true,
    });
  });

  it('only the explicit shared mode shares modules, and it stays in forks', () => {
    expect(testConfig('shared')).toMatchObject({
      pool: 'forks',
      isolate: false,
    });
  });
});

describe('createBaseViteConfig shared/isolated partition', () => {
  let root: string;

  const writeSpec = (name: string, source: string): void => {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', name), source);
  };

  const partition = () => {
    const shared = createBaseViteConfig({ dirname: root, name: 'guard', moduleSharing: 'shared' }).test;
    const isolated = createBaseViteConfig({ dirname: root, name: 'guard', moduleSharing: 'mocking-only' }).test;
    return {
      shared: shared?.exclude as string[],
      isolated: isolated?.include as string[],
      sharedConfig: shared,
      isolatedConfig: isolated,
    };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vitest-partition-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('selects module mocks and explicitly marked specs, but not a marker-looking string', () => {
    writeSpec('ordinary.spec.ts', "it('ordinary', () => expect(1).toBe(1));");
    writeSpec('mocking.spec.ts', "vi.mock('./dependency', () => ({}));");
    writeSpec(
      'explicit.spec.ts',
      `// ${MODULE_ISOLATION_MARKER}\nit('owns a stateful module', () => expect(1).toBe(1));`,
    );
    writeSpec('marker-in-a-string.spec.ts', `const text = '// ${MODULE_ISOLATION_MARKER}';`);

    expect(specFilesNeedingModuleIsolation(root)).toEqual([
      'src/explicit.spec.ts',
      'src/mocking.spec.ts',
    ]);

    const { shared, isolated, sharedConfig, isolatedConfig } = partition();
    expect(shared.sort()).toEqual(['src/explicit.spec.ts', 'src/mocking.spec.ts']);
    expect(isolated.sort()).toEqual(['src/explicit.spec.ts', 'src/mocking.spec.ts']);
    expect(sharedConfig).toMatchObject({ pool: 'forks', isolate: false });
    expect(isolatedConfig).toMatchObject({ pool: 'forks', isolate: true });
  });

  it('ignores marker-looking lines inside template literals or after source code', () => {
    writeSpec('template.spec.ts', 'const text = `\n// ' + MODULE_ISOLATION_MARKER + '\n`;');
    writeSpec('later-comment.spec.ts', 'const value = 1;\n// ' + MODULE_ISOLATION_MARKER);

    expect(specFilesNeedingModuleIsolation(root)).toEqual([]);
    const { shared, isolated } = partition();
    expect(shared).toEqual([]);
    expect(isolated).toEqual([]);
  });

  it('selects a marked module-mocking spec exactly once', () => {
    writeSpec('both.spec.ts', `\n  // ${MODULE_ISOLATION_MARKER}\nvi.mock('./dependency', () => ({}));`);

    const { shared, isolated } = partition();
    expect(shared).toEqual(['src/both.spec.ts']);
    expect(isolated).toEqual(['src/both.spec.ts']);
  });

  it('runs every spec exactly once: isolated specs are excluded from the shared run', () => {
    writeSpec('ordinary.spec.ts', "it('ordinary', () => expect(1).toBe(1));");
    writeSpec('mocking.spec.ts', "vi.mock('./dependency', () => ({}));");
    writeSpec(
      'explicit.spec.ts',
      `// ${MODULE_ISOLATION_MARKER}\nit('owns a stateful module', () => expect(1).toBe(1));`,
    );

    const all = ['src/explicit.spec.ts', 'src/mocking.spec.ts', 'src/ordinary.spec.ts'];
    const { shared, isolated } = partition();
    const sharedInclude = all.filter((file) => !shared.includes(file));

    expect(sharedInclude).toEqual(['src/ordinary.spec.ts']);
    expect(sharedInclude.filter((file) => isolated.includes(file))).toEqual([]);
    expect([...sharedInclude, ...isolated].sort()).toEqual(all);
  });
});

describe('datatug-main shared/isolated partition', () => {
  const mainDir = resolve(__dirname, '../../datatug/main');
  const engineSpec = 'src/lib/challenges/challenge-sqlite-engine.spec.ts';
  const ordinarySpec = 'src/lib/challenges/challenge-runtime.spec.ts';
  const shared = createBaseViteConfig({ dirname: mainDir, name: 'datatug-main', moduleSharing: 'shared' }).test;
  const isolated = createBaseViteConfig({
    dirname: mainDir,
    name: 'datatug-main:isolated',
    moduleSharing: 'mocking-only',
  }).test;
  const sharedExclude = shared?.exclude as string[];
  const isolatedInclude = isolated?.include as string[];

  it('runs the stateful WASM engine spec once in the isolated run', () => {
    const engineSource = readFileSync(resolve(mainDir, engineSpec), 'utf8');
    expect(engineSource).toContain(`// ${MODULE_ISOLATION_MARKER}`);
    expect(shared).toMatchObject({ pool: 'forks', isolate: false });
    expect(isolated).toMatchObject({ pool: 'forks', isolate: true });
    expect(sharedExclude.filter((file) => file === engineSpec)).toHaveLength(1);
    expect(isolatedInclude.filter((file) => file === engineSpec)).toHaveLength(1);
  });

  it('keeps ordinary challenge specs in the shared run', () => {
    expect(sharedExclude).not.toContain(ordinarySpec);
    expect(isolatedInclude).not.toContain(ordinarySpec);
  });

  it('declares the isolated run as a dependency of the shared run', () => {
    const project = JSON.parse(readFileSync(resolve(mainDir, 'project.json'), 'utf8')) as {
      targets: { test: { dependsOn?: string[] } };
    };
    expect(project.targets.test.dependsOn).toContain('test-isolated');
  });
});

describe('datatug-main fast compile and SQL.js runtime resolution', () => {
  const mainDir = resolve(__dirname, '../../datatug/main');

  it('passes fastCompile to Angular only when an actual Vitest run opts in', () => {
    for (const hint of [undefined, 'false', '1']) {
      withVitestEnv(hint, () => {
        angularPlugin.options.length = 0;
        createBaseViteConfig({ dirname: mainDir, name: 'guard', fastCompile: true });
        expect(lastAngularOptions()).toMatchObject({
          jit: true,
          tsconfig: './tsconfig.spec.json',
        });
        expect(lastAngularOptions()).not.toHaveProperty('fastCompile');
      });
    }

    withVitestEnv('true', () => {
      angularPlugin.options.length = 0;
      createBaseViteConfig({ dirname: mainDir, name: 'guard', fastCompile: true });
      expect(lastAngularOptions()).toMatchObject({ jit: true, fastCompile: true });

      angularPlugin.options.length = 0;
      createBaseViteConfig({ dirname: mainDir, name: 'guard' });
      expect(lastAngularOptions()).not.toHaveProperty('fastCompile');
    });
  });

  it('keeps discovery on the default compiler while shared, isolated and focused runs opt in', () => {
    withVitestEnv(undefined, () => {
      angularPlugin.options.length = 0;
      const discovery = createDatatugMainViteConfig(false, 'shared');
      expect(lastAngularOptions()).not.toHaveProperty('fastCompile');
      expect(sqlJsAliases(discovery)).toEqual([]);
    });

    withVitestEnv('true', () => {
      angularPlugin.options.length = 0;
      const shared = createDatatugMainViteConfig(true, 'shared');
      expect(lastAngularOptions()).toMatchObject({ jit: true, fastCompile: true });
      expect(shared.test).toMatchObject({ pool: 'forks', isolate: false });

      angularPlugin.options.length = 0;
      const isolated = createDatatugMainViteConfig(true, 'mocking-only');
      expect(lastAngularOptions()).toMatchObject({ jit: true, fastCompile: true });
      expect(isolated.test).toMatchObject({ pool: 'forks', isolate: true });

      angularPlugin.options.length = 0;
      const focused = createDatatugMainViteConfig(false);
      expect(lastAngularOptions()).toMatchObject({ jit: true, fastCompile: true });
      expect(focused.test).toMatchObject({ pool: 'forks', isolate: true });
    });
  });

  it('aliases only the bare sql.js specifier to the Node-capable WASM build on real runs', () => {
    withVitestEnv('true', () => {
      const aliases = sqlJsAliases(createDatatugMainViteConfig(false, 'shared'));
      expect(aliases).toHaveLength(1);
      const [alias] = aliases;
      expect(alias.find.test('sql.js')).toBe(true);
      expect(alias.find.test('sql.js/dist/sql-wasm.js')).toBe(false);
      expect(alias.find.test('@scope/sql.js')).toBe(false);
      expect(alias.find.test('sql.jsx')).toBe(false);
      expect(alias.replacement.replaceAll('\\', '/')).toMatch(
        /\/node_modules\/sql\.js\/dist\/sql-wasm\.js$/,
      );
    });

    for (const hint of [undefined, 'false', '1']) {
      withVitestEnv(hint, () => {
        expect(sqlJsAliases(createDatatugMainViteConfig(false, 'shared'))).toEqual([]);
      });
    }
  });
});
