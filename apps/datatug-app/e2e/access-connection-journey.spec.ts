/** Controlled connection baseline, not production or exact-object UI proof.
 * Real browser Google-emulator sign-in, product consent, published CLI/default
 * OS keyring, Core policy and native SQLite. No auth or API response injection.
 */
import { expect, test, Page, BrowserContext } from '@playwright/test';
import { spawn, ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { projectUrl } from '@datatug/project-address';

const issuer = 'https://localhost:19443/product-delegation/v1';
const realm = 'demo-datatug-access';
const children = new Set<ChildProcess>();
const productArgs = ['--auth-host', issuer, '--realm', realm];

type BootstrapDenial = 'budget' | 'body' | 'method' | 'resource' | 'origin' | 'credentials' | 'url' | 'query' | 'path';
type SignInPhase = 'login-opened' | 'popup-opened' | 'popup-ready' | 'helper-ready' | 'account-selected' | 'expected-identity-ready' | 'popup-cleanup-done';
type LocalEndpoint = 'auth-idp' | 'auth-lookup' | 'firestore-listen' | 'user-init' | 'other-local';
type ExternalDependency = 'gapi-bootstrap' | 'gapi-module' | 'widget-style' | 'widget-script' | 'google-fonts' | 'other-external';
type DiagnosticResource = 'script' | 'stylesheet' | 'document' | 'xhr' | 'fetch' | 'image' | 'font' | 'other';

// Classification never returns any URL, query, header, body or principal value.
// This observes the existing guard; it grants no additional network permission.
function localEndpoint(raw: string): LocalEndpoint | undefined {
  let url: URL;
  try { url = new URL(raw); } catch { return undefined; }
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1'].includes(url.hostname) ||
      !['19000', '19001', '19443', '19199', '19180', '19440', '19450', '9150'].includes(url.port)) return undefined;
  if (url.port === '19199' && url.pathname === '/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp') return 'auth-idp';
  if (url.port === '19199' && url.pathname === '/identitytoolkit.googleapis.com/v1/accounts:lookup') return 'auth-lookup';
  if (url.port === '19180' && url.pathname === '/google.firestore.v1.Firestore/Listen/channel') return 'firestore-listen';
  if (url.port === '19001' && url.pathname === '/v0/users/init_user_record') return 'user-init';
  return 'other-local';
}

function externalDependency(raw: string): ExternalDependency {
  let url: URL;
  try { url = new URL(raw); } catch { return 'other-external'; }
  if (url.origin === 'https://apis.google.com') {
    if (url.pathname === '/js/api.js') return 'gapi-bootstrap';
    if (url.pathname.startsWith('/_/scs/abc-static/_/js/')) return 'gapi-module';
  }
  if (url.origin === 'https://unpkg.com') {
    if (url.pathname === '/material-components-web@10/dist/material-components-web.min.css') return 'widget-style';
    if (url.pathname === '/material-components-web@10/dist/material-components-web.min.js') return 'widget-script';
  }
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') return 'google-fonts';
  return 'other-external';
}

function diagnosticResource(value: string): DiagnosticResource {
  return ['script', 'stylesheet', 'document', 'xhr', 'fetch', 'image', 'font'].includes(value)
    ? value as DiagnosticResource : 'other';
}

function externalResponseDependency(raw: string): ExternalDependency | undefined {
  let url: URL;
  try { url = new URL(raw); } catch { return undefined; }
  return ['localhost', '127.0.0.1'].includes(url.hostname) ? undefined : externalDependency(raw);
}

function networkDiagnostics() {
  const attempts = new Map<string, number>();
  const transportFailures = new Map<string, number>();
  const responses = new Map<string, number>();
  const externalResponses = new Map<string, number>();
  const externalTransportFailures = new Map<string, number>();
  const external = new Map<string, number>();
  let observed = 0;
  let omitted = 0;
  const count = (counts: Map<string, number>, key: string) => {
    // Fixed classifier/status keyspaces, and a shared finite event budget.
    if (observed === 2048) { omitted = Math.min(2048, omitted + 1); return; }
    observed++;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };
  return {
    attempt(raw: string) {
      const endpoint = localEndpoint(raw);
      if (endpoint) count(attempts, endpoint);
    },
    transportFailure(raw: string) {
      const endpoint = localEndpoint(raw), dependency = externalResponseDependency(raw);
      if (endpoint) count(transportFailures, endpoint);
      else if (dependency) count(externalTransportFailures, dependency);
    },
    response(raw: string, status: number) {
      if (!Number.isInteger(status) || status < 100 || status > 599) return;
      const endpoint = localEndpoint(raw), dependency = externalResponseDependency(raw);
      if (endpoint) count(responses, `${endpoint}:${status}`);
      else if (dependency) count(externalResponses, `${dependency}:${status}`);
    },
    external(raw: string, resource: string, continued: boolean) {
      count(external, `${externalDependency(raw)}:${diagnosticResource(resource)}:${continued ? 'continued' : 'blocked'}`);
    },
    summary: () => ({ attempts: Object.fromEntries(attempts), transportFailures: Object.fromEntries(transportFailures),
      responses: Object.fromEntries(responses), externalResponses: Object.fromEntries(externalResponses),
      externalTransportFailures: Object.fromEntries(externalTransportFailures), external: Object.fromEntries(external), observed, omitted }),
  };
}

