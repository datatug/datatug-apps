#!/usr/bin/env node
// Packages a production build of datatug-app as a portable web UI archive for `datatug serve --web-ui`
// (spec: datatug/backstage spec/features/local-frontend-distribution, REQ:archive-layout, REQ:manifest-schema,
// REQ:packaging). The archive is public: it must never carry source, source maps, secrets or hosting config.
//
//   node tools/package-web-ui/package-web-ui.mjs --version 0.1.0 \
//     [--input dist/apps/datatug-app/browser] [--out dist/web-ui-release] [--require-signature]
//
// Output: <out>/datatug-web-ui-<version>.tar.gz, its .sha256 (sha256sum format) and manifest.json.
//
// Signing (REQ:trust-model): when DATATUG_WEB_UI_SIGNING_KEY holds the Ed25519 release key (PKCS#8 PEM, made by
// generate-signing-key.mjs), or DATATUG_WEB_UI_SIGNING_KEY_FILE names a file holding it, manifest.json.sig is written
// into the archive and beside it: `datatug-web-ui-signature/1 ed25519 <key id> <base64 signature over manifest.json>`.
// --require-signature fails when no key is given (the release workflow); without a key the archive is unsigned and
// `datatug web-ui install` accepts it only with --allow-unsigned.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

function fail(message) {
  console.error(`package-web-ui: ${message}`);
  process.exit(1);
}

const version = arg('version');
const requireSignature = process.argv.includes('--require-signature');
const input = arg('input', join(repoRoot, 'dist/apps/datatug-app/browser'));
const out = arg('out', join(repoRoot, 'dist/web-ui-release'));
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
if (!version || !SEMVER.test(version))
  fail('--version <semver> is required (e.g. 0.1.0)');

function signingKey() {
  let pem = process.env.DATATUG_WEB_UI_SIGNING_KEY;
  const file = process.env.DATATUG_WEB_UI_SIGNING_KEY_FILE;
  if (!pem && file) pem = readFileSync(file, 'utf8');
  // Child processes (git, tar) must not inherit the key.
  delete process.env.DATATUG_WEB_UI_SIGNING_KEY;
  if (!pem) {
    if (requireSignature)
      fail('--require-signature: set DATATUG_WEB_UI_SIGNING_KEY (or _FILE)');
    return undefined;
  }
  let key;
  try {
    key = createPrivateKey(pem);
  } catch {
    fail('the signing key is not a PEM private key');
  }
  if (key.asymmetricKeyType !== 'ed25519')
    fail('the signing key is not an Ed25519 key');
  // The raw 32-byte public key is the last 32 bytes of its SPKI DER encoding; its id is what the CLI looks up.
  const raw = createPublicKey(key)
    .export({ format: 'der', type: 'spki' })
    .subarray(-32);
  return {
    key,
    id: createHash('sha256').update(raw).digest('hex').slice(0, 16),
  };
}
const signer = signingKey();

const requires = JSON.parse(
  readFileSync(
    join(repoRoot, 'apps/datatug-app/src/local-api-requirement.json'),
    'utf8',
  ),
);

// Dropped silently: build by-products that are not part of the app.
const DROP = [/\.map$/, /\.d\.ts$/, /(^|\/)_headers$/, /(^|\/)stats\.json$/];
// Refused: their presence means the build is not what we think it is.
const REFUSE = [/(^|\/)\.[^/]/, /\.ts$/, /\.env/, /(^|\/)node_modules\//];
// Secret-shaped strings. Firebase web API keys (AIza…) are public identifiers and are allowed.
const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key id'],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, 'GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{60,}\b/, 'GitHub fine-grained token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/, 'Slack token'],
  [/\bsk_live_[A-Za-z0-9]{16,}\b/, 'Stripe live secret key'],
  [/\brk_live_[A-Za-z0-9]{16,}\b/, 'Stripe live restricted key'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}\b/, 'Anthropic API key'],
  [/\bsk-(proj-)?[A-Za-z0-9]{32,}\b/, 'OpenAI API key'],
];

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = lstatSync(full);
    if (st.isSymbolicLink()) fail(`refusing symlink ${relative(input, full)}`);
    if (st.isDirectory()) files.push(...walk(full));
    else if (st.isFile()) files.push(full);
    else fail(`refusing non-regular file ${relative(input, full)}`);
  }
  return files;
}

