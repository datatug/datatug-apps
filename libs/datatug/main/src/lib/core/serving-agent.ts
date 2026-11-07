/**
 * Local mode (`datatug serve --web-ui`): the page was served by the DataTug agent itself, which marks index.html with
 * `<meta name="datatug-runtime">` (spec: datatug/backstage `local-frontend-distribution`). The full reader lives in
 * the app (`apps/datatug-app/src/app/local-runtime.ts`); a library only needs to know whether a store id names the
 * agent that served this page, e.g. `http-datatug-app.localhost:8989`. That agent authorizes its own reads with the
 * access-link token, like a loopback agent.
 */
export function isServingAgentStoreId(
  storeId: string | null | undefined,
  doc: Pick<Document, 'querySelector'> | undefined = typeof document ===
  'undefined'
    ? undefined
    : document,
  loc: Pick<Location, 'protocol' | 'host'> | undefined = typeof location ===
  'undefined'
    ? undefined
    : location,
): boolean {
  if (!storeId || !doc || !loc) return false;
  if (!doc.querySelector('meta[name="datatug-runtime"]')) return false;
  return storeId === `${loc.protocol.replace(':', '')}-${loc.host}`;
}
