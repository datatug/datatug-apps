const nx = require('@nx/eslint-plugin');
const baseConfig = require('../../../eslint.config.js');
const boundary = baseConfig.find(
	(config) => config.rules?.['@nx/enforce-module-boundaries'],
)?.rules['@nx/enforce-module-boundaries'];
if (!Array.isArray(boundary) || !boundary[1] || typeof boundary[1] !== 'object') {
	throw new Error('Semantic secondary entry requires the existing module-boundary policy');
}

// Update the general rule in place in the sequence. Later base exceptions,
// including the existing test-setup exemption, must retain their precedence.
const semanticBase = baseConfig.map((config) => {
	if (config.rules?.['@nx/enforce-module-boundaries'] !== boundary) return config;
	return {
		...config,
		rules: {
			...config.rules,
			'@nx/enforce-module-boundaries': [
				boundary[0],
				{
					...boundary[1],
					allow: [
						...(boundary[1].allow ?? []),
						'@sneat/datatug-semantic/worker-contract',
					],
				},
			],
		},
	};
});

module.exports = [
	...semanticBase,
	{
		files: ['**/*.json'],
		rules: {
			'@nx/dependency-checks': [
				'error',
				{
					ignoredFiles: ['{projectRoot}/eslint.config.{js,cjs,mjs,ts,cts,mts}'],
					ignoredDependencies: ['vitest'],
				},
			],
		},
		languageOptions: {
			parser: require('jsonc-eslint-parser'),
		},
	},
	...nx.configs['flat/angular'],
	...nx.configs['flat/angular-template'],
	{
		files: ['**/*.ts'],
		rules: {
			'@angular-eslint/directive-selector': [
				'error',
				{
					type: 'attribute',
					prefix: 'sneat',
					style: 'camelCase',
				},
			],
			'@angular-eslint/component-selector': [
				'error',
				{
					type: 'element',
					prefix: 'sneat',
					style: 'kebab-case',
				},
			],
		},
	},
	{
		files: ['**/*.html'],
		// Override or add rules here
		rules: {},
	},
];
