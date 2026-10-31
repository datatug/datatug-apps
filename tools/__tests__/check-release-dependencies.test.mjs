import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { checkDocuments, checkRepository, isVersionDependency } from '../check-release-dependencies.mjs';

test('registry versions, semver ranges, npm aliases and local workspace dependencies pass', () => {
  for (const value of ['0.8.1', '1.0.0-beta.1', '^0.8.1', '~1.2.3', '>=1.0.0 <2.0.0', '1.2.3 || 2.0.0', 'npm:@dalgo/core@0.8.1', 'workspace:*', 'file:vendor/player-0.1.0.tgz']) {
    assert.equal(isVersionDependency(value), true, value);
  }
});

test('Git commits, branches, tags, abbreviated refs and dist tags fail', () => {
  for (const value of ['github:dal-go/dalgo-js#99165e9', 'github:dal-go/dalgo-js#core@v0.8.1', 'git+https://github.com/dal-go/dalgo-js#main', 'git@github.com:dal-go/dalgo-js.git#c2754fb', 'dal-go/dalgo-js#c2754fb', 'https://codeload.github.com/dal-go/dalgo-js/tar.gz/c2754fb', 'latest', 'next', 'c2754fb', 'npm:@dalgo/core@latest', '', null]) {
    assert.equal(isVersionDependency(value), false, String(value));
  }
});

test('all dependency sections and overrides are checked in every supplied workspace manifest', () => {
  for (const section of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']) {
    assert.ok(checkDocuments({ 'landings/example/package.json': { [section]: { core: 'owner/repo#abcdef1' } } }, {}, {}).some((failure) => failure.includes(section)));
  }
  assert.ok(checkDocuments({ 'package.json': { pnpm: { overrides: { core: 'latest' } } } }, {}, {}).length);
});

test('catalogs and workspace overrides cannot hide a Git source', () => {
  for (const config of [{ overrides: { core: 'owner/repo#abc1234' } }, { catalog: { core: 'latest' } }, { catalogs: { stable: { core: 'github:o/r#main' } } }]) {
    assert.ok(checkDocuments({}, config, {}).length);
  }
});

test('registry manifest with a stale Git lock resolution fails, including transitive entries', () => {
  const manifest = { 'package.json': { dependencies: { core: '0.8.1' } } };
  for (const lock of [
    { importers: { '.': { dependencies: { core: { specifier: 'github:o/r#abc1234', version: '0.8.1' } } } } },
    { importers: { '.': { dependencies: { core: { specifier: '0.8.1', version: 'https://codeload.github.com/o/r/tar.gz/abc1234' } } } } },
    { packages: { 'transitive@1.0.0': { resolution: { gitHosted: true, tarball: 'https://codeload.github.com/o/r/tar.gz/abc1234' } } } },
    { packages: { 'transitive@1.0.0': { resolution: { repo: 'https://example.com/o/r.git', commit: 'a'.repeat(40) } } } },
  ]) assert.ok(checkDocuments(manifest, {}, lock).length);
});

test('registry integrity hashes and unrelated action/fixture hashes are not dependency commit pins', () => {
  assert.deepEqual(checkDocuments({ 'package.json': { dependencies: { core: '0.8.1' } } }, {}, {
    importers: { '.': { dependencies: { core: { specifier: '0.8.1', version: '0.8.1' } } } },
    packages: { 'core@0.8.1': { resolution: { integrity: 'sha512-abc1234' } } },
  }), []);
});

