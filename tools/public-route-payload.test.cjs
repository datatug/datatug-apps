// Focused unit tests for the public-route payload monitor.
// Run: node --test tools/public-route-payload.test.cjs
//
// The test loads the real helper source (not a copy) so the assertions cover the shipped monitor. The helper
// only imports node:fs/promises and node:path at runtime; its Playwright imports are type-only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const helperPath = path.join(
  __dirname,
  '..',
  'apps',
  'datatug-app',
  'e2e',
  'helpers',
  'public-route-payload.ts',
);
const compiledHelper = ts.transpileModule(readFileSync(helperPath, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
  fileName: helperPath,
}).outputText;
const helperModule = new Module(helperPath, module);
helperModule.filename = helperPath;
helperModule.paths = Module._nodeModulePaths(path.dirname(helperPath));
helperModule._compile(compiledHelper, helperPath);
const { PublicRoutePayloadMonitor } = helperModule.exports;

const ORIGIN = 'https://app.example.com';
const HTML = '<!doctype html><html><body>public route</body></html>';
const SCRIPT = 'console.log("public route");';

class FakeRequest {
  constructor({ url, resourceType, method = 'GET', sizes, failure, response }) {
    this.urlValue = url;
    this.resourceTypeValue = resourceType;
    this.methodValue = method;
    this.sizesValue = sizes;
    this.failureValue = failure;
    this.responseValue = response;
    this.sizesCalls = 0;
  }

  url() {
    return this.urlValue;
  }

  method() {
    return this.methodValue;
  }

  resourceType() {
    return this.resourceTypeValue;
  }

  failure() {
    return this.failureValue ? { errorText: this.failureValue } : null;
  }

  async sizes() {
    this.sizesCalls += 1;
    if (this.sizesValue instanceof Error) throw this.sizesValue;
    return this.sizesValue;
  }

  async response() {
    return this.responseValue;
  }
}

