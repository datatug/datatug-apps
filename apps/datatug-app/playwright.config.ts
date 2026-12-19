import { defineConfig, devices } from '@playwright/test';
import {
  DEMODB_LIVE_MODE,
  GITHUB_LIVE_MODE,
  demodbChromiumLaunch,
  demodbReporter,
  flakyReporter,
  demodbServerEnv,
} from './e2e/helpers/demodb-config';

// Specs import `test` from ./e2e/helpers/demodb-guard, which serves *.demodb.dev from local fixtures (the app downloads
// chinook.sqlite itself) and fails a test that sends a live request.
const e2ePort = process.env.DATATUG_E2E_PORT || '4200';
// Offline lanes run the compressed e2e preview build behind the owned static preview. Explicit live runs keep
// the developer server because the preview refuses every public OVDB route instead of forwarding.
const liveDevServer = DEMODB_LIVE_MODE || GITHUB_LIVE_MODE;

export default defineConfig({
  testDir: './e2e',
  // Enterprise SSO owns Firebase, Firestore, an SSO backend, and an OIDC IdP;
  // run it through playwright.sso.config.ts or the Keycloak profile instead.
  // error-dialog.spec.ts (S167) needs the PRODUCTION build configuration
  // (real Sentry DSN, non-"localhost" hostname) to mean anything — this
  // config's offline webServer keeps the DEVELOPMENT environment and serves
  // the e2e preview build on "localhost", where Sentry capture is
  // unconditionally skipped (`ErrorLoggerService.logError()`), so running it
  // here would pass vacuously rather than proving anything. Run it through
  // playwright.error-dialog.config.ts instead. demo-handoff.spec.ts (G-0) is
  // the same: it asserts what the PRODUCTION build reports to Sentry and
  // analytics, so it has its own config (playwright.demo-handoff.config.ts).
  // business-project-preview.spec.ts is a live journey against the deployed
  // datatug-cloud-preview: playwright.business-preview.config.ts only.
  // query-grid-enterprise.spec.ts needs an AG Grid Enterprise key, which these
  // lanes do not set (empty in CI): excluded until a keyed opt-in lane runs it
  // (https://github.com/datatug/datatug-apps/issues/410).
  // Deployed-provider checks require their explicit opt-in config, dedicated
  // identity and disabled sensitive artifacts; never discover them here.
  // Hosted Incidents seeds Firebase Auth and Firestore; the checkout lane starts
  // those emulators and serves the SSO E2E app.
  testIgnore: [
    'project-meanings-real.spec.ts',
    // Real agent with pipelines (DATATUG_BIN): its own e2e-pipelines target.
    'pipelines-real.spec.ts',
    'checkout-journey.spec.ts',
    'hosted-incidents.spec.ts',
    // Real Auth/Firestore + paired Backend prerequisites: dedicated e2e-work profile.
    'work.spec.ts',
    // Real Postmortem host, isolated Auth/Firestore and injected-clock fixtures:
    // dedicated e2e-postmortem profile (playwright.postmortem.config.ts).
    'postmortem.spec.ts',
    'postmortem-origins.spec.ts',
    'postmortem-security.spec.ts',
    'space-access-real.spec.ts', // Actual Cloud host + native emulator fixture: dedicated e2e-space-access-real.
    'teams.spec.ts', // Isolated Teams Auth/Firestore and mock API contract journey.
    'watch-cloud.spec.ts', // Own isolated Firebase ports and app build: e2e-watch-cloud.
    'project-ai.spec.ts',
    'checkout-provider.spec.ts',
    'business-project-preview.spec.ts',
    'enterprise-sso.spec.ts',
    'error-dialog.spec.ts',
    'demo-handoff.spec.ts',
    'demo-sqlite*.spec.ts',
    'demo-postgresql*.spec.ts',
    'northwind-logs.spec.ts',
    'hosted-cloud-logs.spec.ts',
    // Real datatug-cloud + Auth/Firestore emulators: e2e-first-cloud-project.
    'first-cloud-project-journey.spec.ts',
    // Owned fixture, CLI/keyring and recording-disabled consent: required e2e-access.
    'access-connection-journey.spec.ts',
    'showcase-live-measurement.spec.ts',
    'showcase-routing-ab.spec.ts',
    'query-grid-enterprise.spec.ts',
    // Needs its paired Demo revision, not the browser catalog pin: CI's
    // e2e-app job runs it through `datatug-app:e2e-showcase-independent`.
    'showcase-independent-sources.spec.ts',
    // Challenge acceptance is fixture-only and needs its own production preview,
    // pinned commits and all three browsers: playwright.challenges.config.ts
    // (CI target e2e-challenges). Its specs never run under this config.
    'challenges/**',
    // Real CouchDB/PostgREST/libSQL services behind Docker global setup: the
    // dedicated e2e-browser-providers job and
    // playwright.browser-providers.config.ts own these specs.
    'browser-providers/**',
    // PRODUCTION public-route transfer budget: its own production build and
    // preview (playwright.public-payload.config.ts, CI target e2e-public-payload).
    // A development/e2e-optimized transfer number would be meaningless.
    'public-route-payload.spec.ts',
  ],
  outputDir: '../../coverage/apps/datatug-app-e2e/results',
  fullyParallel: true,
  globalSetup: './e2e/helpers/demodb-fixtures-setup.ts',
  // One retry in the offline CI lanes: a timing hiccup must not turn a whole run red, and flakyReporter keeps every
  // such test visible. Never on a live lane, where a retry is another round of real requests.
  retries: process.env['CI'] && !liveDevServer ? 1 : 0,
  // A break that fails everything should report quickly, not run every test twice into the job timeout.
  maxFailures: process.env['CI'] && !liveDevServer ? 10 : 0,
  reporter: [
    ['list'],
    demodbReporter,
    flakyReporter,
    [
      'html',
      {
        outputFolder: '../../coverage/apps/datatug-app-e2e/report',
        open: 'never',
      },
    ],
  ],
  use: {
    // "localhost", not "127.0.0.1": the web app's own *page origin* becomes
    // the `Origin` header on every request a real agent sees (journey
    // project below), and sneat-go-core's security.VerifyOrigin
    // (github.com/sneat-co/sneat-go-core/security, vendored into
    // datatug-cli's apicore.Execute request pipeline) allow-lists the
    // literal hostname "localhost" but NOT "127.0.0.1" — a real GET from an
    // "http://127.0.0.1:4200" page origin gets a hard 403 "Unsupported
    // origin" from the agent (found running the journey suite against a
    // datatug-cli main build: `curl -H "Origin: http://127.0.0.1:4200"
    // .../project_summary` reproduces it directly; "http://localhost:4200"
    // does not). Vite's dev-server itself also refuses any request whose
    // Host header doesn't match what it was told to bind to (ERR_EMPTY_RESPONSE,
    // no HTTP response at all) — see the matching --host below — so this and
    // the dev-server's own bind address must agree, which is why this isn't
    // scoped to just the "journey" project.
    baseURL: `http://localhost:${e2ePort}`,
    trace: 'retain-on-failure',
  },
  // Shared by every project below, including "journey": the app resolves
  // which agent to talk to at runtime from the `:storeId` URL segment (see
  // e2e/README.md), so the journey project needs no app-server instance or
  // env var of its own — it reuses this one and navigates to a URL that
  // names its own agent's host:port.
  webServer: liveDevServer
    ? {
        // Explicit live modes need the developer server's OVDB transport. DEMODB_E2E_MODE=live and
        // GITHUB_E2E_MODE=live are manual lanes only; an unset mode never reaches this branch.
        command: `pnpm nx run datatug-app:serve:development --host localhost --port ${e2ePort} --hmr=false`,
        url: `http://localhost:${e2ePort}`,
        reuseExistingServer: !process.env.CI,
        env: demodbServerEnv,
        timeout: 120_000,
      }
    : {
        // Offline lanes build once (development environment, generated build-info/license, unoptimized scripts
        // so Angular dev metadata stays available, external hidden maps) and serve it through the owned
        // foreground static preview. The preview binds loopback only, answers cold routes from index.html, and
        // refuses public OVDB routes instead of forwarding them.
        // DATATUG_E2E_PREBUILT: CI's app-bundle jobs already built this exact bundle.
        command: `${process.env['DATATUG_E2E_PREBUILT'] ? '' : 'pnpm nx run datatug-app:build:e2e-optimized && '}node tools/serve-datatug-preview.mjs`,
        cwd: '../..',
        // Readiness uses the literal loopback address so the probe cannot pick ::1; the browser-side
        // baseURLs stay the required localhost/datatug.localhost hostnames.
        url: `http://127.0.0.1:${e2ePort}`,
        reuseExistingServer: !process.env.CI,
        env: { ...demodbServerEnv, DATATUG_E2E_PORT: e2ePort },
        timeout: 120_000,
      },
  projects: [
    {
      name: 'chromium',
      // Project-level testIgnore replaces (does not merge with) the
      // top-level one above, so it re-states 'enterprise-sso.spec.ts' and
      // 'error-dialog.spec.ts' and adds 'journey/**' — journey/ has its own
      // project below (real agent, no interception) and must not also run
      // under this default project.
      testIgnore: [
        'project-meanings-real.spec.ts',
        'pipelines-real.spec.ts',
        // Project-level ignores replace the top-level list; these need their owned fixtures.
        'space-access-real.spec.ts',
        'teams.spec.ts',
        'checkout-journey.spec.ts',
        'hosted-incidents.spec.ts',
        // Real Auth/Firestore + paired Backend prerequisites: dedicated e2e-work profile.
        'work.spec.ts',
        // Real Postmortem host, isolated Auth/Firestore and injected-clock
        // fixtures: dedicated e2e-postmortem profile.
        'postmortem.spec.ts',
        'postmortem-origins.spec.ts',
        'postmortem-security.spec.ts',
        'watch-cloud.spec.ts',
        'project-ai.spec.ts',
        'checkout-provider.spec.ts',
        'business-project-preview.spec.ts',
        'enterprise-sso.spec.ts',
        'error-dialog.spec.ts',
        'demo-handoff.spec.ts',
        'demo-sqlite*.spec.ts',
        'demo-postgresql*.spec.ts',
        'northwind-logs.spec.ts',
        'hosted-cloud-logs.spec.ts',
        'first-cloud-project-journey.spec.ts',
        'access-connection-journey.spec.ts',
        'showcase-live-measurement.spec.ts',
        'showcase-routing-ab.spec.ts',
        'query-grid-enterprise.spec.ts',
        // Runs against its paired Demo revision in its own CI step.
        'showcase-independent-sources.spec.ts',
        'journey/**',
        // Own production preview, pins and browser matrix (see the top-level list).
        'challenges/**',
        // Dedicated e2e-browser-providers job owns their real services (see the top-level list).
        'browser-providers/**',
        // Dedicated production build and preview (see the top-level list).
        'public-route-payload.spec.ts',
      ],
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: demodbChromiumLaunch,
      },
    },
    {
      // Journey e2e (Phase 1 plan task 3, AC:journey-harness): real
      // `datatug serve` agent, no route interception. See e2e/README.md.
      name: 'journey',
      testDir: './e2e/journey',
      // The session-continuity journey has its own agent fixture (and CLI pin, DATATUG_SESSION_CLI_REF).
      testIgnore: ['session-continuity.spec.ts'],
      // @live-network tests call a third-party service from the real agent; only the non-gating live step opts in.
      grepInvert: process.env['DATATUG_E2E_LIVE_NETWORK']
        ? undefined
        : /@live-network/,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: demodbChromiumLaunch,
        // The journey agent is the release pinned by DATATUG_CLI_REF in ci.yml. datatug-cli (v0.110.0
        // and later) answers only pages whose Origin is https://datatug.app or the host
        // `datatug.localhost` (any port): `localhost` is refused with 403, and no flag adds an origin
        // (pkg/server/endpoints/validators.go IsSupportedOrigin). Chromium resolves `*.localhost` to the
        // loopback, and the dev server allows this host (`allowedHosts` in project.json).
        baseURL: `http://datatug.localhost:${e2ePort}`,
      },
    },
  ],
});