type HelperReadiness = 'ready' | 'deadline' | 'probe-timeout' | 'probe-failed';
type PageCreationFailure = 'timeout' | 'target-closed' | 'page-closed' | 'target-crashed' | 'protocol' | 'other';

function pageCreationFailure(error: unknown): PageCreationFailure {
  // Classify only pinned Playwright names/fixed fragments in memory. Never
  // return or retain its raw error, cause, stack, browser logs or message.
  if (!(error instanceof Error)) return 'other';
  if (error.name === 'TimeoutError') return 'timeout';
  if (error.message.includes('Target page, context or browser has been closed')) return 'target-closed';
  if (error.message.includes('Page has been closed.')) return 'page-closed';
  if (error.message.includes('Target crashed') || error.message.includes('Page crashed')) return 'target-crashed';
  if (error.message.includes('Protocol error (')) return 'protocol';
  return 'other';
}

function numericBrowserVersion(value: string): string | undefined {
  return /^[0-9]{1,3}(?:\.[0-9]{1,5}){1,3}$/.test(value) ? value : undefined;
}

function pageCreationRPC(error: unknown) {
  if (!(error instanceof Error)) return 'other';
  const methods = ['Target.createTarget', 'Target.attachToTarget', 'Target.setAutoAttach', 'Page.enable', 'Runtime.enable'] as const;
  return methods.find((method) => error.message.includes(`Protocol error (${method}):`)) ?? 'other';
}

// Transport synchronization only: the emulator can buffer an earlier click.
// Never start a second read while a prior probe remains unresolved. A timed-out
// RPC is not cancelled here; the caller proceeds directly to owned teardown.
async function waitForHelper(probe: () => Promise<boolean>, budget = 30_000): Promise<HelperReadiness> {
  const deadline = performance.now() + budget;
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ready: boolean | 'probe-timeout';
    try {
      const pending = probe();
      ready = await Promise.race([
        pending,
        new Promise<'probe-timeout'>((resolve) => { timer = setTimeout(() => resolve('probe-timeout'), Math.max(0, deadline - performance.now())); }),
      ]);
    } catch { return 'probe-failed'; }
    finally { if (timer) clearTimeout(timer); }
    if (ready === 'probe-timeout') return ready;
    if (performance.now() >= deadline) return 'deadline';
    if (ready) return 'ready';
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(0, deadline - performance.now()))));
    if (performance.now() >= deadline) return 'deadline';
  }
}

function ownedHelperReady(): boolean {
  if (location.origin !== 'http://127.0.0.1:19199' || !window.opener) return false;
  const own = new URLSearchParams(location.search);
  const apiKey = own.get('apiKey'), appName = own.get('appName');
  if (!apiKey || !appName) return false;
  for (let i = 0; i < Math.min(32, window.opener.frames.length); i++) {
    try {
      const frame = window.opener.frames[i] as Window & { parentContainer?: unknown };
      if (frame.location.origin !== 'http://127.0.0.1:19199' || frame.location.pathname !== '/emulator/auth/iframe') continue;
      const query = new URLSearchParams(frame.location.search);
      if (query.get('apiKey') === apiKey && query.get('appName') === appName && frame.parentContainer != null) return true;
    } catch { /* Only matching SOP-readable owned helper frames qualify. */ }
  }
  return false;
}

async function signInDiagnostics(page: Page, popup: Page | undefined) {
  const path = new URL(page.url()).pathname;
  const route = path === '/login' || path === '/login/' ? 'login' : path === '/' || path === '/home' || path === '/home/' ? 'home' : 'other';
  const [signing, preparing, retry, accountChoice] = await Promise.all([
    page.getByText('Signing you in…', { exact: true }).isVisible(),
    page.getByText('Preparing your account…', { exact: true }).isVisible(),
    page.getByRole('button', { name: 'Retry account setup', exact: true }).isVisible(),
    page.locator('.account-choice-card').isVisible(),
  ]);
  const popupOpen = !!popup && !popup.isClosed();
  // Read-only counterpart of the pinned emulator's opener.frames matching.
  // Return bounded counts/flags only; never inspect auth state or relay payloads.
  let relayUnavailable = false;
  let relay: { openerPresent: boolean; frames: number; readable: number; matching: number; helperInitialized: boolean;
    popupAsserted: boolean; popupNoMatchingFrame: boolean; truncated: boolean } | undefined;
  try { relay = popupOpen && popup ? await popup.evaluate(() => {
    const own = new URLSearchParams(location.search);
    const apiKey = own.get('apiKey'), appName = own.get('appName');
    let frames = 0, readable = 0, matching = 0;
    let helperInitialized = false;
    // Pinned widget assert() replaces the body and applies precisely these
    // styles. Return fixed booleans only, never the error/stack or DOM text.
    const popupAsserted = document.body?.style.color === 'red' && document.body?.style.whiteSpace === 'pre';
    const popupNoMatchingFrame = popupAsserted && document.body?.textContent?.includes('Auth Emulator Internal Error: No matching frame') === true;
    const openerPresent = !!window.opener;
    let truncated = false;
    if (openerPresent) {
      frames = Math.min(32, window.opener.frames.length);
      truncated = window.opener.frames.length > 32;
      for (let i = 0; i < frames; i++) {
        try {
          const query = new URLSearchParams(window.opener.frames[i].location.search);
          readable++;
          if (apiKey && appName && query.get('apiKey') === apiKey && query.get('appName') === appName) {
            matching++;
            // Only inspect the plain helper initialization flag in a matching
            // same-origin frame; never return its handle or read auth payloads.
            helperInitialized ||= (window.opener.frames[i] as Window & { parentContainer?: unknown }).parentContainer != null;
          }
        } catch { /* Cross-origin frames are intentionally unreadable. */ }
      }
    }
    return { openerPresent, frames, readable, matching, helperInitialized, popupAsserted, popupNoMatchingFrame, truncated };
  }) : undefined; } catch { relayUnavailable = true; }
  return { route, signing, preparing, retry, accountChoice, popupOpen, relay, relayUnavailable };
}

