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
  BoundedTabStore,
  DEFAULT_BOUNDED_TAB_LIMITS,
  utf8ByteLength,
  type BoundedTabLimits,
  type BoundedTabReadResult,
  type BoundedTabRemoveResult,
  type BoundedTabWriteReason,
  type BoundedTabWriteResult,
  type TabStoragePort,
} from './bounded-tab-storage';
