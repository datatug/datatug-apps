import { takeAgentLinkCode } from './app/agent-access/agent-link-code';
import { sweepExpiredJoinInvites } from './app/join/join-invite-storage';
import { provideCheckoutPurchaseRecovery } from './app/checkout/checkout-purchase-recovery';
import { provideSubscriptionSettings } from './app/checkout/subscription-settings-provider';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  ErrorHandler,
  inject,
  provideAppInitializer,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import {
  provideRouter,
  RedirectCommand,
  Router,
  RouteReuseStrategy,
  UrlHandlingStrategy,
  UrlSerializer,
  withNavigationErrorHandler,
} from '@angular/router';
import {
  GithubRefUrlHandlingStrategy,
  GithubRefUrlSerializer,
} from './app/github-ref-url-serializer';
import { IonicRouteStrategy } from '@ionic/angular/common';
import { provideIonicAngular } from '@ionic/angular/provide';
import { DefaultSneatAppApiBaseUrl, SneatApiBaseUrl } from '@sneat/api';
import {
  provideSneatAuthenticatedProviders,
  SneatAuthenticatedLifecycle,
} from '@sneat/app-auth';
import {
  provideGithubRedirectCapture,
  provideGithubSignOutForget,
} from './github-redirect-capture';
import { provideHomeMemoryForget } from './home-memory-forget';
import { provideFeedbackHostAuth } from './app/feedback/feedback-host-auth.provider';
import { TelegramAuthService } from '@sneat/auth-core';
import {
  AUTH_PANEL_UI_CONFIG,
  authRoutes,
  ssoRoutes,
  TelegramLoginConfig,
} from '@sneat/auth-ui';
import {
  APP_INFO,
  EnvConfigToken,
  LOGGER_FACTORY,
  loggerFactory,
  TopMenuService,
} from '@sneat/core';
import { provideBuildInfo } from '@sneat/core-public';
import {
  provideErrorLogger,
  provideSentryAppInitializer,
  provideSneatAnalytics,
} from '@sneat/logging';
import { RANDOM_ID_OPTIONS, RandomIdService } from '@sneat/random';
import {
  DATATUG_AGENT_BASE_URL,
  DATATUG_AGENT_PROBE_ALLOWED,
  provideProjectIntroVideos,
} from '@sneat/datatug-semantic';
import { provideCloudApiBases } from './app/errors/cloud-api-bases';
import { datatugProjectIntroVideos } from './environments/project-intro-videos';
import {
  agentBaseUrlOfPath,
  agentProbeAllowedOnPath,
  explicitAgentOriginOfPath,
} from './app/agent-base-url';
import {
  provideDatatugBusinessCheckoutApiOrigin,
  provideDatatugBusinessCheckoutLiveApiOrigin,
  provideDatatugBusinessCheckoutLiveEnabled,
} from './app/checkout/business-checkout-config';
import { provideCheckoutAnalyticsPrivacy } from './app/checkout/checkout-analytics-privacy';
import { provideAnalyticsConsent } from './app/analytics-consent/analytics-consent.provider';
import { provideConsentGatedAnalytics } from './app/analytics-consent/consent-gated-analytics';
import { provideUsageEvents } from './app/analytics-consent/usage-events.provider';
import { posthogStarted } from './register-posthog';
import { BANNER_TEXT_USAGE_ONLY } from './app/analytics-consent/analytics-consent-banner';
import { notFoundRoute, routes } from './app/datatug-app-routes';
import { provideDatatugErrorLogger } from './app/errors/datatug-error-logger';
import { datatugErrorHandler } from './app/errors/datatug-crash-handler';
import { DatatugAppComponent } from './app/datatug-app.component';
import { BROWSER_PROVIDER_FACTORIES } from '@datatug/browser-provider';
import { productionBrowserProviderFactories } from './app/browser-providers/browser-provider-factories';
import { configureAgGrid } from '@datatug/ag-grid';
import { AG_GRID_LICENSE_KEY } from './ag-grid-license';
import { buildInfo } from './build-info';
import { fixtureRoutes } from './fixture-routes';
import {
  datatugAppEnvironmentConfig as environmentConfig,
  datatugBusinessCheckoutApiOrigin,
  datatugBusinessCheckoutLiveApiOrigin,
  datatugBusinessCheckoutLiveEnabled,
  datatugEnvironmentProviders,
  datatugGoogleAnalyticsMeasurementId,
  datatugUsagePosthog,
} from './environments/environment';
import {
  dataTugGoogleAnalyticsId,
  isDataTugProfile,
  usageConsentKey,
  withAnonymousUsageTracking,
  withoutDataTugTracking,
} from './launch-tracking';
import { registerIonicons } from './register-ionicons';
import { localApiMismatch, localRuntime } from './app/local-runtime';
import { captureCliChatCapability } from './app/cli-chat-capability';
import { cliChatProjectInterceptor } from './app/cli-chat-project.interceptor';
import {
  agentAccessInterceptor,
  provideAgentAccessForModuleClients,
} from './app/agent-access/agent-access.interceptor';
import {
  AGENT_ACTIVE_ORIGIN,
  provideAgentLinkCode,
} from './app/agent-access/agent-access.service';
import {
  provideLinkTelemetryPrivacy,
  withPosthogLinkPrivacy,
} from './app/telemetry/link-telemetry-privacy';
import { withSentryLinkPrivacy } from './app/telemetry/sentry-privacy';
import { testProjectPreviewInterceptor } from './app/test-project-preview.interceptor';
import { forgetLegacyPosthogStore } from './app/telemetry/usage-privacy';