function assertDiagnosticControls() {
  const sentinel = '?token=pd1_private_sentinel&uid=private_principal';
  const idp = `http://127.0.0.1:19199/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp${sentinel}`;
  expect(localEndpoint(idp)).toBe('auth-idp');
  expect(localEndpoint(idp.replace('signInWithIdp', 'lookup'))).toBe('auth-lookup');
  expect(localEndpoint(`http://localhost:19180/google.firestore.v1.Firestore/Listen/channel${sentinel}`)).toBe('firestore-listen');
  expect(localEndpoint(`http://127.0.0.1:19001/v0/users/init_user_record${sentinel}`)).toBe('user-init');
  expect(localEndpoint('http://localhost:19000/private_principal')).toBe('other-local');
  for (const raw of [idp.replace('127.0.0.1', '127.0.0.1.evil'), idp.replace(':19199', ':19198'), idp.replace('http:', 'file:'), 'invalid-private_sentinel']) expect(localEndpoint(raw)).toBeUndefined();
  expect(externalDependency(`https://apis.google.com/js/api.js${sentinel}`)).toBe('gapi-bootstrap');
  expect(externalDependency(`https://apis.google.com/_/scs/abc-static/_/js/private_sentinel${sentinel}`)).toBe('gapi-module');
  expect(externalDependency('https://unpkg.com/material-components-web@10/dist/material-components-web.min.css')).toBe('widget-style');
  expect(externalDependency('https://unpkg.com/material-components-web@10/dist/material-components-web.min.js')).toBe('widget-script');
  expect(externalDependency(`https://fonts.googleapis.com/css2${sentinel}`)).toBe('google-fonts');
  expect(externalDependency('https://apis.google.com.evil/js/api.js')).toBe('other-external');
  expect(diagnosticResource('private_sentinel')).toBe('other');
  expect(externalResponseDependency(idp)).toBeUndefined();
  expect(externalResponseDependency('http://localhost:19198/private_sentinel')).toBeUndefined();
  expect(externalResponseDependency('invalid-private_sentinel')).toBeUndefined();
  const counters = networkDiagnostics();
  counters.attempt(idp);
  counters.transportFailure(idp);
  counters.response(idp, 200);
  counters.response(idp, NaN);
  counters.response(idp, 700);
  counters.response(idp, 200.5);
  counters.response(`https://apis.google.com/js/api.js${sentinel}`, 200);
  counters.transportFailure(`https://apis.google.com/js/api.js${sentinel}`);
  counters.attempt('https://private_sentinel.invalid/');
  counters.transportFailure('http://localhost:19198/private_sentinel');
  counters.response('http://localhost:19198/private_sentinel', 200);
  counters.external(`https://private_sentinel.invalid/${sentinel}`, 'private_sentinel', false);
  expect(counters.summary()).toEqual({ attempts: { 'auth-idp': 1 }, transportFailures: { 'auth-idp': 1 },
    responses: { 'auth-idp:200': 1 }, externalResponses: { 'gapi-bootstrap:200': 1 },
    externalTransportFailures: { 'gapi-bootstrap': 1 }, external: { 'other-external:other:blocked': 1 }, observed: 6, omitted: 0 });
  expect(JSON.stringify(counters.summary())).not.toContain('private');
  for (let i = 0; i < 4096; i++) counters.response(idp, 200);
  expect(counters.summary()).toMatchObject({ responses: { 'auth-idp:200': 2043 }, observed: 2048, omitted: 2048 });
  const timeout = new Error('private-sentinel');
  timeout.name = 'TimeoutError';
  expect(pageCreationFailure(timeout)).toBe('timeout');
  for (const [message, expected] of [
    ['Target page, context or browser has been closed\nprivate-sentinel', 'target-closed'],
    ['Page has been closed. private-sentinel', 'page-closed'],
    ['Target crashed private-sentinel', 'target-crashed'],
    ['Page crashed private-sentinel', 'target-crashed'],
    ['Protocol error (Target.createTarget): private-sentinel', 'protocol'],
    ['private-sentinel', 'other'],
  ]) expect(pageCreationFailure(new Error(message))).toBe(expected);
  expect(pageCreationFailure({ message: 'private-sentinel' })).toBe('other');
  for (const method of ['Target.createTarget', 'Target.attachToTarget', 'Target.setAutoAttach', 'Page.enable', 'Runtime.enable']) {
    expect(pageCreationRPC(new Error(`Protocol error (${method}): private-sentinel`))).toBe(method);
  }
  expect(pageCreationRPC(new Error('Protocol error (private-sentinel): private-sentinel'))).toBe('other');
  expect(pageCreationRPC('private-sentinel')).toBe('other');
  expect(numericBrowserVersion('156.0.8078.4')).toBe('156.0.8078.4');
  for (const value of ['Chrome/156.0.8078.4', 'private-sentinel', '1.2 private-sentinel', '1.2.3.4.5', '1234.1']) expect(numericBrowserVersion(value)).toBeUndefined();
}

