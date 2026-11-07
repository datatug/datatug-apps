// Workspace public entrypoint for the app shell. Keep feature values behind
// their own dynamic imports: the primary barrel exports unrelated page graphs.
export { PUBLIC_SQLITE_COMPARE_WASM_PIN } from '../lib/queries/public-sqlite-comparison-pin.token';

export const loadDatatugRoutingModule = () =>
  import('../lib/routes/datatug-routing.module').then(
    (module) => module.DatatugRoutingModule,
  );

export const loadDatatugMenu = () =>
  import('../lib/menu/datatug-menu.component').then(
    (module) => module.DatatugMenuComponent,
  );

export const loadDatatugHeaderAuth = () =>
  import('../lib/menu/datatug-header-auth.component').then(
    (module) => module.DatatugHeaderAuthComponent,
  );

export const loadWalkthroughSessionHost = () =>
  import('../lib/walkthroughs/walkthrough-session-host.component').then(
    (module) => module.WalkthroughSessionHostComponent,
  );

export const loadDemoSqlitePage = () =>
  import('../lib/pages/demo-sqlite/demo-sqlite-page.component').then(
    (module) => module.DemoSqlitePageComponent,
  );

export const loadDemoOvdbPage = () =>
  import('../lib/pages/demo-ovdb/demo-ovdb-page.component').then(
    (module) => module.DemoOvdbPageComponent,
  );

/** `/try#tugql=...`: a TugQL text query from a link (tugql.org "Try in DataTug.app"), run at once on public demo data. */
export const loadTryTugqlPage = () =>
  import('../lib/pages/try-tugql/try-tugql-page.component').then(
    (module) => module.TryTugqlPageComponent,
  );

export const loadDemoLogsPage = () =>
  import('../lib/pages/demo-logs/demo-logs-page.component').then(
    (module) => module.DemoLogsPageComponent,
  );

export const loadNotFoundPage = () =>
  import('../lib/routes/project-not-found-page.component').then(
    (module) => module.ProjectNotFoundPageComponent,
  );

// The full-App owner may supply a reviewed private cohort; default bootstrap supplies none.
export const loadControlledDataAccessProviders = (config: unknown) =>
  import('../lib/data-access/controlled/controlled-access.providers').then(
    (module) => module.provideControlledDataAccess(config),
  );
export type { ControlledAccessConfig } from '../lib/data-access/controlled/controlled-access-config';
export const loadProductAuthCallback = () =>
  import('../lib/data-access/controlled/product-auth-callback.component').then(
    (module) => module.ProductAuthCallbackComponent,
  );

export const loadControlledDataAccessSessionBindings = async () => {
  const [config, session] = await Promise.all([
    import('../lib/data-access/controlled/controlled-access-config'),
    import('../lib/data-access/controlled/controlled-product-session.service'),
  ]);
  return {
    CONTROLLED_ACCESS_CONFIG: config.CONTROLLED_ACCESS_CONFIG,
    CONTROLLED_NATIVE_AUTH_INITIALIZER:
      config.CONTROLLED_NATIVE_AUTH_INITIALIZER,
    ControlledProductSessionService: session.ControlledProductSessionService,
  };
};

export type { ControlledNativeAuthInitializer } from '../lib/data-access/controlled/controlled-access-config';
