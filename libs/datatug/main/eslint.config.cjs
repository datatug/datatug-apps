const nx = require('@nx/eslint-plugin');
const baseConfig = require('../../../eslint.config.js');

module.exports = [
	...baseConfig,
	{
		// The walkthrough conformance corpus is raw input data, including
		// deliberately malformed JSON and invalid UTF-8. It is exercised by
		// walkthrough-parity.spec.ts, not parsed as source configuration.
		ignores: ['src/lib/walkthroughs/fixtures/**'],
	},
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
	{
		// my-data-project#ac:read-only-by-construction: the browser-firestore execution
		// path runs user queries on the visitor's own Firebase session and must never
		// import a Firestore write API. The @dalgo/firestore package root re-exports a
		// module that imports runTransaction, so only its read-only /tugql subpath is allowed.
		files: [
			'**/src/lib/queries/browser-firestore*.ts',
			'**/src/lib/queries/context-variables/**/*.ts',
		],
		ignores: ['**/*.spec.ts'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						{
							name: 'firebase/firestore',
							importNames: ['setDoc', 'updateDoc', 'deleteDoc', 'addDoc', 'writeBatch', 'runTransaction'],
							message: 'The browser-firestore query path is read-only: never import a Firestore write API.',
						},
						{
							name: '@firebase/firestore',
							importNames: ['setDoc', 'updateDoc', 'deleteDoc', 'addDoc', 'writeBatch', 'runTransaction'],
							message: 'The browser-firestore query path is read-only: never import a Firestore write API.',
						},
						{
							name: '@dalgo/firestore',
							message: 'Import the read-only @dalgo/firestore/tugql subpath; the package root re-exports a module that imports runTransaction.',
						},
					],
					patterns: [
						{
							group: ['@dalgo/firestore/*', '!@dalgo/firestore/tugql'],
							message: 'Only the read-only @dalgo/firestore/tugql subpath is allowed here.',
						},
					],
				},
			],
		},
	},
];
