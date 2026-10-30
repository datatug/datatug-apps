/// <reference types='vitest' />
import { createRequire } from 'node:module';
import { defineConfig, type ViteUserConfig } from 'vitest/config';
import { createBaseViteConfig, type BaseViteConfigOptions } from '../../../vite.config.base';

type ViteAlias = { find: string | RegExp; replacement: string };

/** Add the SQL.js alias without dropping aliases the base config already sets, in either form Vite accepts. */
function withSqlJsAlias(config: ViteUserConfig, aliases: ViteAlias[]): ViteUserConfig {
	if (aliases.length === 0) return config;
	const existing = config.resolve?.alias as unknown;
	const existingAliases: ViteAlias[] = Array.isArray(existing)
		? (existing as ViteAlias[])
		: existing && typeof existing === 'object'
			? Object.entries(existing as Record<string, string>).map(([find, replacement]) => ({
					find,
					replacement,
				}))
			: [];
	return {
		...config,
		resolve: { ...config.resolve, alias: [...existingAliases, ...aliases] },
	};
}

export function createDatatugMainViteConfig(
	coverageEnabled = true,
	moduleSharing?: BaseViteConfigOptions['moduleSharing'],
): ViteUserConfig {
	const config = createBaseViteConfig({
		dirname: __dirname,
		name: moduleSharing === 'mocking-only' ? 'datatug-main:isolated' : 'datatug-main',
		reportsDirectory:
			moduleSharing === 'mocking-only'
				? '../../../coverage/libs/datatug/main-isolated'
				: undefined,
		moduleSharing,
		// Isolated runtime canaries and CI check JIT behavior and original-source coverage.
		fastCompile: true,
	});
	// Vitest sets `VITEST=true` before it resolves this config. Nx config discovery and every production/browser
	// build do not, so they keep the default Angular compiler and the package's own SQL.js resolution.
	const configured =
		process.env['VITEST'] === 'true'
			? withSqlJsAlias(config, [
					{
						// Only the bare specifier: the browser build, workers and real-browser E2E keep their WASM paths.
						find: /^sql\.js$/,
						replacement: createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.js'),
					},
				])
			: config;
	return {
		...configured,
		test: {
			...configured.test,
			// JIT external styles become ?inline imports; keep real Vite SCSS processing.
			css: true,
			reporters:
				process.env['CI'] === 'true' && moduleSharing === 'shared'
					? [
							'default',
							['json', { outputFile: '../../../coverage/libs/datatug/main/vitest-results.json' }],
						]
					: configured.test?.reporters,
			// The full suite can lose a VM thread before reporting results, so it runs in forks.
			pool: 'forks',
			server: {
				...config.test?.server,
				deps: {
					...config.test?.server?.deps,
					// Inlined so a spec can record the Firebase SDK calls of the read-only Firestore runner.
					inline:
						config.test?.server?.deps?.inline === true
							? true
							: [...(config.test?.server?.deps?.inline ?? []), /@dalgo\/firestore/],
				},
			},
			coverage: {
				...configured.test?.coverage,
				enabled: coverageEnabled,
			},
		},
	};
}

// The `test` target: every spec file except those that mock modules (`vite.isolated.config.mts`).
export default defineConfig(() => createDatatugMainViteConfig(true, 'shared'));
