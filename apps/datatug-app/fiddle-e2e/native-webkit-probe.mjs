/** Disposable Linux probe: verify native core-dependent pools, retaining JIT and Wasm. */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { webkit } from '@playwright/test';
import {
  linuxPressure,
  assertNoPressure,
  PressureError,
} from './linux-pressure.mjs';

if (process.platform !== 'linux')
  throw new Error('Native WebKit probe requires Linux');
if (process.argv.includes('--child')) {
  let browser;
  try {
    browser = await webkit.launch({ timeout: 10_000 });
    const page = await browser.newPage();
    const vm = await page.evaluate(() => ({ wasm: typeof WebAssembly }));
    if (vm.wasm !== 'object') throw new Error('Native Wasm is unavailable');
    console.log(
      JSON.stringify({
        completed: true,
        browserVersion: browser.version(),
        vm,
      }),
    );
  } finally {
    await browser?.close();
  }
} else {
  for (const key of Object.keys(process.env))
    if (key.startsWith('JSC_'))
      throw new Error('Inherited JSC override: ' + key);
  const out = resolve('coverage/apps/datatug-fiddle-feedback-e2e');
  await mkdir(out, { recursive: true });
  const expected = {
    minNumberOfWorklistThreads: '2',
    maxNumberOfWorklistThreads: '2',
    numberOfBaselineCompilerThreads: '2',
    numberOfDFGCompilerThreads: '1',
    numberOfFTLCompilerThreads: '1',
    numberOfWasmCompilerThreads: '1',
    numberOfGCMarkers: '2',
    dumpOptions: '2',
  };
  const report = { requestedCores: 2, blocks: [], passed: false };
  try {
    const monitor = await linuxPressure();
    report.before = await monitor.sample();
    const result = await new Promise((done) =>
      execFile(
        process.execPath,
        [fileURLToPath(import.meta.url), '--child'],
        {
          env: {
            ...process.env,
            WTF_numberOfProcessorCores: '2',
            JSC_dumpOptions: '2',
            DEBUG: 'pw:browser',
          },
          timeout: 30_000,
          maxBuffer: 4 * 1024 * 1024,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => done({ error, stdout, stderr }),
      ),
    );
    await writeFile(out + '/native-webkit-probe.stderr', result.stderr);
    if (result.error) throw result.error;
    if (
      /invalid option:|failed to parse WTF_numberOfProcessorCores|INCOHERENT OPTIONS|unknown option/i.test(
        result.stderr,
      )
    )
      throw new Error('Native option error');
    let block;
    for (const raw of result.stderr.split('\n')) {
      const line = stripVTControlCharacters(raw);
      if (line.includes('All JSC options:')) {
        block = {};
        report.blocks.push(block);
        continue;
      }
      const value = line.includes('[err] ')
        ? line.slice(line.indexOf('[err] ') + 6)
        : line;
      const match = /^\s*([A-Za-z][A-Za-z0-9]*)=([^\s]+)(?:\s+.*)?$/.exec(
        value,
      );
      if (
        match &&
        block &&
        (Object.hasOwn(expected, match[1]) ||
          ['useJIT', 'useWasm'].includes(match[1]))
      ) {
        if (Object.hasOwn(block, match[1]) && block[match[1]] !== match[2])
          throw new Error('Duplicate native option in dump');
        block[match[1]] = match[2];
      }
    }
    if (!report.blocks.length) throw new Error('Missing native option dump');
    const expectedBlocks = report.blocks.filter((block) =>
      Object.entries(expected).every(([key, value]) => block[key] === value),
    );
    if (!expectedBlocks.length) throw new Error('Unexpected native pool');
    if (
      !expectedBlocks.some(
        (block) => block.useJIT === 'true' && block.useWasm === 'true',
      )
    )
      throw new Error('JIT/Wasm must remain enabled');
    report.native = JSON.parse(result.stdout.trim());
    if (!report.native.completed) throw new Error('Incomplete probe');
    report.after = await monitor.sample();
    assertNoPressure(report.before, report.after);
    report.passed = true;
  } catch (error) {
    report.failure =
      error instanceof PressureError
        ? error.diagnostic
        : { category: 'native-probe-failed' };
    throw error;
  } finally {
    await writeFile(
      out + '/native-webkit-probe.json',
      JSON.stringify(report, null, 2),
    );
  }
}
