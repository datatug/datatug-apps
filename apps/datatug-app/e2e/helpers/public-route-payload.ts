import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  BrowserContext,
  Page,
  Request,
  TestInfo,
} from '@playwright/test';

/**
 * Encoded-transfer measurement for the public (signed-out) production routes.
 *
 * The budget is the real cold HTTP transfer of one page load: the encoded response body plus its response
 * headers, summed from Playwright's `request.sizes().responseBodySize` and `responseHeadersSize`. It is NOT the decoded JavaScript/HTML size, and it is NOT the
 * uncompressed size of a development bundle. `responseBodySize` is reported separately as the encoded body
 * total, and decoded sizes are recorded only where Chromium exposes the decoded body.
 *
 * A measurement that cannot be completed fails closed: an unavailable or negative size, a browser-cache hit,
 * a service-worker response, an unfinished one-shot request, any failed one-shot request (whatever its origin),
 * zero scripts, or any database-engine download (WASM, PGlite data, engine worker) is a violation. The report
 * is still written and attached so a failure names the exact resources.
 */

/** The approved cold-transfer budget for each public route. Never raise this automatically. */
export const PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES = 2_500_000;

/** Observation after the route is visibly rendered, to catch late eager imports and background requests. */
export const PUBLIC_ROUTE_OBSERVATION_WINDOW_MS = 3_000;

/** Bounded grace for the last requests to be measured; the whole test stays under the existing timeout. */
const SETTLE_TIMEOUT_MS = 15_000;

/** Do not pull a huge decoded body just for reporting; the encoded transfer is already measured. */
const DECODE_LIMIT_BYTES = 8 * 1024 * 1024;

const PAYLOAD_REPORT_DIR = path.resolve(
  __dirname,
  '../../../../coverage/apps/datatug-app-e2e/payload',
);

type ResourceSizes = Awaited<ReturnType<Request['sizes']>>;

function responseTransferBytes(sizes: ResourceSizes | undefined): number {
  return bytes(sizes?.responseBodySize) + bytes(sizes?.responseHeadersSize);
}

export type PayloadCategory =
  | 'document'
  | 'script'
  | 'stylesheet'
  | 'font'
  | 'image'
  | 'engine'
  | 'other';

/**
 * A real engine download/initialization on a public route. A mere loader/metadata string in JavaScript does
 * not match: only an actual HTTP(S) request URL does. Any `.wasm` response is refused as well as the specific
 * SQLite, DuckDB and PGlite files and their known worker names.
 */