function renderLocalApiMismatch(message: string): void {
  const p = document.createElement('p');
  p.style.cssText =
    'font: 16px system-ui; max-width: 40em; margin: 4em auto; padding: 0 1em';
  p.textContent = message;
  document.body.replaceChildren(p);
}

// First: take the one-time code of a card's link out of the address before Sentry, PostHog or the router read it.
const agentLinkCode = takeAgentLinkCode(location, history);

// Local mode (`datatug serve --web-ui`, read from the CLI's <meta name="datatug-runtime">): no telemetry, no Sentry,
// no sign-in redirect capture; the page's Content-Security-Policy lets it reach only the agent that served it.
const local = localRuntime();
const localMismatch = localApiMismatch(local);

const productProfile = {
  hostname: location.hostname,
  queryProfile: new URLSearchParams(location.search).get('profile'),
};
const dataTugProfile = isDataTugProfile(productProfile);
// Every profile: anonymous usage PostHog behind its own consent, no shared GA or Firebase Analytics, never identified.
// DataTug uses its own PostHog project (off while datatugUsagePosthog is unset); Incidentius keeps its key, shared
// with sneat.app for now.
const trackedEnvironmentConfig = withAnonymousUsageTracking(
  withoutDataTugTracking(environmentConfig, productProfile),
  productProfile,
  datatugUsagePosthog,
);
// Earlier builds identified signed-in users against these keys: their PostHog stores can hold a Firebase uid.
// Deleted at start-up, before any choice; the anonymous client keeps its own store.
forgetLegacyPosthogStore(environmentConfig.posthog?.token);
forgetLegacyPosthogStore(datatugUsagePosthog?.token);
// REQ:ui-no-context-telemetry (claude-mod-web-links): no fragment, key, row or loopback agent request data reaches
// PostHog or Sentry, whichever code starts them.
const datatugAppEnvironmentConfig = {
  ...trackedEnvironmentConfig,
  posthog:
    trackedEnvironmentConfig.posthog && !local
      ? withPosthogLinkPrivacy(trackedEnvironmentConfig.posthog)
      : undefined,
  sentry:
    trackedEnvironmentConfig.sentry && !local
      ? withSentryLinkPrivacy(trackedEnvironmentConfig.sentry)
      : undefined,
};

captureCliChatCapability();

// PostHog starts only with the visitor's consent, on every profile: provideAnalyticsConsent below follows it.

