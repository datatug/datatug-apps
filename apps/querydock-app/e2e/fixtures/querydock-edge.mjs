const unavailable = () =>
  Response.json(
    {
      error: 'not_available',
      message: 'QueryDock execution and sharing are not available yet.',
    },
    {
      status: 503,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': '3600',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
const isPath = (path, prefix) =>
  path === prefix || path.startsWith(`${prefix}/`);
function isEmbed(path) {
  // The account-free embed carries its example only in the URL fragment, which
  // never reaches the server; only this exact path is frameable.
  if (path === '/sql/embed' || path === '/sql/embed/') return true;
  const route =
    /^\/sql\/([A-Za-z0-9_-]{16,128})\/([1-9][0-9]*)\/embed\/?$/.exec(path);
  return !!route && Number.isSafeInteger(Number(route[2]));
}
function secure(response, { api = false, embed = false } = {}) {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (api) headers.set('Cache-Control', 'no-store, must-revalidate');
  // CSP lists are comma-separated intersecting policies. Keep the app's resource
  // restrictions; only the explicit public embed route may replace framing.
  const upstreamPolicy = headers.get('Content-Security-Policy');
  if (embed) {
    headers.delete('X-Frame-Options');
    headers.delete('Content-Security-Policy');
    if (upstreamPolicy) {
      const policies = upstreamPolicy
        .split(',')
        .map((policy) =>
          policy
            .split(';')
            .map((directive) =>
              directive.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, ''),
            )
            .filter(
              (directive) =>
                directive &&
                !/^frame-ancestors(?:[\t\n\f\r ]|$)/i.test(directive),
            )
            .join('; '),
        )
        .filter(Boolean);
      if (policies.length)
        headers.set('Content-Security-Policy', policies.join(', '));
    }
  } else headers.set('X-Frame-Options', 'DENY');
  headers.append(
    'Content-Security-Policy',
    `frame-ancestors ${embed ? '*' : "'none'"}; base-uri 'self'; object-src 'none'`,
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    // Only the English homepage loses its locale prefix. Keep the same URL's
    // query bytes; omitting a fragment in Location lets browsers inherit theirs.
    if (path === '/en' || path === '/en/') {
      url.pathname = '/';
      return secure(Response.redirect(url, 308));
    }
    if (path === '/graphql' || path === '/graphql/')
      return secure(Response.redirect(new URL('/en/graphql/', url), 302));
    if (
      /^\/(en|ru)(?:(?:\/examples)|(?:\/sql\/(postgres|sqlite|duckdb)\/run))?$/.test(
        path,
      )
    ) {
      url.pathname += '/';
      return secure(Response.redirect(url, 308));
    }
    if (isPath(path, '/api/querydock')) {
      if (!env.API_ORIGIN) return secure(unavailable(), { api: true });
      // Deployment-only fixed origin; no request parameter can select an upstream.
      let origin;
      try {
        origin = new URL(env.API_ORIGIN);
      } catch {
        return secure(unavailable(), { api: true });
      }
      if (
        origin.protocol !== 'https:' ||
        origin.username ||
        origin.password ||
        origin.pathname !== '/' ||
        origin.search ||
        origin.hash
      )
        return secure(unavailable(), { api: true });
      const upstream = new URL(path + url.search, origin);
      const headers = new Headers(request.headers);
      headers.delete('host');
      headers.delete('cookie');
      try {
        return secure(
          await fetch(
            new Request(upstream, {
              method: request.method,
              headers,
              body: ['GET', 'HEAD'].includes(request.method)
                ? undefined
                : request.body,
              redirect: 'manual',
            }),
          ),
          { api: true },
        );
      } catch {
        return secure(unavailable(), { api: true });
      }
    }
    // Angular's standard worker has root scope; only these exact controls are
    // owned by the app. Keep canonical documents, API and all other routes intact.
    if (['/ngsw-worker.js', '/safety-worker.js', '/ngsw.json'].includes(path)) {
      if (!['GET', 'HEAD'].includes(request.method))
        return secure(
          new Response(null, {
            status: 405,
            headers: { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' },
          }),
        );
      if (!env.QUERYDOCK_APP)
        return secure(
          new Response('Offline application controls are not available yet.', {
            status: 503,
            headers: { 'Cache-Control': 'no-store' },
          }),
        );
      return secure(await env.QUERYDOCK_APP.fetch(request));
    }
    if (
      path === '/' ||
      isPath(path, '/sql') ||
      isPath(path, '/_querydock') ||
      /^\/(en|ru)(?:(?:\/examples)|(?:\/sql\/(postgres|sqlite|duckdb)\/run))?\/?$/.test(
        path,
      )
    ) {
      if (env.QUERYDOCK_APP)
        return secure(await env.QUERYDOCK_APP.fetch(request), {
          embed: isEmbed(path),
        });
      if (path === '/') {
        if (!['GET', 'HEAD'].includes(request.method))
          return secure(unavailable(), { api: true });
        // Astro retains an internal English home asset. Never expose its /en/
        // address as a second public homepage or redirect the fallback to the app.
        const fallback = new URL(url);
        fallback.pathname = '/en/';
        return secure(await env.ASSETS.fetch(new Request(fallback, request)));
      }
      if (
        /^\/(en|ru)(?:(?:\/examples)|(?:\/sql\/(postgres|sqlite|duckdb)\/run))?\/?$/.test(
          path,
        )
      )
        return secure(await env.ASSETS.fetch(request));
      if (isPath(path, '/_querydock'))
        return secure(
          new Response('Application assets are not available yet.', {
            status: 503,
            headers: { 'Cache-Control': 'no-store' },
          }),
        );
      if (!['GET', 'HEAD'].includes(request.method))
        return secure(unavailable(), { api: true });
      const locale =
        url.searchParams.get('lang') === 'ru' ||
        url.searchParams.get('locale') === 'ru'
          ? 'ru'
          : 'en';
      const engine = path.split('/')[2];
      const suffix = ['postgres', 'sqlite', 'duckdb'].includes(engine)
        ? `sql/${engine}/`
        : '';
      return secure(
        Response.redirect(
          new URL(
            locale === 'en' && !suffix ? '/' : `/${locale}/${suffix}`,
            url,
          ),
          302,
        ),
      );
    }
    return secure(await env.ASSETS.fetch(request));
  },
};
