/** @typedef {{ ASSETS: Fetcher }} Env */
/** @param {readonly string[]} scriptHashes @returns {ExportedHandler<Env>} */
export function createHandler(scriptHashes = []) {
  if (scriptHashes.some((hash) => !/^sha256-[A-Za-z0-9+/]{43}=$/.test(hash)))
    throw new Error('Invalid build script hash');
  /** Only dedicated engine workers need the CDN bootstrap origin. Keep their
   * policy independent of future document authentication origins.
   * The runtime loader admits exactly one URL and seals network after it.
   * Do not replace an upstream policy: additional policies intersect in browsers.
   * @param {Response} response @param {boolean} document @param {boolean} embed @param {boolean} website */
  const secure = (
    response,
    document = false,
    embed = false,
    website = false,
  ) => {
    const analyticsScript = website ? ' https://www.googletagmanager.com' : '';
    const analyticsConnect = website
      ? ' https://www.google-analytics.com https://region1.google-analytics.com'
      : '';
    const headers = new Headers(response.headers);
    headers.append(
      'Content-Security-Policy',
      document
        ? embed
          ? `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${scriptHashes.map((hash) => `'${hash}'`).join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'`
          : `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://apis.google.com https://improveit.now${analyticsScript} ${scriptHashes.map((hash) => `'${hash}'`).join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data:${analyticsConnect}; frame-src 'self' https://auth.sneat.co https://improveit.now https://codegrapher.dev; connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com${analyticsConnect}; worker-src 'self'; object-src 'none'; base-uri 'self'`
        : "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self'",
    );
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
  return {
    async fetch(request, env) {
      if (!['GET', 'HEAD'].includes(request.method))
        return new Response(null, {
          status: 405,
          headers: { Allow: 'GET, HEAD' },
        });
      const url = new URL(request.url);
      if (
        ['/ngsw-worker.js', '/safety-worker.js', '/ngsw.json'].includes(
          url.pathname,
        )
      ) {
        const asset = await env.ASSETS.fetch(request);
        const headers = new Headers(asset.headers);
        headers.set(
          'Content-Type',
          url.pathname.endsWith('.json')
            ? 'application/json; charset=utf-8'
            : 'text/javascript; charset=utf-8',
        );
        headers.set('Cache-Control', 'no-cache');
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Referrer-Policy', 'no-referrer');
        // The official SW passes through already-authorized requests. Do not
        // apply the database worker's connect-src to authentication/scripts.
        // Document and engine policies still govern their initiating requests.
        headers.set(
          'Content-Security-Policy',
          "script-src 'self'; worker-src 'none'; object-src 'none'; base-uri 'none'",
        );
        return new Response(asset.body, {
          status: asset.status,
          statusText: asset.statusText,
          headers,
        });
      }
      const localized =
        url.pathname === '/' ||
        /^\/(en|ru)\/(?:examples\/|sql\/(?:postgres|sqlite|duckdb)\/run\/)?$/.test(
          url.pathname,
        );
      const publicRoute =
        /^\/sql\/[A-Za-z0-9_-]{16,128}(?:\/([1-9][0-9]*)(?:\/embed)?)?\/?$/.exec(
          url.pathname,
        );
      const curated = /^\/sql\/example(?:\/.*)?$/.test(url.pathname);
      // The account-free embed: its example lives only in the URL fragment.
      const hashEmbed = /^\/sql\/embed\/?$/.test(url.pathname);
      const sql =
        curated ||
        hashEmbed ||
        /^\/sql(?:\/(?:postgres|sqlite|duckdb))?\/?$/.test(url.pathname) ||
        (!!publicRoute &&
          (!publicRoute[1] || Number.isSafeInteger(Number(publicRoute[1]))));
      const website =
        (url.pathname === '/' ||
          /^\/(en|ru)\/(?:examples\/)?$/.test(url.pathname)) &&
        !url.search;
      if (localized || sql) {
        url.pathname = localized
          ? `${url.pathname}index.html`
          : '/sql/index.html';
        const response = secure(
          await env.ASSETS.fetch(new Request(url, request)),
          true,
          /\/embed\/?$/.test(new URL(request.url).pathname),
          website,
        );
        // Shareable user queries are not curated catalog pages. /sql/example stays indexable.
        if (hashEmbed || publicRoute)
          response.headers.set('X-Robots-Tag', 'noindex');
        return response;
      }
      if (!url.pathname.startsWith('/_querydock/'))
        return new Response(null, { status: 404 });
      return secure(await env.ASSETS.fetch(request));
    },
  };
}
