/** DataTug's dedicated local-fiddle entry. Other app requests retain static routing. */
/** @satisfies {ExportedHandler<Env>} */
export default {
  /** @param {Request} request @param {Env} env */
  async fetch(request, env) {
    const url = new URL(request.url);
    const fiddle =
      url.pathname === '/fiddle' || url.pathname.startsWith('/fiddle/');
    const engine = url.pathname.startsWith('/_querydock/');
    if (!fiddle && !engine) return env.ASSETS.fetch(request);
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET, HEAD' },
      });
    if (fiddle) {
      if (
        url.pathname !== '/fiddle/import' &&
        url.pathname !== '/fiddle/import/' &&
        !/^\/fiddle\/querydock\/[A-Za-z0-9_-]{16,128}\/[1-9][0-9]*\/?$/.test(
          url.pathname,
        )
      )
        return new Response(
          'Fiddle route not found. Open /fiddle/import to import a JSON file.',
          { status: 404 },
        );
      // Request the canonical root asset. Cloudflare redirects /index.html to /
      // under the production HTML handling, which would discard the fiddle route.
      url.pathname = '/';
      url.search = '';
    }
    // Assets binding has SPA fallback for the main app; engine misses must remain 404.
    const response = await env.ASSETS.fetch(new Request(url, request));
    if (
      engine &&
      (response.headers.get('content-type') ?? '').includes('text/html')
    )
      return new Response(null, { status: 404 });
    const headers = new Headers(response.headers);
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (fiddle) {
      headers.set('Cache-Control', 'no-store, private');
      headers.set(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self' https://querydock.run; worker-src 'self'; frame-src https://improveit.now; object-src 'none'; base-uri 'self'; form-action 'none'",
      );
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  },
};
