import { createDatatugMainViteConfig } from '../vite.config.mjs';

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
  const previous = process.env['VITEST'];
  try {
    if (value === undefined) delete process.env['VITEST'];
    else process.env['VITEST'] = value;
    return run();
  } finally {
    if (previous === undefined) delete process.env['VITEST'];
    else process.env['VITEST'] = previous;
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

describe('datatug-main fast compile and SQL.js runtime resolution', () => {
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
