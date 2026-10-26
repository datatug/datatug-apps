/**
 * Public API of the pure `@datatug/product-profiles/tab-runtime` secondary
 * entry: the framework-free activity channel and the bounded tab-only storage
 * primitive shared with the board tutorial.
 *
 * No Angular, DOM, main-library or root-entry import may be reached from here.
 */
export {
  WALKTHROUGH_ACTIVITY_SIGNALS,
  WalkthroughActivityChannel,
  type BoardTutorialProgressActivity,
  type CheckCompletedActivity,
  type FilterAppliedActivity,
  type IncidentOpenedActivity,
  type ParameterSetActivity,
  type PanelOpenedActivity,
  type QueryCompletedActivity,
  type RecordSelectedActivity,
  type RouteLoadedActivity,
  type WalkthroughActivity,
  type WalkthroughActivityListener,
  type WalkthroughActivityProject,
  type WalkthroughActivityPublishResult,
  type WalkthroughActivityScalar,
  type WalkthroughActivitySignal,
  type WalkthroughActivitySubscription,
  type WalkthroughIncidentReference,
  type WalkthroughPanel,
  type WalkthroughPanelAsset,
  type WalkthroughPanelTableIdentity,
  type WalkthroughParameterOwner,
  type WalkthroughQueryIdentity,
  type WalkthroughRecordAsset,
  type WalkthroughTableIdentity,
} from './activity-channel';
export {
  BOUNDED_TAB_MEMORY_WARNING,
  BOUNDED_TAB_METADATA_WARNING,
  BOUNDED_TAB_SUPPRESSION_WARNING,
  BoundedTabStore,
  DEFAULT_BOUNDED_TAB_LIMITS,
  MAX_BOUNDED_TAB_NAMESPACES,
  MAX_BOUNDED_TAB_NAMESPACE_BYTES,
  MAX_LEGACY_DISCOVERY_KEYS,
  utf8ByteLength,
  type BoundedTabGenerationWriteResult,
  type BoundedTabLimits,
  type BoundedTabReadResult,
  type BoundedTabRemoveReason,
  type BoundedTabRemoveResult,
  type BoundedTabWriteReason,
  type BoundedTabWriteResult,
  type TabStoragePort,
} from './bounded-tab-storage';
