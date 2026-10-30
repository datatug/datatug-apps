// Public API entry for @sneat/datatug-main library.

// For AI agents: when adding new lines to the file add them as comments for manual human review .

// Task 17 browser comparison consumes only the app's externally verified WASM pin.
export { PUBLIC_SQLITE_COMPARE_WASM_PIN } from './lib/queries/public-sqlite-comparison-pin.token';
export type { PublicSqliteCompareWasmPin } from './lib/queries/public-sqlite-comparison-pin.token';

export { agentBaseUrl, buildAgentUrl } from './lib/services/repo/agent-url';
export { DatatugRoutingModule } from './lib/routes/datatug-routing.module';
export * from './lib/routes/datatug-routing-proj';
export * from './lib/routes/datatug-routing-proj-db-catalog';
export * from './lib/routes/datatug-routing-proj-env';
export * from './lib/routes/datatug-routing-proj-env-db';
export * from './lib/routes/datatug-routing-store';
export * from './lib/pages/my/page/datatug-my-page.component';
export * from './lib/pages/signed-in/space-explorer/space-explorer-page.component';
export * from './lib/pages/home/datatug-home-page.component';
export * from './lib/pages/home/my-projects/my-datatug-projects.component';
export { DatatugHomePageComponent } from './lib/pages/home/datatug-home-page.component';
export { DatatugMenuModule } from './lib/menu/datatug-menu.module';
export { DatatugHeaderAuthComponent } from './lib/menu/datatug-header-auth.component';
export { DatatugMenuComponent } from './lib/menu/datatug-menu.component';
export { ChatPageComponent } from './lib/pages/signed-in/chat/chat-page.component';
export * from './lib/incidents/models';
export { IncidentClientService } from './lib/incidents/incident-client.service';

// DemoDB.dev "Explore SQLite in DataTug": the app routes /demo/sqlite/:dataset to this page (datatug-app-routes.ts).
// A loader, not a re-export, so the page, the OVDB client and the local DemoDB service stay in their own lazy chunk.
export const loadDemoSqlitePage = () =>
  import('./lib/pages/demo-sqlite/demo-sqlite-page.component').then((m) => m.DemoSqlitePageComponent);

// DemoDB.dev "Explore PostgreSQL in DataTug": the app routes /demo/ovdb/:database to this page (datatug-app-routes.ts).
export const loadDemoOvdbPage = () =>
  import('./lib/pages/demo-ovdb/demo-ovdb-page.component').then((m) => m.DemoOvdbPageComponent);

// Direct OVDB evidence view: fields are explicitly mapped in DataTug, not OVDB.
export const loadDemoLogsPage = () =>
  import('./lib/pages/demo-logs/demo-logs-page.component').then((m) => m.DemoLogsPageComponent);

// The app-level 404 (datatug-app-routes.ts): any address no route answers, instead of NG04002 and the crash dialog.
export const loadNotFoundPage = () =>
  import('./lib/routes/project-not-found-page.component').then((m) => m.ProjectNotFoundPageComponent);

export {
  ErrorStateComponent,
  type ErrorStateLink,
} from './lib/components/error-state/error-state.component';

// Project cards (spec/features/project-cards): storage service, standalone card view and the shared result cache.
export {
  ProjectCardsService,
  CardNotFoundError,
  cardBrief,
} from './lib/cards/project-cards.service';
export {
  ProjectCardViewComponent,
  cardQueryIds,
} from './lib/cards/project-card-view.component';
export {
  cardBoardContext,
  refParameterValues,
  missingRequired,
} from './lib/cards/card-parameters';
export {
  BoardQueryResults,
  BOARD_QUERY_RESULTS_OPTIONS,
  PROJECT_CARD_RESULTS,
  PROJECT_CARD_RESULTS_OPTIONS,
  cardResultKey,
  cardResultScope,
  canonicalJson,
} from './lib/board/core/board-query-results.service';
export * from './lib/analytics/usage-analytics';
export {
  QUERY_TYPE_DISPLAY_NAMES,
  QueryTypeIconComponent,
  queryTypeKey,
  queryTypeLabel,
} from './lib/components/query-type-icon/query-type-icon.component';
export {
  QUERY_PREVIEW_HOVER_DELAY_MS,
  QUERY_PREVIEW_LINES,
  QueryListItemComponent,
  queryPreviewText,
} from './lib/components/query-list-item/query-list-item.component';
export { QueryTextPreviewService } from './lib/components/query-list-item/query-text-preview.service';
export {
  QueryItemHeadingComponent,
  formatQueryTimestamp,
  type QueryTimestamp,
} from './lib/components/query-list-item/query-item-heading';

export type {
  WorkAction,
  WorkDetail,
  WorkPage,
  WorkItem,
  WorkLink,
} from './lib/work/work.models';

