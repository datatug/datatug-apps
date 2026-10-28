import catalogs from './demodb-catalogs.json';
export type DemoDbContext = { backHref: string; dataset: string; revision: string; message: string };
/** Admit a return path only for a known, immutable DemoDB catalog. No arbitrary redirects. */
export function demoDbContext(address: string): DemoDbContext | undefined {
  try {
    const url = new URL(address), hash = /^\/sql\/example\/([a-f0-9]{64})\//.exec(url.pathname)?.[1];
    const source = hash ? (catalogs as Record<string, { id: string; fixtureSha256: string; sourceRevision: string }>)[hash] : undefined;
    const requested = url.searchParams.get('returnTo');
    if (!source || !requested || requested.length > 8192) return;
    const back = new URL(requested);
    if (back.protocol !== 'https:' || back.hostname !== `${source.id}.demodb.dev` || back.port || back.username || back.password || !/^\/(?:queries\/|learn\/|tables\/[^/]+\/)$/u.test(back.pathname)) return;
    const expected = url.searchParams.get('sourceSha256');
    return { backHref: back.href, dataset: source.id, revision: source.sourceRevision,
      message: expected === source.fixtureSha256 ? 'Prepared from the same pinned fixture as your source page. This is a labelled teaching subset; Run executes your local copy.' : 'The source checksum is missing or differs from this pinned example. Return to DemoDB to compare the source version before interpreting results.' };
  } catch { return; }
}
