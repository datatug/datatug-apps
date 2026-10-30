// Run inside the bounded Linux validation worker: node --test tools/e2e-startup-contract.test.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const YAML = require('yaml');

const root = path.resolve(__dirname, '..');
const read = (name) => readFileSync(path.join(root, name), 'utf8');

function startupConfig() {
  const filename = path.join(root, 'apps/datatug-app/playwright.startup-cpu.config.ts');
  // Load the real config, substituting only external configuration inputs. The inherited
  // server deliberately contains compilation and reuse to catch regression of either override.
  const app = {
    projects: [{ name: 'chromium', use: { fixtureMarker: true } }],
    webServer: {
      command: 'compile-app && serve-app',
      url: 'http://127.0.0.1:4200',
      env: { DATATUG_E2E_PORT: '4200', DATATUG_PUBLIC_OVDB_UPSTREAM: 'refuse' },
      reuseExistingServer: true,
    },
  };
  const compiled = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.require = (request) => {
    if (request === '@playwright/test') return { defineConfig: (config) => config };
    if (request === './playwright.config') return { __esModule: true, default: app };
    throw new Error(`Unexpected config dependency: ${request}`);
  };
  loaded._compile(compiled, filename);
  return { config: loaded.exports.default, app };
}

test('startup target builds first and starts only the owned preview within existing bounds', () => {
  const targets = JSON.parse(read('apps/datatug-app/project.json')).targets;
  const target = targets['e2e-startup-cpu'];
  assert.equal(target.executor, 'nx:run-commands');
  assert.equal(target.cache, false);
  assert.deepEqual(target.dependsOn, ['e2e-startup-preview-build']);
  assert.equal(target.options.command, 'playwright test -c apps/datatug-app/playwright.startup-cpu.config.ts --forbid-only');
  const prerequisite = targets['e2e-startup-preview-build'];
  assert.equal(prerequisite.executor, 'nx:run-commands');
  assert.equal(prerequisite.cache, false);
  assert.equal(prerequisite.options.command, 'pnpm nx run datatug-app:build:e2e-optimized');
  const { config, app } = startupConfig();
  assert.equal(config.webServer.command, 'node tools/serve-datatug-preview.mjs');
  assert.equal(config.webServer.cwd, '../..');
  assert.equal(config.webServer.reuseExistingServer, false);
  assert.equal(config.webServer.url, app.webServer.url);
  assert.deepEqual(config.webServer.env, app.webServer.env);
  assert.equal(config.webServer.timeout, 45_000);
  assert.equal(config.globalTimeout, 105_000);
  assert.deepEqual(config.webServer.gracefulShutdown, { signal: 'SIGTERM', timeout: 5_000 });
  assert.equal(config.workers, 1);
  assert.equal(config.retries, 0);
  assert.deepEqual(config.use, { trace: 'off', screenshot: 'off', video: 'off' });

  const workflow = YAML.parse(read('.github/workflows/ci.yml'));
  const job = workflow.jobs['e2e-app-gates'];
  assert.equal(job['timeout-minutes'], 30);
  const setupIndex = job.steps.findIndex((step) => step.id === 'startup-preview-build');
  const diagnosticIndex = job.steps.findIndex((step) => step.name === 'Bounded development startup CPU evidence');
  assert.ok(setupIndex >= 0 && diagnosticIndex > setupIndex);
  const setup = job.steps[setupIndex];
  const diagnostic = job.steps[diagnosticIndex];
  assert.equal(setup.uses, 'actions/download-artifact@v7');
  assert.equal(setup.with.name, 'datatug-app-e2e-optimized');
  assert.equal(diagnostic['timeout-minutes'], 2);
  assert.equal(diagnostic['continue-on-error'], true, 'evidence must not gate: it asserts nothing about the product');
  assert.equal(diagnostic.run, 'pnpm nx run datatug-app:e2e-startup-cpu --skip-nx-cache --excludeTaskDependencies');
  const expression = diagnostic.if.match(/^\$\{\{([\s\S]*)\}\}$/)?.[1];
  assert.ok(expression);
  for (const outcome of ['success', 'failure', 'skipped', 'cancelled']) {
    const admitted = vm.runInNewContext(expression.replaceAll('steps.startup-preview-build', "steps['startup-preview-build']").replaceAll('needs.app-bundle-e2e-optimized', "needs['app-bundle-e2e-optimized']"), {
      needs: { preflight: { result: 'success', outputs: { mode: 'full' } }, 'app-bundle-e2e-optimized': { result: 'success' } },
      steps: { 'startup-preview-build': { outcome } },
      cancelled: () => false,
    }, { timeout: 100 });
    assert.equal(admitted, outcome === 'success', `build prerequisite outcome=${outcome}`);
  }
});

test('production payload runs independently after unrelated failure but never cancellation or failed prerequisites', () => {
  const workflow = YAML.parse(read('.github/workflows/ci.yml'));
  const step = workflow.jobs['e2e-app-gates'].steps.find((candidate) => candidate.name === 'Production public-route payload gate');
  assert.ok(step, 'the actual required app job must retain its production gate');
  assert.equal(step.run, 'pnpm nx run datatug-app:e2e-public-payload --skip-nx-cache --excludeTaskDependencies');
  const expression = step.if.match(/^\$\{\{([\s\S]*)\}\}$/)?.[1];
  assert.ok(expression);
  // GitHub adds success() implicitly when no explicit status-check function is present.
  const explicitStatus = /\b(?:always|cancelled|failure|success)\s*\(/.test(expression);
  for (const [preflight, build, mode, cancelled, previousSuccess, expected] of [
    ['success', 'success', 'full', false, true, true],
    ['success', 'success', 'full', false, false, true],
    ['success', 'success', 'full', true, false, false],
    ['failure', 'success', 'full', false, false, false],
    ['success', 'failure', 'full', false, false, false],
    ['skipped', 'success', 'full', false, true, false],
    ['success', 'skipped', 'full', false, true, false],
    ['success', 'success', 'fast', false, true, false],
  ]) {
    const admitted = (explicitStatus || previousSuccess) && vm.runInNewContext(expression.replaceAll('needs.app-bundle-production', "needs['app-bundle-production']"), {
      needs: { preflight: { result: preflight, outputs: { mode } }, 'app-bundle-production': { result: build } },
      cancelled: () => cancelled,
      success: () => previousSuccess,
      failure: () => !previousSuccess,
      always: () => true,
    }, { timeout: 100 });
    assert.equal(admitted, expected, JSON.stringify({ preflight, build, mode, cancelled, previousSuccess }));
  }
});