const ENGINE_PATTERNS: readonly RegExp[] = [
  /\.wasm(?:$|[?#])/i,
  /(?:^|\/)(?:pglite|initdb)\.wasm(?:$|[?#])/i,
  /pglite\.data(?:$|[?#])/i,
  /(?:^|\/)engines?\/(?:duckdb|pglite|sqlite)(?:\/|$)/i,
  /\/_querydock\/engines\//i,
  /duckdb-(?:eh|mvp)\.wasm/i,
  /duckdb-blocking\.mjs/i,
  /postgres-parser\.mjs/i,
  /libpg-query\.wasm/i,
  /sql-wasm\.wasm/i,
  /sqlite3\.wasm/i,
  /(?:^|\/)(?:duckdb|postgres|sqlite)\.worker(?:[-.]|$)/i,
  /(?:^|[-/])querydock-(?:duckdb|postgres|sqlite)(?:[-.]|$)/i,
];

export function isEngineRequest(url: string): boolean {
  return ENGINE_PATTERNS.some((pattern) => pattern.test(url));
}

/** Anonymous resource identity: origin + path, never the query string, fragment, headers or credentials. */
function anonymousUrl(raw: string): string | undefined {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  return `${url.origin}${url.pathname || '/'}`;
}

function categoryOf(resourceType: string, url: string): PayloadCategory {
  if (isEngineRequest(url)) return 'engine';
  switch (resourceType) {
    case 'document':
      return 'document';
    case 'script':
      return 'script';
    case 'stylesheet':
      return 'stylesheet';
    case 'font':
      return 'font';
    case 'image':
      return 'image';
    default:
      return 'other';
  }
}

function isOneShot(resourceType: string): boolean {
  return resourceType !== 'websocket' && resourceType !== 'eventsource';
}

function isTextual(category: PayloadCategory, contentType?: string): boolean {
  if (category === 'document' || category === 'script' || category === 'stylesheet') return true;
  const type = (contentType ?? '').split(';')[0].trim().toLowerCase();
  return (
    type.startsWith('text/') ||
    type === 'application/json' ||
    type === 'image/svg+xml' ||
    type === 'application/javascript'
  );
}

interface TrackedRequest {
  request: Request;
  url: string;
  method: string;
  resourceType: string;
  category: PayloadCategory;
  sameOrigin: boolean;
  outcome: 'pending' | 'finished' | 'failed';
  status?: number;
  contentType?: string;
  failure?: string;
  fromServiceWorker?: boolean;
  sizes?: ResourceSizes;
  sizesError?: string;
  invalidMeasurements: string[];
  decodedBytes?: number;
  decodedError?: string;
}

export interface PayloadCategoryReport {
  count: number;
  transferBytes: number;
  encodedBodyBytes: number;
  decodedBytes: number;
  decodedRequests: number;
  decodedUnavailable: number;
}

export interface PayloadResourceReport {
  url: string;
  category: PayloadCategory;
  resourceType: string;
  status?: number;
  transferBytes: number;
  encodedBodyBytes: number;
  responseHeadersBytes: number;
  decodedBytes?: number;
}

export interface PublicRoutePayloadReport {
  status: 'PASS' | 'FAIL';
  route: string;
  path: string;
  measuredAt: string;
  origin: string;
  budgetBytes: number;
  transferBytes: number;
  encodedBodyBytes: number;
  responseHeadersBytes: number;
  decodedBytes: number;
  decodedComplete: boolean;
  requestCount: number;
  categories: Record<PayloadCategory, PayloadCategoryReport>;
  largest: PayloadResourceReport[];
  engineRequests: { url: string; resourceType: string }[];
  violations: string[];
  measurement: {
    scope: string;
    transferDefinition: string;
    decodedDefinition: string;
    observationWindowMs: number;
    cacheDisabled: boolean;
    serviceWorkersBlocked: boolean;
    cacheServedRequests: string[];
    pendingRequests: string[];
    crossOriginRequests: number;
  };
  requests: PayloadResourceReport[];
  requestsOmitted: number;
}

function emptyCategory(): PayloadCategoryReport {
  return {
    count: 0,
    transferBytes: 0,
    encodedBodyBytes: 0,
    decodedBytes: 0,
    decodedRequests: 0,
    decodedUnavailable: 0,
  };
}

function bytes(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function describeRequest(row: TrackedRequest): string {
  return `${row.method} ${row.url} (${row.resourceType})`;
}

/** Trim any URL in a violation message down to the anonymous origin+path form. */
function sanitizeText(text: string): string {
  return text.replace(/https?:\/\/[^\s)"']+/gi, (match) => {
    try {
      const url = new URL(match);
      return `${url.origin}${url.pathname}`;
    } catch {
      return match;
    }
  });
}

export class PublicRoutePayloadMonitor {
  private readonly rows: TrackedRequest[] = [];
  private readonly byRequest = new Map<Request, TrackedRequest>();
  private readonly tasks = new Set<Promise<void>>();
  private readonly cacheServed: string[] = [];
  private readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  private track(task: Promise<void>): void {
    this.tasks.add(task);
    void task.finally(() => this.tasks.delete(task)).catch(() => undefined);
  }

  attach(context: BrowserContext): void {
    context.on('request', (request) => {
      const url = anonymousUrl(request.url());
      if (!url) return;
      const resourceType = request.resourceType();
      const row: TrackedRequest = {
        request,
        url,
        method: request.method(),
        resourceType,
        category: categoryOf(resourceType, url),
        sameOrigin: url.startsWith(`${this.origin}/`) || url === this.origin,
        outcome: 'pending',
        invalidMeasurements: [],
      };
      this.rows.push(row);
      this.byRequest.set(request, row);
    });

    context.on('response', (response) => {
      const row = this.byRequest.get(response.request());
      if (!row) return;
      row.fromServiceWorker = response.fromServiceWorker();
      row.status = response.status();
      row.contentType = response.headers()['content-type'];
    });

    context.on('requestfinished', (request) => {
      const row = this.byRequest.get(request);
      if (!row) return;
      row.outcome = 'finished';
      this.track(
        (async () => {
          const response = await request.response();
          row.status ??= response?.status();
          row.contentType ??= response?.headers()['content-type'];
          try {
            row.sizes = await request.sizes();
          } catch (error) {
            row.sizesError = error instanceof Error ? error.message : String(error);
            return;
          }
          const sizes = row.sizes;
          for (const field of [
            'responseBodySize',
            'responseHeadersSize',
            'requestBodySize',
            'requestHeadersSize',
          ] as const) {
            const value = sizes[field];
            if (!Number.isFinite(value) || value < 0) {
              row.invalidMeasurements.push(`${field}=${String(value)}`);
            }
          }
        })(),
      );
    });

    context.on('requestfailed', (request) => {
      const row = this.byRequest.get(request);
      if (!row) return;
      row.outcome = 'failed';
      row.failure = request.failure()?.errorText ?? 'request failed';
    });
  }

  /** Record a CDP-confirmed cache hit; a cold measurement cannot include one. */
  recordCacheServed(url: string): void {
    const anonymous = anonymousUrl(url);
    this.cacheServed.push(anonymous ?? 'unknown cached request');
  }

  pending(): TrackedRequest[] {
    return this.rows.filter(
      (row) => row.outcome === 'pending' && isOneShot(row.resourceType),
    );
  }

  async drain(): Promise<void> {
    while (this.tasks.size > 0) await Promise.all([...this.tasks]);
  }

  /**
   * Wait (bounded) for every one-shot request to finish. Returns the URLs still pending; `finalize` turns
   * those into a violation rather than silently dropping bytes.
   */
  async waitForSettled(timeoutMs = SETTLE_TIMEOUT_MS): Promise<TrackedRequest[]> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await this.drain();
      if (this.pending().length === 0) return [];
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await this.drain();
    return this.pending();
  }

  async finalize(options: {
    route: string;
    path: string;
    observationWindowMs?: number;
  }): Promise<PublicRoutePayloadReport> {
    await this.drain();

    const violations: string[] = [];
    const pending = this.pending();
    const cacheServedCount = this.cacheServed.length;
    if (pending.length) {
      violations.push(
        `unfinished requests make the transfer measurement incomplete: ${pending
          .map(describeRequest)
          .join(', ')}`,
      );
    }
    if (this.cacheServed.length) {
      violations.push(
        `the browser cache answered requests; this is not a cold measurement: ${this.cacheServed.join(', ')}`,
      );
    }

    const fromServiceWorker = this.rows.filter((row) => row.fromServiceWorker);
    if (fromServiceWorker.length) {
      violations.push(
        `service-worker responses are not a cold network measurement: ${fromServiceWorker
          .map(describeRequest)
          .join(', ')}`,
      );
    }

    const documents = this.rows.filter(
      (row) => row.category === 'document' && row.outcome === 'finished',
    );
    if (documents.length !== 1) {
      violations.push(
        `expected exactly one document response, saw ${documents.length}: ${documents
          .map(describeRequest)
          .join(', ')}`,
      );
    } else {
      const document = documents[0];
      if (document.status !== 200) violations.push(`document response is HTTP ${String(document.status)}`);
      if (!/^text\/html/i.test(document.contentType ?? '')) {
        violations.push(`document content type is ${document.contentType ?? 'missing'}`);
      }
    }

    const scripts = this.rows.filter(
      (row) => row.category === 'script' && row.outcome === 'finished',
    );
    if (!scripts.length) violations.push('no JavaScript was loaded by the public route');
    else if (!scripts.some((row) => bytes(row.sizes?.responseBodySize) > 0)) {
      violations.push('every JavaScript response is zero bytes');
    }

    // Decode only textual resources, and only after the encoded measurement is complete. A missing decoded
    // body is reported, not treated as a transfer failure.
    for (const row of this.rows) {
      if (row.outcome !== 'finished' || row.category === 'engine') continue;
      if (!isTextual(row.category, row.contentType)) continue;
      if ((row.sizes?.responseBodySize ?? 0) > DECODE_LIMIT_BYTES) {
        row.decodedError = `decoded body not read (encoded body above ${DECODE_LIMIT_BYTES} bytes)`;
        continue;
      }
      try {
        const response = await row.request.response();
        if (!response) throw new Error('no response object');
        if (response.status() >= 300) throw new Error(`HTTP ${response.status()} has no decoded body`);
        row.decodedBytes = (await response.body()).byteLength;
      } catch (error) {
        row.decodedError = error instanceof Error ? error.message : String(error);
      }
    }

    // The decode reads above yield to browser events; a request that started after the settle check would
    // otherwise be silently missing from the transfer total.
    await this.drain();
    if (this.cacheServed.length > cacheServedCount) {
      violations.push(
        `the browser cache answered late requests: ${this.cacheServed.slice(cacheServedCount).join(', ')}`,
      );
    }
    for (const row of this.pending()) {
      if (!pending.includes(row)) {
        violations.push(`request started after the settle check: ${describeRequest(row)}`);
      }
    }

    // Validate terminal outcomes only after the last drain/decode await: a failure that arrives while a
    // decoded body is being read must still fail closed. Every failed one-shot request is a violation,
    // whatever its origin; long-lived websocket/eventsource connections are exempt. An engine request is
    // forbidden regardless of its outcome, including one that appears late.
    for (const row of this.rows) {
      if (row.outcome === 'failed' && isOneShot(row.resourceType)) {
        violations.push(
          `failed one-shot request ${describeRequest(row)}: ${row.failure ?? 'no failure detail'}`,
        );
      }
      if (row.outcome === 'finished') {
        if (!row.sizes) {
          violations.push(
            `no encoded transfer measurement for ${describeRequest(row)}${row.sizesError ? `: ${row.sizesError}` : ''}`,
          );
        } else if (row.invalidMeasurements.length) {
          violations.push(
            `unavailable/negative size for ${describeRequest(row)}: ${row.invalidMeasurements.join(', ')}`,
          );
        } else if (responseTransferBytes(row.sizes) < 1) {
          violations.push(
            `zero encoded transfer for an HTTP response: ${describeRequest(row)}`,
          );
        }
        if (row.sameOrigin && typeof row.status === 'number' && row.status >= 400) {
          violations.push(`same-origin response failed with HTTP ${row.status}: ${describeRequest(row)}`);
        }
      }
    }

    const engine = this.rows.filter((row) => row.category === 'engine');
    if (engine.length) {
      violations.push(
        `database engine download/initialization on a public route: ${engine
          .map(describeRequest)
          .join(', ')}`,
      );
    }

    const categories = {
      document: emptyCategory(),
      script: emptyCategory(),
      stylesheet: emptyCategory(),
      font: emptyCategory(),
      image: emptyCategory(),
      engine: emptyCategory(),
      other: emptyCategory(),
    } satisfies Record<PayloadCategory, PayloadCategoryReport>;

    let transferBytes = 0;
    let encodedBodyBytes = 0;
    let responseHeadersBytes = 0;
    let decodedBytes = 0;
    for (const row of this.rows) {
      const category = categories[row.category];
      category.count += 1;
      const transfer = responseTransferBytes(row.sizes);
      const encodedBody = bytes(row.sizes?.responseBodySize);
      const responseHeaders = bytes(row.sizes?.responseHeadersSize);
      category.transferBytes += transfer;
      category.encodedBodyBytes += encodedBody;
      transferBytes += transfer;
      encodedBodyBytes += encodedBody;
      responseHeadersBytes += responseHeaders;
      if (row.decodedBytes !== undefined) {
        category.decodedBytes += row.decodedBytes;
        category.decodedRequests += 1;
        decodedBytes += row.decodedBytes;
      } else if (isTextual(row.category, row.contentType) || row.decodedError) {
        category.decodedUnavailable += 1;
      }
    }

    const resources = this.rows.map((row) => this.resource(row));
    const largest = [...resources]
      .sort((a, b) => b.transferBytes - a.transferBytes)
      .slice(0, 20);
    const total = resources.length;
    const requests = [...resources]
      .sort((a, b) => b.transferBytes - a.transferBytes)
      .slice(0, 200);

    if (transferBytes > PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES) {
      violations.push(
        `${options.route} encoded transfer ${transferBytes} bytes exceeds the ${PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES}-byte budget; largest: ${largest
          .slice(0, 10)
          .map((resource) => `${resource.url} ${resource.transferBytes}B (${resource.category})`)
          .join(', ')}`,
      );
    }

    const report: PublicRoutePayloadReport = {
      status: violations.length ? 'FAIL' : 'PASS',
      route: options.route,
      path: options.path,
      measuredAt: new Date().toISOString(),
      origin: this.origin,
      budgetBytes: PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES,
      transferBytes,
      encodedBodyBytes,
      responseHeadersBytes,
      decodedBytes,
      decodedComplete: Object.values(categories).every(
        (category) => category.decodedUnavailable === 0,
      ),
      requestCount: total,
      categories,
      largest,
      engineRequests: engine.map((row) => ({ url: row.url, resourceType: row.resourceType })),
      violations: violations.map(sanitizeText),
      measurement: {
        scope:
          'Playwright browser-context requests (page and dedicated-worker HTTP(S) requests), measured cold',
        transferDefinition:
          'request.sizes().responseBodySize + responseHeadersSize; encoded response payload and reported headers',
        decodedDefinition:
          'response.body().byteLength where Chromium exposes the decoded body; informational only',
        observationWindowMs: options.observationWindowMs ?? PUBLIC_ROUTE_OBSERVATION_WINDOW_MS,
        cacheDisabled: true,
        serviceWorkersBlocked: true,
        cacheServedRequests: this.cacheServed.map(sanitizeText),
        pendingRequests: this.pending().map(describeRequest),
        crossOriginRequests: this.rows.filter((row) => !row.sameOrigin).length,
      },
      requests,
      requestsOmitted: Math.max(0, total - requests.length),
    };
    return report;
  }

  private resource(row: TrackedRequest): PayloadResourceReport {
    return {
      url: row.url,
      category: row.category,
      resourceType: row.resourceType,
      status: row.status,
      transferBytes: responseTransferBytes(row.sizes),
      encodedBodyBytes: bytes(row.sizes?.responseBodySize),
      responseHeadersBytes: bytes(row.sizes?.responseHeadersSize),
      decodedBytes: row.decodedBytes,
    };
  }
}

/**
 * Install the cold-transfer monitor. The cache is disabled over CDP before any navigation and service
 * workers are blocked by the context; listeners are attached before `page.goto`.
 */
export async function installPublicRoutePayloadMonitor(
  context: BrowserContext,
  page: Page,
  options: { origin: string },
): Promise<PublicRoutePayloadMonitor> {
  const monitor = new PublicRoutePayloadMonitor(options.origin);
  monitor.attach(context);

  const cdp = await context.newCDPSession(page);
  const cdpUrls = new Map<string, string>();
  cdp.on('Network.requestWillBeSent', (event) => {
    cdpUrls.set(event.requestId, event.request.url);
  });
  cdp.on('Network.requestServedFromCache', (event) => {
    monitor.recordCacheServed(cdpUrls.get(event.requestId) ?? 'unknown cached request');
  });
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.clearBrowserCache');
  return monitor;
}

/** The failure message names the largest real resources, so a regression is actionable without a rerun. */
export function payloadFailureMessage(report: PublicRoutePayloadReport): string {
  const largest = report.largest
    .slice(0, 10)
    .map((resource) => `${resource.url} ${resource.transferBytes}B (${resource.category})`)
    .join(', ');
  const perCategory = (Object.keys(report.categories) as PayloadCategory[])
    .map((category) => {
      const value = report.categories[category];
      return `${category}=${value.transferBytes}B/${value.count}`;
    })
    .join(' ');
  return [
    `${report.route} encoded transfer ${report.transferBytes}B (budget ${report.budgetBytes}B)`,
    `per category: ${perCategory}`,
    `largest: ${largest || '(none)'}`,
    `violations: ${report.violations.join(' | ') || '(none)'}`,
  ].join('; ');
}

/** Write the small per-route JSON under coverage and attach the same file to the Playwright report. */
export async function persistPublicRoutePayloadReport(
  report: PublicRoutePayloadReport,
  testInfo: TestInfo,
): Promise<string> {
  if (!/^[a-z0-9-]+$/.test(report.route)) {
    throw new Error(`Unsafe payload report route name: ${report.route}`);
  }
  await mkdir(PAYLOAD_REPORT_DIR, { recursive: true });
  const file = path.join(PAYLOAD_REPORT_DIR, `${report.route}.json`);
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  await testInfo.attach(`public-route-payload-${report.route}.json`, {
    path: file,
    contentType: 'application/json',
  });
  return file;
}
