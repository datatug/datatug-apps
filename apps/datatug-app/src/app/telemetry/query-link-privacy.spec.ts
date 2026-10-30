import { scrubPosthogEvent } from '../../register-posthog';
import { isLinkRoute, scrubDeep, scrubText, scrubUrl } from './link-privacy';
import { withSentryLinkPrivacy } from './sentry-privacy';

const path = '/project/github.com/datatug/datatug-demo-project/sql-lessons/-/query';
const q = "SELECT 'private query + & # % 日本語';";
const address = 'https://datatug.app' + path + '?' + new URLSearchParams({ q, queryType: 'sql', connection: 'fixture', run: '1' });

describe('canonical query-link telemetry privacy', () => {
  it('drops query and type from canonical editor URLs even outside the current route', () => {
    expect(isLinkRoute(path)).toBe(true);
    expect(scrubUrl(address, false)).toBe('https://datatug.app' + path);
    expect(scrubUrl(address, true)).toBe('https://datatug.app' + path);
    expect(scrubText('queued ' + address, false)).not.toContain('queryType');
    expect(isLinkRoute(path.replace('/query', '/queries'))).toBe(false);
  });
  it('scrubs queued nested Sentry/PostHog-shaped URL values after leaving the page', () => {
    const queued = { properties: { $current_url: address }, request: { url: address }, breadcrumbs: [{ data: { to: address, 'http.query': new URL(address).search } }] };
    history.replaceState(null, '', '/home');
    const cleaned = JSON.stringify(scrubDeep(queued, false));
    expect(cleaned).not.toContain('queryType'); expect(cleaned).not.toContain('q=');
    expect(cleaned).not.toContain(encodeURIComponent(q)); expect(cleaned).not.toContain(q);
  });
  it('drops queued SDK autocapture and scrubs queued pageviews after navigation', () => {
    history.replaceState(null, '', '/home');
    expect(scrubPosthogEvent({ event: '$autocapture', properties: { $current_url: address, $el_text: q } })).toBeNull();
    const pageview = scrubPosthogEvent({ event: '$pageview', properties: { $current_url: address } });
    expect(JSON.stringify(pageview)).not.toContain('queryType');
    expect(JSON.stringify(pageview)).not.toContain('q=');
  });
  it('applies the existing Sentry beforeSend hook to canonical query addresses', async () => {
    const options = withSentryLinkPrivacy({ dsn: 'https://public@example.ingest.sentry.io/1' });
    const event = { request: { url: address }, message: 'failed at ' + address };
    const sent = options.beforeSend?.(event, {});
    expect(JSON.stringify(await sent)).not.toContain('queryType');
    expect(JSON.stringify(await sent)).not.toContain('q=');
  });
});