// Hand the build-time AG Grid license key (possibly empty) to the lazy loader. No AG Grid code runs or loads at
// startup: each grid-hosting chunk awaits ensureAgGrid() itself.
configureAgGrid(AG_GRID_LICENSE_KEY);

if (localMismatch) {
  renderLocalApiMismatch(localMismatch);
} else
  bootstrapApplication(DatatugAppComponent, {
    providers: [
      // The Overview films; an environment's own providers below may override them.
      provideProjectIntroVideos(datatugProjectIntroVideos),
      provideZonelessChangeDetection(),
      provideCheckoutAnalyticsPrivacy(),
      provideCheckoutPurchaseRecovery(),
      provideSubscriptionSettings(),
      provideDatatugBusinessCheckoutApiOrigin(datatugBusinessCheckoutApiOrigin),
      provideDatatugBusinessCheckoutLiveApiOrigin(
        datatugBusinessCheckoutLiveApiOrigin,
      ),
      provideDatatugBusinessCheckoutLiveEnabled(
        datatugBusinessCheckoutLiveEnabled,
      ),
      provideHttpClient(
        withInterceptors([
          testProjectPreviewInterceptor,
          agentAccessInterceptor,
          cliChatProjectInterceptor,
        ]),
      ),
      provideAgentLinkCode(agentLinkCode),
      {
        provide: AGENT_ACTIVE_ORIGIN,
        useValue: (): string | undefined =>
          explicitAgentOriginOfPath(location.pathname, location.search),
      },
      provideAgentAccessForModuleClients(),
      provideLinkTelemetryPrivacy(),
      // After the two privacy initializers above: a checkout address has set its latch before this one reads it.
      provideAnalyticsConsent(
        local
          ? undefined
          : dataTugGoogleAnalyticsId(
              datatugGoogleAnalyticsMeasurementId,
              productProfile,
            ),
        datatugAppEnvironmentConfig.posthog,
        undefined,
        {
          usageConsentKey: usageConsentKey(productProfile),
          // Incidentius runs no Google Analytics: its banner names PostHog only.
          ...(dataTugProfile ? {} : { bannerCopy: BANNER_TEXT_USAGE_ONLY }),
        },
      ),
      provideUsageEvents(),
      provideCloudApiBases(),
      provideIonicAngular(),
      provideAnimationsAsync(),
      { provide: LOGGER_FACTORY, useValue: loggerFactory },
      { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
      {
        provide: SneatApiBaseUrl,
        useValue: datatugAppEnvironmentConfig.useNgrok
          ? `//${location.host}/v0/`
          : datatugAppEnvironmentConfig.firebaseConfig.emulator
            ? location.hostname === 'datatug.localhost' ||
              location.hostname === '127.0.0.1' ||
              location.hostname === 'localhost'
              ? 'http://127.0.0.1:8090/v0/'
              : 'https://local-api.sneat.ws/v0/'
            : DefaultSneatAppApiBaseUrl,
      },
      // Explicit build environments can keep identity and product APIs on the
      // same isolated fixture. Production supplies no identity-origin override.
      ...datatugEnvironmentProviders,
      { provide: RANDOM_ID_OPTIONS, useValue: { len: 9 } },
      // `@sneat/random`'s `RandomIdService` is `@Injectable()` with no
      // `providedIn` — the package's own `RandomModule` is how it's meant to
      // be provided, but nothing in this app ever imports that module, and
      // this service has no other root provider either. This app's own
      // consumers (`QueryPageComponent`, `QueriesUiService`,
      // `SqlQueryEditorComponent`) all `inject(RandomIdService)` as an eager
      // field initializer, so the dependency is resolved unconditionally at
      // construction time — a direct navigation to `/query/:id` (the context
      // panel's "open a query" hand-off) threw `NG0201: No provider found for
      // \`RandomIdService\`. Source: Standalone[_QueryPageComponent]` for
      // every query, new or existing, well before any code path that
      // actually calls `newRandomId()` ever ran (confirmed live, journey
      // J2/J3, lane S92). Root-providing it here, right next to the
      // `RANDOM_ID_OPTIONS` token its constructor already consumes, fixes all
      // three consumers in the one place this app configures the library.
      RandomIdService,
      // `libs/datatug/semantic`'s SemanticApiService is `providedIn: 'root'` and reads
      // this token once, synchronously, the first time something injects the service —
      // so this factory resolves the store id from the current URL's `/store/<id>`
      // segment (same shape DatatugNavContextService reads with `parseProjectUrl`) at that
      // moment, via `getStoreUrl()` (@sneat/api) so the semantic client hits the exact
      // same origin every other agent call resolves via S2's `buildAgentUrl()`
      // (libs/datatug/main/.../agent-url.ts — that lib is route-lazy-loaded, and
      // @nx/enforce-module-boundaries forbids a static import of a lazy-loaded lib from
      // an eager file like this one, so this inlines the same two-line origin+prefix
      // shape `buildAgentUrl`/`agentBaseUrl` use rather than importing them).
      // '/datatug' MUST match AGENT_API_PATH_PREFIX in that file — every agent
      // endpoint (REQ:agent-path-contract) is registered under it server-side.
      // ASSUMPTION (integration stream S9b): this captures one store id for the app's
      // session — it does not update if the user navigates to a *different* store
      // without a full page reload. Phase 1's journeys only ever operate within one
      // store per session; making this reactive to in-session store switches is a
      // follow-up if that changes. Falls back to the same `localhost:8989` default
      // host:port the token's own factory hard-codes (see
      // datatug-agent-base-url.token.ts) when no `/store/<id>` segment is present yet —
      // an explicit provider here fully replaces that `providedIn: 'root'` default, so
      // it has to reproduce it rather than return `undefined`.
      {
        provide: DATATUG_AGENT_BASE_URL,
        // `agentBaseUrlOfPath()` (app/agent-base-url.ts) reads the address with `parseProjectUrl`, and gives a GitHub
        // project, at either of its addresses, no agent (it used to get the default local agent on its short address).
        useFactory: (): string => agentBaseUrlOfPath(location.pathname),
      },
      // The default local agent's agent-info is probed only on a page it can serve: none on a Space or GitHub project.
      {
        provide: DATATUG_AGENT_PROBE_ALLOWED,
        useValue: (): boolean => agentProbeAllowedOnPath(location.pathname),
      },
      // Before the platform's auth bootstrap: whoever reads Firebase's pending
      // redirect result first gets it, and the platform reads it during start-up.
      // Reading ours later (from the new-project dialog) silently lost the
      // GitHub token — see github-redirect-capture.ts.
      ...(local ? [] : [provideGithubRedirectCapture()]),
      provideSneatAuthenticatedProviders(datatugAppEnvironmentConfig),
      // Local mode: Firebase initialises (no network without a signed-in user) but its lifecycle never starts — no
      // getRedirectResult (which can load the auth domain's iframe), no Telegram sign-in, no page-view analytics. The last
      // provider of a token wins, so this replaces the one registered just above.
      ...(local
        ? [
            {
              provide: SneatAuthenticatedLifecycle,
              useValue: { start: (): void => undefined },
            },
          ]
        : []),
      provideFeedbackHostAuth(),
      // Sign-out and account switch remove the GitHub token (github-redirect-capture.ts).
      provideGithubSignOutForget(),
      // Sign-out and account switch forget the Home page's remembered project count (home-memory-forget.ts).
      provideHomeMemoryForget(),
      // DataTug: the shared AnalyticsService sends nothing without the same consent, never identifies, and starts no
      // PostHog of its own (register-posthog.ts is the one init, with the app's scrubber).
      provideConsentGatedAnalytics(
        provideSneatAnalytics(datatugAppEnvironmentConfig),
        posthogStarted,
      ),
      // A friend who never returns to a join page must not keep an invite's pin past its age.
      provideAppInitializer(sweepExpiredJoinInvites),
      TopMenuService,
      TelegramAuthService,
      {
        provide: TelegramLoginConfig,
        useValue: { botID: 'SneatBot', localBotID: 'AlextDevBot' },
      },
      {
        provide: AUTH_PANEL_UI_CONFIG,
        useValue: {
          showQuickLoginHeader: false,
          quickLoginProviders: ['google.com', 'microsoft.com', 'github.com'],
          // Company SSO is off by default in @sneat/auth-ui; DataTug opts in.
          // Read once @sneat/auth-ui includes sneat-libs#208.
          showCompanySso: true,
        },
      },
      // App-specific providers
      {
        provide: APP_INFO,
        useValue: { appId: 'datatug', appTitle: 'DataTug.app' },
      },
      // The real browser database providers offered by this production build.
      // Each factory owns its merged DALgo adapter; the library ships none.
      {
        provide: BROWSER_PROVIDER_FACTORIES,
        useValue: productionBrowserProviderFactories,
      },
      // Feeds the side menu's build-info footer — @sneat/components'
      // AppVersionComponent (`<sneat-app-version />`, wired in
      // libs/datatug/main/.../menu/datatug-menu.component.html), which
      // injects BUILD_INFO — this app's own stamped build info via the
      // shared @sneat/core-public runtime contract — see build-info.ts and
      // apps/datatug-app/project.json's `stamp-build-info` target.
      provideBuildInfo(buildInfo),
      { provide: EnvConfigToken, useValue: datatugAppEnvironmentConfig },
      // A GitHub project's `?ref=` travels inside the router as a matrix parameter of its repository segment, so that
      // the project route can read it (github-ref-url-serializer.ts).
      { provide: UrlSerializer, useClass: GithubRefUrlSerializer },
      // …and a link that holds a project href as one string command has its `?ref=` lifted out of its last segment.
      { provide: UrlHandlingStrategy, useClass: GithubRefUrlHandlingStrategy },
      // Literal SSO routes must precede DataTug's root/catch-all feature routes.
      provideRouter(
        [
          ...fixtureRoutes,
          ...ssoRoutes,
          ...routes,
          ...authRoutes,
          notFoundRoute,
        ],
        // An address the `**` route cannot answer either (a named-outlet group such as `/demo(menu:x)`) would raise
        // NG04002 and leave a blank page; it lands on the same friendly not-found page, with its query dropped.
        withNavigationErrorHandler(({ error }) => {
          const text = error instanceof Error ? error.message : String(error);
          return /NG04002|Cannot match any routes/i.test(text)
            ? new RedirectCommand(inject(Router).parseUrl('/page-not-found'))
            : undefined;
        }),
      ),
      ...(datatugAppEnvironmentConfig.sentry
        ? [provideSentryAppInitializer(datatugAppEnvironmentConfig.sentry)]
        : []),
      // Never interrupt the user with Sentry's "Submit Crash Report" dialog for
      // an error the app already caught and logged (e.g. a 404 while resolving
      // a bad GitHub project id) — only for a genuine, uncaught crash, which
      // `provideSentryAppInitializer()` above still surfaces via its own
      // dialog. `feedback: false` is applied via `ERROR_LOGGER_DEFAULTS`
      // (@sneat/logging 0.27.25+), a token separate from the `ErrorLogger`
      // registration itself, so it survives `provideSneatAuthenticatedProviders()`
      // (`@sneat/app-auth`) also calling `provideErrorLogger()` internally —
      // provider order in this array no longer matters. See
      // node_modules/@sneat/logging/README.md ("App-level defaults").
      ...provideErrorLogger({ feedback: false }),
      // After every other ErrorLogger registration, so it is the one that wins: plain-language toasts that keep
      // addresses, tokens and `undefined` off the screen.
      provideDatatugErrorLogger(),
      // Sentry's crash dialog only for a genuine crash, with friendly, optional-field copy.
      ...(datatugAppEnvironmentConfig.sentry
        ? [{ provide: ErrorHandler, useFactory: datatugErrorHandler }]
        : []),
    ],
  }).catch((err) => console.error(err));

registerIonicons();