function fakeResponse(
  request,
  { status = 200, contentType, body = Buffer.alloc(0), fromServiceWorker = false } = {},
) {
  return {
    request: () => request,
    fromServiceWorker: () => fromServiceWorker,
    status: () => status,
    headers: () => (contentType === undefined ? {} : { 'content-type': contentType }),
    body: typeof body === 'function' ? body : async () => body,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup() {
  const context = new EventEmitter();
  const monitor = new PublicRoutePayloadMonitor(ORIGIN);
  monitor.attach(context);
  return { context, monitor };
}

function finish(context, options) {
  const request = new FakeRequest(options);
  request.responseValue = fakeResponse(request, options);
  context.emit('request', request);
  context.emit('response', request.responseValue);
  context.emit('requestfinished', request);
  return request;
}

function fail(context, { url, resourceType, failure = 'net::ERR_FAILED' }) {
  const request = new FakeRequest({
    url,
    resourceType,
    failure,
    sizes: new Error('sizes unavailable for a failed request'),
  });
  context.emit('request', request);
  context.emit('requestfailed', request);
  return request;
}

function baseline(context) {
  finish(context, {
    url: `${ORIGIN}/home?next=%2Fprivate#top`,
    resourceType: 'document',
    contentType: 'text/html; charset=utf-8',
    sizes: {
      responseBodySize: 1200,
      responseHeadersSize: 300,
      requestBodySize: 0,
      requestHeadersSize: 200,
    },
    body: Buffer.from(HTML),
  });
  finish(context, {
    url: `${ORIGIN}/main.js?v=1`,
    resourceType: 'script',
    contentType: 'application/javascript',
    sizes: {
      responseBodySize: 8000,
      responseHeadersSize: 400,
      requestBodySize: 0,
      requestHeadersSize: 150,
    },
    body: Buffer.from(SCRIPT),
  });
}

function delayedDocument(context) {
  const bodyStarted = deferred();
  const bodyGate = deferred();
  const request = new FakeRequest({
    url: `${ORIGIN}/home`,
    resourceType: 'document',
    sizes: {
      responseBodySize: 1200,
      responseHeadersSize: 300,
      requestBodySize: 0,
      requestHeadersSize: 200,
    },
  });
  request.responseValue = fakeResponse(request, {
    status: 200,
    contentType: 'text/html; charset=utf-8',
    body: async () => {
      bodyStarted.resolve();
      await bodyGate.promise;
      return Buffer.from(HTML);
    },
  });
  context.emit('request', request);
  context.emit('response', request.responseValue);
  context.emit('requestfinished', request);
  return { bodyStarted, bodyGate };
}

const finalize = (monitor) => monitor.finalize({ route: 'home', path: '/home' });

test('baseline: one HTML document and a non-empty script pass with real encoded totals', async () => {
  const { context, monitor } = setup();
  baseline(context);

  const report = await finalize(monitor);

  assert.equal(report.status, 'PASS', report.violations.join(' | '));
  assert.deepEqual(report.violations, []);
  assert.equal(report.transferBytes, 9900);
  assert.equal(report.encodedBodyBytes, 9200);
  assert.equal(report.responseHeadersBytes, 700);
  assert.equal(report.categories.document.count, 1);
  assert.equal(report.categories.script.count, 1);
  assert.equal(report.decodedBytes, Buffer.byteLength(HTML) + Buffer.byteLength(SCRIPT));
  assert.equal(report.decodedComplete, true);
});

test('a foreign finished response with real sizes is counted, not rejected', async () => {
  const { context, monitor } = setup();
  baseline(context);
  finish(context, {
    url: 'https://cdn.example.net/pixel.png?token=private',
    resourceType: 'image',
    contentType: 'image/png',
    sizes: {
      responseBodySize: 500,
      responseHeadersSize: 120,
      requestBodySize: 0,
      requestHeadersSize: 80,
    },
    body: Buffer.from([1, 2, 3]),
  });

  const report = await finalize(monitor);

  assert.equal(report.status, 'PASS', report.violations.join(' | '));
  assert.equal(report.measurement.crossOriginRequests, 1);
  assert.equal(report.categories.image.transferBytes, 620);
  assert.equal(report.transferBytes, 9900 + 620);
});

test('legitimate zero response-body bytes still count when headers transfer', async () => {
  const { context, monitor } = setup();
  baseline(context);
  finish(context, {
    url: `${ORIGIN}/api/empty`,
    resourceType: 'fetch',
    contentType: 'application/octet-stream',
    sizes: {
      responseBodySize: 0,
      responseHeadersSize: 120,
      requestBodySize: 0,
      requestHeadersSize: 90,
    },
    body: Buffer.alloc(0),
  });

  const report = await finalize(monitor);

  assert.equal(report.status, 'PASS', report.violations.join(' | '));
  assert.equal(report.transferBytes, 9900 + 120);
  assert.equal(report.encodedBodyBytes, 9200);
});

for (const resourceType of ['fetch', 'script', 'image']) {
  test(`a failed foreign ${resourceType} one-shot fails closed without sizes`, async () => {
    const { context, monitor } = setup();
    baseline(context);
    const rawUrl = `https://cdn.example.net/assets/${resourceType}.bin?token=secret#fragment`;
    const anonymous = `https://cdn.example.net/assets/${resourceType}.bin`;
    const failed = fail(context, { url: rawUrl, resourceType });

    const report = await finalize(monitor);

    assert.equal(failed.sizesCalls, 0);
    assert.equal(report.status, 'FAIL');
    assert.ok(
      report.violations.some(
        (violation) => violation.includes(anonymous) && /failed one-shot request/.test(violation),
      ),
      report.violations.join(' | '),
    );
    assert.ok(report.violations.every((violation) => !violation.includes('token=secret')));
    const failedReport = report.requests.find((row) => row.url === anonymous);
    assert.ok(failedReport);
    assert.equal(failedReport.transferBytes, 0);
  });
}

test('failed websocket/eventsource long-lived connections stay exempt', async () => {
  const { context, monitor } = setup();
  baseline(context);
  fail(context, { url: 'https://rt.example.net/live?token=secret', resourceType: 'websocket' });
  fail(context, { url: 'https://rt.example.net/events?token=secret', resourceType: 'eventsource' });

  const report = await finalize(monitor);

  assert.equal(report.status, 'PASS', report.violations.join(' | '));
  assert.deepEqual(report.violations, []);
});

test('an engine request is forbidden even for a long-lived resource type', async () => {
  const { context, monitor } = setup();
  baseline(context);
  finish(context, {
    url: 'https://cdn.example.net/engines/duckdb/duckdb.wasm',
    resourceType: 'websocket',
    contentType: 'application/wasm',
    sizes: {
      responseBodySize: 100,
      responseHeadersSize: 20,
      requestBodySize: 0,
      requestHeadersSize: 10,
    },
    body: Buffer.alloc(0),
  });

  const report = await finalize(monitor);

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.violations.some(
      (violation) =>
        /database engine download\/initialization/.test(violation) &&
        violation.includes('https://cdn.example.net/engines/duckdb/duckdb.wasm'),
    ),
    report.violations.join(' | '),
  );
});

test('a foreign finished response with unavailable sizes fails closed', async () => {
  const { context, monitor } = setup();
  baseline(context);
  finish(context, {
    url: 'https://cdn.example.net/font.woff2',
    resourceType: 'font',
    contentType: 'font/woff2',
    sizes: new Error('sizes unavailable'),
    body: Buffer.from([0]),
  });

  const report = await finalize(monitor);

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.violations.some(
      (violation) =>
        /no encoded transfer measurement/.test(violation) &&
        violation.includes('https://cdn.example.net/font.woff2'),
    ),
    report.violations.join(' | '),
  );
});