let indexSeen = false;
const staging = mkdtempSync(join(tmpdir(), 'datatug-web-ui-'));
const manifestFiles = [];
let dropped = 0;
try {
  for (const full of walk(input).sort()) {
    const rel = relative(input, full).split(sep).join('/');
    if (DROP.some((re) => re.test(rel))) {
      dropped++;
      continue;
    }
    if (REFUSE.some((re) => re.test(rel)))
      fail(`refusing ${rel}: not allowed in a public archive`);
    const data = readFileSync(full);
    if (/\.(js|mjs|css|html|json|txt|webmanifest|svg)$/.test(rel)) {
      const text = data.toString('utf8');
      for (const [re, what] of SECRETS) {
        if (re.test(text))
          fail(`refusing ${rel}: it contains what looks like a ${what}`);
      }
      if (/\/\/# sourceMappingURL=/.test(text))
        fail(`refusing ${rel}: it references a source map`);
      // The AG Grid Enterprise key is licensed to us, not to everyone who downloads a public archive.
      const agKey = process.env.AG_GRID_LICENSE_KEY;
      if ((agKey && text.includes(agKey)) || /Using_this_\{?AG_Grid/.test(text))
        fail(
          `refusing ${rel}: it contains an AG Grid licence key (build without AG_GRID_LICENSE_KEY)`,
        );
    }
    const path = `browser/${rel}`;
    if (path === 'browser/index.html') indexSeen = true;
    mkdirSync(dirname(join(staging, path)), { recursive: true });
    copyFileSync(full, join(staging, path));
    manifestFiles.push({
      path,
      size: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
    });
  }
  if (!indexSeen) fail(`${input} has no index.html — build datatug-app first`);

  // Third-party licence notices: the production build strips licence comments from the bundles and writes the notices
  // beside browser/; a public archive must carry them.
  const licences = join(input, '..', '3rdpartylicenses.txt');
  let licenceData;
  try {
    licenceData = readFileSync(licences);
  } catch {
    fail(
      `${licences} is missing: the archive must carry the third-party licence notices`,
    );
  }
  if (
    /ag-grid-enterprise|ag-charts-enterprise/.test(licenceData.toString('utf8'))
  )
    fail(
      'the build bundles AG Grid / AG Charts Enterprise (see 3rdpartylicenses.txt): build datatug-app:build:distribution',
    );
  // Second guard, from the same build's bundler metadata: no input path of any output is an Enterprise package.
  const statsPath = join(input, '..', 'browser-stats.json');
  let stats = '';
  try {
    stats = readFileSync(statsPath, 'utf8');
  } catch {
    fail(
      `${statsPath} is missing: build with --stats-json so the bundle can be checked`,
    );
  }
  if (/ag-(grid|charts)-enterprise[\\/]/.test(stats))
    fail(
      'the bundle includes AG Grid / AG Charts Enterprise sources (browser-stats.json): build datatug-app:build:distribution',
    );
  writeFileSync(join(staging, 'browser/3rdpartylicenses.txt'), licenceData);
  manifestFiles.push({
    path: 'browser/3rdpartylicenses.txt',
    size: licenceData.length,
    sha256: createHash('sha256').update(licenceData).digest('hex'),
  });

  let commit = '';
  try {
    commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot })
      .toString()
      .trim();
  } catch {
    /* not a git checkout */
  }
  const manifest = {
    schema: 'datatug-web-ui/1',
    name: 'datatug-web-ui',
    version,
    requires: { localApi: requires.localApi },
    build: {
      commit,
      date: new Date().toISOString(),
      source: 'datatug/datatug-apps',
    },
    files: manifestFiles,
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
  writeFileSync(join(staging, 'manifest.json'), manifestJson);
  const entries = ['manifest.json'];
  let signature = '';
  if (signer) {
    const sig = sign(null, Buffer.from(manifestJson, 'utf8'), signer.key);
    signature = `datatug-web-ui-signature/1 ed25519 ${signer.id} ${sig.toString('base64')}\n`;
    writeFileSync(join(staging, 'manifest.json.sig'), signature);
    entries.push('manifest.json.sig');
  }

  mkdirSync(out, { recursive: true });
  const name = `datatug-web-ui-${version}.tar.gz`;
  const archive = join(out, name);
  const bsd = execFileSync('tar', ['--version']).toString().includes('bsdtar');
  const tarArgs = bsd
    ? ['--no-mac-metadata', '--no-xattrs', '--uid', '0', '--gid', '0']
    : ['--owner=0', '--group=0', '--numeric-owner', '--sort=name'];
  execFileSync(
    'tar',
    [...tarArgs, '-czf', archive, '-C', staging, ...entries, 'browser'],
    {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    },
  );
  const digest = createHash('sha256')
    .update(readFileSync(archive))
    .digest('hex');
  writeFileSync(`${archive}.sha256`, `${digest}  ${name}\n`);
  writeFileSync(join(out, 'manifest.json'), manifestJson);
  rmSync(join(out, 'manifest.json.sig'), { force: true });
  if (signature) writeFileSync(join(out, 'manifest.json.sig'), signature);
  console.log(
    `package-web-ui: ${archive}\n  files: ${manifestFiles.length} (dropped ${dropped} build by-products)\n  sha256: ${digest}\n  requires.localApi: ${requires.localApi}\n  signed by: ${signer ? `release key ${signer.id}` : 'NOT signed (install with --allow-unsigned)'}`,
  );
} finally {
  rmSync(staging, { recursive: true, force: true });
}