test('real repository scan checks workspace manifests and requires tracked vendored files', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-dependencies-'));
  const outside = mkdtempSync(join(tmpdir(), 'release-dependencies-outside-'));
  try {
    execFileSync('git', ['init', '-q', root]);
    mkdirSync(join(root, 'app'));
    mkdirSync(join(root, 'vendor'));
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { player: 'file:vendor/player-0.1.0.tgz' } }));
    writeFileSync(join(root, 'app/package.json'), JSON.stringify({ dependencies: { core: 'github:o/r#abc1234' } }));
    writeFileSync(join(root, 'vendor/player-0.1.0.tgz'), 'fixture');
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [".", "app"]\n');
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\nimporters: {}\n');
    assert.throws(() => checkRepository(root), /must be checked in/);
    execFileSync('git', ['add', '.'], { cwd: root });
    assert.ok(checkRepository(root).some((failure) => failure.includes('app/package.json')));
    writeFileSync(join(root, 'app/package.json'), JSON.stringify({ dependencies: { core: '0.8.1' } }));
    assert.deepEqual(checkRepository(root), []);
    mkdirSync(join(root, 'libs/hidden'), { recursive: true });
    writeFileSync(join(root, 'libs/hidden/package.json'), JSON.stringify({ dependencies: { core: 'github:o/r#abc1234' } }));
    execFileSync('git', ['add', 'libs/hidden/package.json'], { cwd: root });
    assert.ok(checkRepository(root).some((failure) => failure.includes('libs/hidden/package.json')));
    writeFileSync(join(root, 'libs/hidden/package.json'), JSON.stringify({ dependencies: { core: '0.8.1' } }));
    assert.deepEqual(checkRepository(root), []);
    const corpusDirectory = 'libs/datatug/main/src/lib/walkthroughs/fixtures/core-3c97408/package-corpus-v1/cases/malformed-utf8/training';
    mkdirSync(join(root, corpusDirectory), { recursive: true });
    writeFileSync(join(root, corpusDirectory, 'package.json'), new Uint8Array([255]));
    execFileSync('git', ['add', `${corpusDirectory}/package.json`], { cwd: root });
    assert.deepEqual(checkRepository(root), []);
    writeFileSync(join(root, corpusDirectory, 'package.json'), JSON.stringify({ dependencies: { core: 'github:o/r#abc1234' } }));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), `packages: [".", "app", "${corpusDirectory}"]\n`);
    assert.ok(checkRepository(root).some((failure) => failure.includes(corpusDirectory)));
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [".", "app"]\n');
    assert.deepEqual(checkRepository(root), []);
    const cleanDocument = 'lockfileVersion: "9.0"\nimporters: {}\n';
    const badDocument = 'packages: {"transitive@1.0.0": {resolution: {gitHosted: true, tarball: "https://codeload.github.com/o/r/tar.gz/abc1234"}}}\n';
    for (const documents of [[cleanDocument, badDocument], [badDocument, cleanDocument]]) {
      writeFileSync(join(root, 'pnpm-lock.yaml'), documents.join('---\n'));
      assert.ok(checkRepository(root).some((failure) => failure.includes('Git source')));
    }
    writeFileSync(join(root, 'pnpm-lock.yaml'), [cleanDocument, cleanDocument].join('---\n'));
    assert.deepEqual(checkRepository(root), []);
    writeFileSync(join(root, 'pnpm-lock.yaml'), `${cleanDocument}---\ninvalid: [\n`);
    assert.throws(() => checkRepository(root));
    writeFileSync(join(root, 'app/package.json'), JSON.stringify({ dependencies: { player: 'file:../vendor/player-0.1.0.tgz' } }));
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'importers: {app: {dependencies: {player: {specifier: "file:../vendor/player-0.1.0.tgz", version: "file:vendor/player-0.1.0.tgz"}}}}\n');
    assert.deepEqual(checkRepository(root), []);
    for (const section of ['overrides', 'resolutions', 'peerDependencies']) {
      writeFileSync(join(root, 'package.json'), JSON.stringify({ [section]: { core: 'file:../external/core.tgz' } }));
      assert.throws(() => checkRepository(root), /must be checked in/, section);
    }
    writeFileSync(join(root, 'package.json'), '{}');
    for (const section of ['overrides', 'catalog']) {
      writeFileSync(join(root, 'pnpm-workspace.yaml'), `packages: [".", "app"]\n${section}: {core: "file:../external/core.tgz"}\n`);
      assert.throws(() => checkRepository(root), /must be checked in/, section);
    }
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [".", "app"]\n');
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'packages: {"transitive@1.0.0": {resolution: {tarball: "file:../external/core.tgz"}}}\n');
    assert.throws(() => checkRepository(root), /must be checked in/);

    writeFileSync(join(root, 'pnpm-lock.yaml'), 'importers: {}\n');
    writeFileSync(join(outside, 'external.tgz'), 'untracked external bytes');
    writeFileSync(join(root, 'vendor/ignored.tgz'), 'untracked internal bytes');
    for (const [link, target] of [['external-link.tgz', join(outside, 'external.tgz')], ['internal-link.tgz', join(root, 'vendor/ignored.tgz')]]) {
      symlinkSync(target, join(root, 'vendor', link));
      execFileSync('git', ['add', `vendor/${link}`], { cwd: root });
      writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { core: `file:vendor/${link}` } }));
      assert.throws(() => checkRepository(root), /target must be checked in/, link);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