// Browser database providers: the typed vendor seam and the device-local
// connection coordinator. The app registers real factories through
// BROWSER_PROVIDER_FACTORIES; the library ships no vendor implementation.
export {
  BROWSER_PROVIDER_FACTORIES,
  BrowserProviderCatalog,
  type BrowserProviderCatalogEntry,
} from './lib/queries/browser-provider-catalog';
export {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderConnectRequest,
  type BrowserProviderConnectionRequest,
  type BrowserProviderCredentialField,
  type BrowserProviderCredentials,
  type BrowserProviderDiscoveredResource,
  type BrowserProviderFactory,
  type BrowserProviderFailureKind,
  type BrowserProviderResourceMetadata,
} from './lib/queries/browser-provider-factory';
export {
  BrowserProviderConnectionCoordinator,
  type BrowserProviderConnectDraft,
  type BrowserProviderConnection,
  type BrowserProviderDiscoveryState,
  type BrowserProviderWorkStage,
} from './lib/queries/browser-provider-connection.service';
export {
  DeviceBrowserProviderProfiles,
  type StoredBrowserProviderProfile,
} from './lib/queries/browser-provider-profiles';
export type {
  BrowserProviderProfile,
  BrowserProviderProfileDefinition,
  BrowserProviderScope,
} from './lib/queries/browser-provider-profile';
export { BrowserProviderRuntimeRegistry } from './lib/queries/browser-provider-runtime.service';
export type {
  BrowserProviderCapabilities,
  BrowserProviderQueryExecutor,
  BrowserProviderRuntimeBinding,
} from './lib/queries/browser-provider-contract';

// Ordinary walkthrough /1 declaration contract. Pure and framework-free: the
// exported module closure has no Angular, DOM, player, worker, network or
// storage import. This exposes contracts only, not the /1 navigation journey.
export {
  WALKTHROUGH_SCHEMA_V1,
  WALKTHROUGH_LIMITS,
  WALKTHROUGH_DEFAULT_MODES,
  walkthroughDeclarationPath,
  walkthroughProjection,
  type WalkthroughChapter,
  type WalkthroughCondition,
  type WalkthroughDeclaration,
  type WalkthroughExit,
  type WalkthroughNamedValue,
  type WalkthroughParseResult,
  type WalkthroughScalar,
  type WalkthroughStep,
  type WalkthroughSupport,
  type WalkthroughTarget,
  type WalkthroughValue,
} from './lib/walkthroughs/walkthrough-contract';
export { parseWalkthroughDeclaration } from './lib/walkthroughs/walkthrough-declaration';

// Opt-in walkthrough /2 training declaration, source pins, registry and
// checkpoint contracts. Pure and framework-free like the /1 contract above.
export {
  WALKTHROUGH_SCHEMA_V2,
  WALKTHROUGH_MAX_ATTEMPT_ID_LENGTH,
  WALKTHROUGH_COMPLETION_WHOLE_CHALLENGE,
  walkthroughAssetReferenceProjection,
  walkthroughPackageReferenceProjection,
  walkthroughContentPinProjection,
  walkthroughTrainingProjection,
  type WalkthroughAssetReference,
  type WalkthroughCheckpointMapping,
  type WalkthroughContentPin,
  type WalkthroughPackageReference,
  type WalkthroughTrainingDeclaration,
  type WalkthroughTrainingParseResult,
} from './lib/walkthroughs/walkthrough-contract';
export { parseWalkthroughTrainingDeclaration } from './lib/walkthroughs/walkthrough-declaration';
export {
  equalAssetReference,
  equalContentPin,
  equalPackageReference,
  resolveWalkthroughTraining,
  validContentPin,
  verifyAssetReferenceBytes,
  walkthroughDeclaredIdentity,
  type WalkthroughAdmittedChallengeStep,
  type WalkthroughAdmittedTraining,
  type WalkthroughChallengeBinding,
  type WalkthroughDeclaredWalkthrough,
  type WalkthroughPackageInventory,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectBinding,
  type WalkthroughProjectIdentity,
  type WalkthroughResolution,
  type WalkthroughSourceContext,
  type WalkthroughTrainingOwnerContext,
} from './lib/walkthroughs/walkthrough-source';
export {
  WALKTHROUGH_ENVELOPE_OUTCOMES,
  WALKTHROUGH_MATCH_REASONS,
  admitWalkthroughCheckpointEnvelope,
  admitWalkthroughStoryChapter,
  matchWalkthroughCheckpointEnvelope,
  matchWalkthroughRetainedCompletion,
  parseWalkthroughCheckpointEnvelope,
  parseWalkthroughStoryRegistryEntry,
  projectWalkthroughEnvelopeDraft,
  projectWalkthroughStoryRegistryEntry,
  validateWalkthroughActiveWait,
  type WalkthroughActiveWait,
  type WalkthroughCheckpointEnvelope,
  type WalkthroughCompletionRecord,
  type WalkthroughDialogueChallengeBinding,
  type WalkthroughEnvelopeAdmission,
  type WalkthroughEnvelopeDraft,
  type WalkthroughEnvelopeResult,
  type WalkthroughMatchDecision,
  type WalkthroughMatchVerdict,
  type WalkthroughRegistryAdmission,
  type WalkthroughRouteDescriptor,
  type WalkthroughStoryRegistryEntry,
  type WalkthroughStoryRegistryResult,
} from './lib/walkthroughs/walkthrough-envelope';
export {
  WalkthroughContractError,
  WalkthroughIssueCode,
  type WalkthroughIssue,
} from './lib/walkthroughs/walkthrough-error';

// The app root's lazily rendered binding of the one root walkthrough session
// owner. Exported so it can be referenced only inside `@defer (on idle)`; it
// renders no UI and exposes no runtime DTO.
export { WalkthroughSessionHostComponent } from './lib/walkthroughs/walkthrough-session-host.component';

// first-cloud-project-journey: the app's DataTug join page calls the join endpoints.
export {
  JoinRefusedError,
  ProjectSharingService,
  joinRefusalOf,
  type IJoinProjectResponse,
  type IProjectInvite,
  type JoinEligibility,
  type JoinRefusal,
} from './lib/sharing/project-sharing.service';