async function assertHelperWaitControls() {
  let active = 0, maximum = 0, calls = 0;
  expect(await waitForHelper(async () => {
    active++;
    maximum = Math.max(maximum, active);
    await Promise.resolve();
    active--;
    return ++calls === 2;
  })).toBe('ready');
  expect({ calls, maximum }).toEqual({ calls: 2, maximum: 1 });
  let stalledCalls = 0;
  expect(await waitForHelper(() => { stalledCalls++; return new Promise<boolean>(() => undefined); }, 0)).toBe('probe-timeout');
  expect(stalledCalls).toBe(1);
  expect(await waitForHelper(async () => false, 0)).toBe('deadline');
  expect(await waitForHelper(async () => { throw new Error('private-sentinel'); })).toBe('probe-failed');
}

function staticBootstrapBudget(onDeny?: (reason: BootstrapDenial) => void) {
  let remaining = 8;
  const deny = (reason: BootstrapDenial) => {
    onDeny?.(reason);
    return false;
  };
  return (raw: string, method: string, resource: string, headers: Record<string, string>, hasBody = false) => {
    // The real Firebase popup resolver and Auth Emulator helper iframe load
    // api.js, then gapi.iframes. Official api.js builds this abc-static path.
    // No authentication/API endpoint, credentials or arbitrary Google script.
    if (remaining === 0) return deny('budget');
    if (hasBody) return deny('body');
    if (method !== 'GET') return deny('method');
    if (resource !== 'script') return deny('resource');
    if (!/^https:\/\/apis\.google\.com(?::443)?\//.test(raw)) return deny('origin');
    if (Object.keys(headers).some((key) => /authorization|authentication|cookie|token|credential|secret|api[-_]?key|^x-.*auth/i.test(key))) return deny('credentials');
    let url: URL;
    try { url = new URL(raw); } catch { return deny('url'); }
    if (url.origin !== 'https://apis.google.com' || url.username || url.password || url.hash) return deny('origin');
    const entries: [string, string][] = [];
    url.searchParams.forEach((value, key) => entries.push([key, value]));
    const names = entries.map(([key]) => key);
    if (new Set(names).size !== names.length) return deny('query');
    if (url.pathname === '/js/api.js') {
      if (entries.some(([key, value]) => key !== 'onload' || !/^__iframefcb[0-9]{1,6}$/.test(value))) return deny('query');
    } else {
      // Generated by official api.js: za()/ya(), gapi.load('gapi.iframes').
      const module = /^\/_\/scs\/abc-static\/_\/js\/k=gapi\.lb\.[A-Za-z0-9_.-]+\/m=gapi_iframes\/rt=j\/sv=1\/d=1\/ed=1(?:\/am=[A-Za-z0-9_-]+)?\/rs=[A-Za-z0-9_-]+(?:\/t=[A-Za-z0-9_-]+)?\/cb=gapi\.loaded_[0-9]+$/;
      if (!module.test(url.pathname)) return deny('path');
      if (entries.some(([key, value]) =>
        !((key === 'le' && ['scs', 'scs,fedcm_migration_mod'].includes(value)) ||
          (key === 'ol' && /^[0-8]$/.test(value))))) return deny('query');
    }
    remaining--;
    return true;
  };
}

function assertStaticBootstrapControls() {
  const script = 'https://apis.google.com/js/api.js';
  const module = 'https://apis.google.com/_/scs/abc-static/_/js/k=gapi.lb.en.fixture/m=gapi_iframes/rt=j/sv=1/d=1/ed=1/rs=fixture/cb=gapi.loaded_0';
  const allowed = staticBootstrapBudget();
  expect(allowed(script, 'GET', 'script', {})).toBe(true);
  expect(allowed(`${script}?onload=__iframefcb123456`, 'GET', 'script', {})).toBe(true);
  expect(allowed(module, 'GET', 'script', {})).toBe(true);
  expect(allowed(`${module}?le=scs,fedcm_migration_mod&ol=1`, 'GET', 'script', {})).toBe(true);
  for (const raw of [script.replace('https:', 'http:'), script.replace('.com/', '.com.evil/'),
    script.replace('apis.google.com', 'user@apis.google.com'), 'https://@apis.google.com/js/api.js', script.replace('.com/', '.com:444/'),
    script.replace('.com/', '@apis.google.com/'), `${script}#fragment`, `${script}?access_token=sentinel`, `${script}?token=pd1_sentinel`,
    `${script}?onload=__iframefcb1&onload=__iframefcb2`, `${script}?onload=arbitrary`,
    'https://apis.google.com/oauth2/token', 'https://accounts.google.com/o/oauth2/auth',
    module.replace('m=gapi_iframes', 'm=client'), module.replace('abc-static', 'other-static'),
    `${module}?credential=sentinel`, `${module}?le=pd1_sentinel`, `${module}?ol=123456`, `${module}/other`]) {
    expect(staticBootstrapBudget()(raw, 'GET', 'script', {})).toBe(false);
  }
  for (const method of ['POST', 'PUT', 'DELETE']) expect(staticBootstrapBudget()(script, method, 'script', {})).toBe(false);
  for (const resource of ['document', 'fetch', 'xhr', 'image']) expect(staticBootstrapBudget()(script, 'GET', resource, {})).toBe(false);
  for (const header of ['Authorization', 'cookie', 'Proxy-Authorization', 'X-Goog-Api-Key', 'X-Auth-User', 'X-Access-Token']) expect(staticBootstrapBudget()(script, 'GET', 'script', { [header]: 'sentinel' })).toBe(false);
  expect(staticBootstrapBudget()(script, 'GET', 'script', {}, true)).toBe(false);
  const capped = staticBootstrapBudget();
  for (let i = 0; i < 8; i++) expect(capped(script, 'GET', 'script', {})).toBe(true);
  expect(capped(script, 'GET', 'script', {})).toBe(false);
  const reasons: BootstrapDenial[] = [];
  const diagnosed = staticBootstrapBudget((reason) => reasons.push(reason));
  expect(diagnosed(`${script}?token=pd1_sentinel`, 'GET', 'script', {})).toBe(false);
  expect(diagnosed(script, 'GET', 'script', { Authorization: 'sentinel' })).toBe(false);
  expect(diagnosed(script, 'GET', 'script', {}, true)).toBe(false);
  expect(reasons).toEqual(['query', 'credentials', 'body']);
}

function required(name: string): string {
  const value = process.env[name];
  if (!value || !isAbsolute(value)) throw new Error(`Missing owned ${name}`);
  return value;
}

// Only anonymous pipes carry CLI output. Never pass raw diagnostics to an
// assertion/reporter: a failed login can contain the one-time code or URL.
function cli(args: string[], login = false) {
  const child = spawn(required('DATATUG_ACCESS_CLI'), args, {
    env: {
      ...process.env,
      SSL_CERT_FILE: required('DATATUG_ACCESS_CA'),
      PATH: required('DATATUG_ACCESS_EMPTY_BIN'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let output = '';
  let missing = false;
  let keyring = false;
  let member = false;
  let seen = 0;
  let errorTail = '';
  let resolveCode: (code: string) => void;
  let rejectCode: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // Non-login commands do not consume this promise.
  void code.catch(() => undefined);
  let codeFound = false;
  const timer = setTimeout(() => child.kill('SIGTERM'), login ? 90_000 : 30_000);
  const killTimer = setTimeout(() => child.kill('SIGKILL'), login ? 95_000 : 35_000);
  child.stdout.on('data', (chunk: Buffer) => {
    seen += chunk.length;
    if (seen > 65_536) return void child.kill('SIGKILL');
    output += chunk.toString('utf8');
    if (login) {
      const match = /Copy this one-time code: ([A-Z0-9-]+)\r?\n/.exec(output);
      if (match && !codeFound) {
        codeFound = true;
        resolveCode(match[1]);
      }
      keyring ||= output.includes('operating system keyring (product-only)');
      member ||= output.includes('Product login active as protected_project_member.');
      // A bounded rolling buffer handles split pipe chunks without a disk file.
      output = output.slice(-4096);
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    seen += chunk.length;
    if (seen > 65_536) child.kill('SIGKILL');
    errorTail = (errorTail + chunk.toString('utf8')).slice(-128);
    missing ||= errorTail.includes('credential not found');
  });
  const done = new Promise<{ exit: number | null; stdout: string; missing: boolean; keyring: boolean; member: boolean }>((resolve, reject) => {
    child.on('error', () => reject(new Error('CLI could not start')));
    child.on('close', (exit) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      children.delete(child);
      rejectCode(new Error('CLI did not supply a sign-in code'));
      const stdout = login ? '' : output;
      output = '';
      errorTail = '';
      resolve({ exit, stdout, missing, keyring, member });
    });
  });
  void done.catch(() => undefined);
  return { code, done };
}

async function googleSignIn(page: Page, email: string, uid: string, progress: (phase: SignInPhase) => void,
  diagnose: (snapshot: Awaited<ReturnType<typeof signInDiagnostics>> | { unavailable: true }) => void) {
  let google: Page | undefined;
  let helperProbeTimedOut = false;
  try {
    await page.goto('/login');
    progress('login-opened');
    const popup = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Login with Google', exact: true }).click();
    google = await popup;
    progress('popup-opened');
    // The emulator renders account rows before the bottom inline script attaches
    // their real click listeners. Popup availability alone does not mean ready.
    await google.waitForLoadState('domcontentloaded', { timeout: 15_000 });
    progress('popup-ready');
    // Adds at most30s before the real account click; this is not an auth/ACK
    // assertion. Avoid the emulator's early-click buffering path explicitly.
    const helperPopup = google;
    const helper = await waitForHelper(() => helperPopup.evaluate(ownedHelperReady));
    helperProbeTimedOut = helper === 'probe-timeout';
    if (helper !== 'ready') throw new Error('Owned emulator helper was not ready before account selection');
    progress('helper-ready');
    // Actual Firebase Auth Emulator account chooser, using its seeded Google
    // accounts. No password substitution or Firebase/session-storage injection.
    await google.locator('.js-reuse-account').filter({ hasText: email }).click();
    progress('account-selected');
    const deadline = Date.now() + 15_000;
    const remaining = () => {
      const milliseconds = deadline - Date.now();
      if (milliseconds <= 0) throw new Error('Expected fixture identity readiness budget exhausted');
      return milliseconds;
    };
    const account = page.getByTestId('header-user-menu');
    await expect(account).toBeVisible({ timeout: remaining() });
    // c122 imports DisplayName(uid). This checks that expected fixture label;
    // real server decision and CLI-principal assertions remain independent.
    await expect(account).toHaveAttribute('aria-label', `Open user menu for ${uid}`, { timeout: remaining() });
    progress('expected-identity-ready');
    // Firebase deliberately treats window.close as best-effort. Close only our
    // remaining owned popup after readiness, without substituting auth state.
    if (!google.isClosed()) await google.close();
    expect(google.isClosed()).toBe(true);
    progress('popup-cleanup-done');
  } finally {
    // Observation must not replace the real sign-in result or prevent cleanup.
    // Only the observation has this small cap; auth readiness keeps its exact
    // existing budget. A stalled read is abandoned before context teardown.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      diagnose(helperProbeTimedOut ? { unavailable: true } : await Promise.race([
        signInDiagnostics(page, google),
        new Promise<{ unavailable: true }>((resolve) => { timer = setTimeout(() => resolve({ unavailable: true }), 1000); }),
      ]));
    }
    catch { diagnose({ unavailable: true }); }
    finally { if (timer) clearTimeout(timer); }
  }
}

async function signOut(page: Page) {
  const visibleLogout = page.locator('[title="Sign-out"]:visible');
  if (!(await visibleLogout.count())) {
    await page.getByTestId('header-user-menu').click();
  }
  await expect(visibleLogout).toHaveCount(1);
  await visibleLogout.click();
  await expect(page.getByTestId('header-user-menu')).toHaveCount(0);
  await expect(page.getByTestId('home-sign-in')).toBeVisible();
}

async function select(page: Page, label: string, value: string) {
  await page.locator(`ion-select[label="${label}"]`).click();
  await page.getByRole('radio', { name: value, exact: true }).click();
}

async function consent(page: Page) {
  const login = cli(['auth', 'product', 'login', ...productArgs], true);
  try {
    // Never place this value in test.step, an assertion, URL, screenshot or log.
    let code = await login.code;
    await page.goto('/access-device-consent');
    await page.locator('ion-input[label="Sign-in code"] input').fill(code);
    code = '';
    await page.getByRole('button', { name: 'Review request', exact: true }).click();
    await page.getByRole('button', { name: 'Approve sign-in', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Sign-in approved. Return to your terminal.');
    const result = await login.done;
    if (result.exit !== 0 || !result.keyring || !result.member) throw new Error('login failed');
  } catch {
    // Playwright call logs on a failed fill can quote the one-time code.
    throw new Error('Normal CLI/browser consent did not complete');
  }
}

test('request, approve, native read, revoke and cold reload', async ({ browser, request }) => {
  const contexts: BrowserContext[] = [];
  const denials = new Map<BootstrapDenial, number>();
  const network = networkDiagnostics();
  const signIns: object[] = [];
  const pageLifecycle = {
    version: numericBrowserVersion(browser.version()), initiallyConnected: browser.isConnected(),
    disconnected: 0, contexts: 0, contextCloses: 0, pages: 0, pageCloses: 0, pageCrashes: 0,
    firstPageAttempted: false, firstPageCreated: false,
    firstPageFailure: undefined as PageCreationFailure | undefined,
    firstPageRPC: undefined as ReturnType<typeof pageCreationRPC> | undefined,
    connectedAtFailure: undefined as boolean | undefined, contextClosedAtFailure: undefined as boolean | undefined,
  };
  const countLifecycle = (field: 'disconnected' | 'contexts' | 'contextCloses' | 'pages' | 'pageCloses' | 'pageCrashes') => {
    pageLifecycle[field] = Math.min(8, pageLifecycle[field] + 1);
  };
  const disconnected = () => countLifecycle('disconnected');
  browser.on('disconnected', disconnected);
  // Fixed milestone labels and explicitly selected non-secret evidence permit
  // diagnosis without retaining raw browser/CLI/auth diagnostics.
  const milestones: object[] = [];
  const record = (stage: string, facts: object = {}) => {
    milestones.push({ stage, at: new Date().toISOString(), ...facts });
    writeFileSync(join(required('DATATUG_ACCESS_REPORT_DIR'), 'journey.json'),
      JSON.stringify({ profile: 'controlled-connection-read', milestones }, null, 2) + '\n',
      { mode: 0o600 });
  };
  const context = async () => {
    const value = await browser.newContext();
    contexts.push(value);
    countLifecycle('contexts');
    value.on('close', () => countLifecycle('contextCloses'));
    value.on('page', (page) => {
      countLifecycle('pages');
      page.on('close', () => countLifecycle('pageCloses'));
      page.on('crash', () => countLifecycle('pageCrashes'));
    });
    const bootstrap = staticBootstrapBudget((reason) => denials.set(reason, (denials.get(reason) ?? 0) + 1));
    // Passive metadata only. No response bodies, console values or handlers
    // for auth state, relay messages or dialogs are installed.
    value.on('response', (response) => network.response(response.url(), response.status()));
    value.on('request', (request) => network.attempt(request.url()));
    value.on('requestfailed', (request) => network.transportFailure(request.url()));
    await value.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      // Real responses only. Credential-bearing auth/data requests stay local;
      // the narrow static bootstrap is needed by the real emulator popup UI.
      if (['localhost', '127.0.0.1'].includes(url.hostname)) await route.continue();
      else {
        const continued = bootstrap(request.url(), request.method(), request.resourceType(), await request.allHeaders(), request.postData() !== null);
        network.external(request.url(), request.resourceType(), continued);
        if (continued) await route.continue();
        else await route.abort('blockedbyclient');
      }
    });
    return value;
  };
  let loggedIn = false;
  try {
    record('start');
    assertStaticBootstrapControls();
    assertDiagnosticControls();
    await assertHelperWaitControls();
    const response = await request.get('/access-fixture-info');
    expect(response.ok()).toBe(true);
    const scope: { spaceID: string; projectId: string; connectionId: string } = await response.json();
    for (const value of Object.values(scope)) expect(value).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const ref = { storeId: 'firestore', ...scope };
    const access = `${projectUrl(ref, 'access')}?connectionId=${scope.connectionId}`;
    const ownerContext = await context();
    let owner: Page | undefined;
    pageLifecycle.firstPageAttempted = true;
    try {
      owner = await ownerContext.newPage();
      pageLifecycle.firstPageCreated = true;
    } catch (error) {
      pageLifecycle.firstPageFailure = pageCreationFailure(error);
      if (pageLifecycle.firstPageFailure === 'protocol') pageLifecycle.firstPageRPC = pageCreationRPC(error);
      pageLifecycle.connectedAtFailure = browser.isConnected();
      pageLifecycle.contextClosedAtFailure = ownerContext.isClosed();
    }
    if (!owner) throw new Error('Owned browser page creation failed');
    await googleSignIn(owner, 'access-owner@example.test', 'protected_project_owner', (phase) => record(`owner-${phase}`),
      (snapshot) => signIns.push({ attempt: 'owner', ...snapshot }));
    record('owner-signed-in');
    await owner.goto(access);
    await expect(owner.getByRole('button', { name: 'Save access settings', exact: true })).toBeEnabled();
    await select(owner, 'Reading policy', 'Require approved access');
    await select(owner, 'Maximum access duration', '5 minutes');
    await owner.locator('ion-select[label="Roles that can approve read access"]').click();
    await owner.getByRole('checkbox', { name: 'owner', exact: true }).check();
    await owner.keyboard.press('Escape');
    const configured = owner.waitForResponse((r) => r.url().endsWith('/datatug/access/protection') && r.request().method() === 'POST');
    await owner.getByRole('button', { name: 'Save access settings', exact: true }).click();
    const configuredResponse = await configured;
    expect(configuredResponse.ok()).toBe(true);
    expect(await configuredResponse.json()).toMatchObject({
      protection: { readPosture: 'none' }, maxReadSeconds: 300,
      allowSelfApproval: false,
      delegations: [{ roleId: 'owner', permissions: ['data.read'], maxReadSeconds: 300, allowSelfApproval: false }],
    });
    await expect(owner.getByText('Reading requires approved access.', { exact: true })).toBeVisible();
    record('require-approved-policy-saved', { scope });
    await signOut(owner);
    await ownerContext.close();

    const member = await (await context()).newPage();
    await googleSignIn(member, 'access-member@example.test', 'protected_project_member', (phase) => record(`member-${phase}`),
      (snapshot) => signIns.push({ attempt: 'member', ...snapshot }));
    record('member-signed-in');
    await consent(member);
    loggedIn = true;
    record('normal-cli-browser-consent-completed');
    const readArgs = ['db', 'get', '--space', scope.spaceID, '--project', scope.projectId,
      '--connection', scope.connectionId, '--collection', 'Customers', '--id', 'one',
      '--base-url', 'http://127.0.0.1:19001/v0/', ...productArgs];
    const before = await cli(readArgs).done;
    expect({ exit: before.exit, bytes: Buffer.byteLength(before.stdout) }).toEqual({ exit: 5, bytes: 0 });
    record('read-before-approval', { exit: before.exit, bytes: Buffer.byteLength(before.stdout) });
    await member.goto(`${projectUrl(ref, ['access', 'new'])}?connectionId=${scope.connectionId}`);
    await member.locator('ion-textarea[label="Why do you need access?"] textarea').fill('Investigate the controlled onboarding sample');
    await select(member, 'Access duration', '5 minutes');
    const created = member.waitForResponse((r) => r.url().endsWith('/datatug/access/requests') && r.request().method() === 'POST');
    await member.getByRole('button', { name: 'Submit request', exact: true }).click();
    const createdResponse = await created;
    expect(createdResponse.ok()).toBe(true);
    const requested = await createdResponse.json();
    expect(requested.grant.requestedBy.id).toBe('protected_project_member');
    expect(requested.grant.subject.id).toBe('protected_project_member');
    const grantId: string = requested.grant.id;
    expect(grantId).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const expiry: string = requested.grant.expiresAt;
    expect(Date.parse(expiry)).toBeGreaterThan(Date.now());
    await expect(member.getByTestId('access-request-state')).toHaveText('requested');
    record('request-persisted', { grantId, originalExpiresAt: expiry });
    const durable = `${projectUrl(ref, ['access', grantId])}?connectionId=${scope.connectionId}`;
    await member.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'requested.png') });

    // A new browser context and real Google login supply fresh owner step-up.
    const reviewer = await (await context()).newPage();
    await googleSignIn(reviewer, 'access-owner@example.test', 'protected_project_owner', (phase) => record(`reviewer-${phase}`),
      (snapshot) => signIns.push({ attempt: 'reviewer', ...snapshot }));
    record('fresh-owner-step-up');
    await reviewer.goto(durable);
    await reviewer.locator('ion-textarea[label="Decision note (one line)"] textarea').fill('Reviewed controlled onboarding request');
    const approved = reviewer.waitForResponse((r) => r.url().endsWith(`/grants/${grantId}/approve`));
    await reviewer.getByRole('button', { name: 'Approve read access', exact: true }).click();
    const approvedResponse = await approved;
    expect(approvedResponse.ok()).toBe(true);
    expect((await approvedResponse.json()).grant).toMatchObject({
      expiresAt: expiry, decision: { by: { id: 'protected_project_owner' } },
    });
    await expect(reviewer.getByTestId('access-request-state')).toHaveText('approved');
    record('approved-original-expiry-preserved');
    const allowed = await cli(readArgs).done;
    expect(allowed.exit).toBe(0);
    expect(JSON.parse(allowed.stdout)).toEqual({ record: { id: 'one', name: 'Ada' } });
    record('approved-native-read', { exit: allowed.exit, bytes: Buffer.byteLength(allowed.stdout) });
    await reviewer.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'approved.png') });
    expect(Date.now()).toBeLessThan(Date.parse(expiry));
    const revoked = reviewer.waitForResponse((r) => r.url().endsWith(`/grants/${grantId}/revoke`));
    await reviewer.getByRole('button', { name: 'Revoke access', exact: true }).click();
    const revokedResponse = await revoked;
    expect(revokedResponse.ok()).toBe(true);
    const revokedGrant = (await revokedResponse.json()).grant;
    expect(revokedGrant.expiresAt).toBe(expiry);
    expect(Date.parse(revokedGrant.decision.at)).toBeLessThan(Date.parse(expiry));
    record('revoked-before-original-expiry');
    const after = await cli(readArgs).done;
    expect({ exit: after.exit, bytes: Buffer.byteLength(after.stdout) }).toEqual({ exit: 5, bytes: 0 });
    record('read-after-revocation', { exit: after.exit, bytes: Buffer.byteLength(after.stdout) });
    await reviewer.reload();
    await expect(reviewer.getByTestId('access-request-state')).toHaveText('revoked');
    await expect(reviewer.getByText('Reviewed controlled onboarding request', { exact: true })).toBeVisible();
    record('revoked-cold-reload');
    await reviewer.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'revoked-cold-reload.png') });
    await signOut(reviewer);
    await member.goto(durable);
    await expect(member.getByTestId('access-request-state')).toHaveText('revoked');
    await signOut(member);
    expect((await cli(['auth', 'product', 'logout', ...productArgs]).done).exit).toBe(0);
    loggedIn = false;
    const status = await cli(['auth', 'product', 'status', ...productArgs]).done;
    expect({ exit: status.exit, bytes: status.stdout.length, missing: status.missing }).toEqual({ exit: 1, bytes: 0, missing: true });
    record('browser-and-cli-logout-credential-missing');
  } finally {
    // Snapshot before expected teardown events; persist only after cleanup.
    const failureFacts = { ...pageLifecycle, connectedBeforeCleanup: browser.isConnected(),
      openContextsBeforeCleanup: contexts.filter((value) => !value.isClosed()).length };
    browser.off('disconnected', disconnected);
    if (loggedIn) await cli(['auth', 'product', 'logout', ...productArgs]).done;
    for (const child of children) child.kill('SIGKILL');
    await Promise.all(contexts.map((value) => value.close()));
    record('network-guard-summary', { refused: Object.fromEntries(denials), signIns, network: network.summary(), pageLifecycle: failureFacts });
  }
});
