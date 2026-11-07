/**
 * The distribution build (`datatug-app:build:distribution`, the public datatug/web-ui archives) replaces
 * `ag-grid-enterprise-loader.ts` with this file, so no AG Grid or AG Charts Enterprise code is bundled: the public
 * archive runs AG Grid Community (MIT) only. It is never called there (no licence key is configured), and says so if
 * it ever is; `ensureAgGrid` then keeps the community features.
 */
export function registerAgGridEnterprise(): void {
  throw new Error('AG Grid Enterprise is not part of this build');
}