test('a foreign failure arriving during a decoded-body await cannot escape', async () => {
  const { context, monitor } = setup();
  const { bodyStarted, bodyGate } = delayedDocument(context);
  finish(context, {
    url: `${ORIGIN}/main.js`,
    resourceType: 'script',
    contentType: 'application/javascript',
    sizes: {
      responseBodySize: 8000,
      responseHeadersSize: 400,
      requestBodySize: 0,
      requestHeadersSize: 150,
    },
    body: Buffer.from(SCRIPT),
  });

  const finalizing = finalize(monitor);
  await bodyStarted.promise;
  fail(context, {
    url: 'https://cdn.example.net/late.js?token=secret',
    resourceType: 'script',
  });
  bodyGate.resolve();

  const report = await finalizing;

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.violations.some(
      (violation) =>
        /failed one-shot request/.test(violation) &&
        violation.includes('https://cdn.example.net/late.js'),
    ),
    report.violations.join(' | '),
  );
});

test('a late finished engine request is still forbidden', async () => {
  const { context, monitor } = setup();
  const { bodyStarted, bodyGate } = delayedDocument(context);
  finish(context, {
    url: `${ORIGIN}/main.js`,
    resourceType: 'script',
    contentType: 'application/javascript',
    sizes: {
      responseBodySize: 8000,
      responseHeadersSize: 400,
      requestBodySize: 0,
      requestHeadersSize: 150,
    },
    body: Buffer.from(SCRIPT),
  });

  const finalizing = finalize(monitor);
  await bodyStarted.promise;
  finish(context, {
    url: 'https://cdn.example.net/engines/duckdb/duckdb.wasm?token=secret',
    resourceType: 'fetch',
    contentType: 'application/wasm',
    sizes: {
      responseBodySize: 100,
      responseHeadersSize: 20,
      requestBodySize: 0,
      requestHeadersSize: 10,
    },
    body: Buffer.alloc(0),
  });
  bodyGate.resolve();

  const report = await finalizing;

  assert.equal(report.status, 'FAIL');
  assert.ok(
    report.violations.some(
      (violation) =>
        /database engine download\/initialization/.test(violation) &&
        violation.includes('https://cdn.example.net/engines/duckdb/duckdb.wasm'),
    ),
    report.violations.join(' | '),
  );
});


test('a foreign response with zero body and zero headers fails closed', async () => {
  const { context, monitor } = setup();
  baseline(context);
  finish(context, {
    url: 'https://cdn.example.net/unmeasured.js',
    resourceType: 'script',
    contentType: 'application/javascript',
    sizes: { responseBodySize: 0, responseHeadersSize: 0, requestBodySize: 0, requestHeadersSize: 80 },
    body: Buffer.from(SCRIPT),
  });
  const report = await finalize(monitor);
  assert.equal(report.status, 'FAIL');
  assert.ok(report.violations.some((violation) =>
    violation.includes('zero encoded transfer') && violation.includes('https://cdn.example.net/unmeasured.js')));
});
