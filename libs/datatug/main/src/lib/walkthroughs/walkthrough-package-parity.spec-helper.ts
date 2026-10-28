import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Byte-identical copy of the independent stage-1 training-package corpus from
 * Core Main `3c9740899ab7d721ddb569c5173e3d9bba1be8e8`.
 *
 * The copied bytes are never regenerated here: the expectations in `corpus.json`
 * were authored by the corpus's own `generate.py` from the owner tables, not by
 * the implementation under test.
 */
export const PACKAGE_PARITY_CORE_COMMIT =
  '3c9740899ab7d721ddb569c5173e3d9bba1be8e8';

export const PACKAGE_PARITY_SOURCE_PREFIX =
  'pkg/walkthrough/testdata/package-corpus-v1/';

export const PACKAGE_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-3c97408',
  'package-corpus-v1',
);

/** Hashes published with the dispatch brief for the landed Core corpus. */
export const PACKAGE_PARITY_PINNED_HASHES = Object.freeze({
  'corpus.json':
    '3ac22cd3b7036e627c5a1d832081b6ae288719d965469f6f3a88a4d03317be45',
  'provenance.json':
    '300c927ff64b3f81f50035ed908b4658bb86f30e90a96ef05e4d7b55829b4c88',
  'generate.py':
    'b43874e1f8497ee7648b31bc817081e17c264c4ba4dc3d8e12f67f0302a941f6',
  'verify.py':
    'e01d395a7a12a0666b56b099cba5c80ba048530f1dfd3287b92695253ef205c3',
  'check_tracked.py':
    '4e33f57a8219789b06e9e5ca6e82d578ed765edc8b825a6a0d01734dd3a19797',
} as const);

export interface PackageCorpusIssue {
  readonly code: string;
  readonly path: string;
}

export interface PackageCorpusReference {
  readonly id: string;
  readonly revision: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}

export interface PackageCorpusWitness {
  readonly project: string;
  readonly contentPin: {
    readonly kind: string;
    readonly commit: string;
    readonly sha256: string;
  };
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly packageSha256: string;
  readonly scenarioId: string;
  readonly scenarioRevision: string;
}

export interface PackageCorpusWant {
  readonly admitted: boolean;
  readonly newerClient?: boolean;
  readonly definition?: Record<string, unknown>;
  readonly definitionSha256?: string;
  readonly issues?: readonly PackageCorpusIssue[];
}

export interface PackageCorpusVector {
  readonly id: string;
  readonly description: string;
  readonly directory: string;
  readonly indexPath: string;
  readonly reference: PackageCorpusReference;
  readonly binding: PackageCorpusWitness;
  readonly want: PackageCorpusWant;
}

export interface PackageCorpus {
  readonly corpusVersion: string;
  readonly vectors: readonly PackageCorpusVector[];
}

export interface PackageCorpusProvenance {
  readonly corpusVersion: string;
  readonly corpusSha256: string;
  readonly generatorSha256: string;
  readonly verifierSha256: string;
  readonly files: Readonly<Record<string, string>>;
  readonly fileBytes: Readonly<Record<string, number>>;
}

export function readPackageCorpus(): PackageCorpus {
  return JSON.parse(
    readFileSync(join(PACKAGE_PARITY_ROOT, 'corpus.json'), 'utf8'),
  ) as PackageCorpus;
}

export function readPackageProvenance(): PackageCorpusProvenance {
  return JSON.parse(
    readFileSync(join(PACKAGE_PARITY_ROOT, 'provenance.json'), 'utf8'),
  ) as PackageCorpusProvenance;
}

export function readPackageCaseFile(
  directory: string,
  relativePath: string,
): Uint8Array {
  return new Uint8Array(
    readFileSync(
      join(PACKAGE_PARITY_ROOT, 'cases', directory, ...relativePath.split('/')),
    ),
  );
}

/** Every file in one case directory, in lexical relative-path order. */
export function packageCaseFiles(directory: string): readonly string[] {
  const root = join(PACKAGE_PARITY_ROOT, 'cases', directory);
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      files.push(relative(root, path).split(sep).join('/'));
    }
  };
  walk(root);
  return files.sort();
}

/** Reads one file relative to the corpus root (e.g. one provenance entry). */
export function readPackageRootFile(relativePath: string): Uint8Array {
  return new Uint8Array(
    readFileSync(join(PACKAGE_PARITY_ROOT, ...relativePath.split('/'))),
  );
}

export function sha256PackageFile(relativePath: string): string {
  return createHash('sha256')
    .update(
      readFileSync(join(PACKAGE_PARITY_ROOT, ...relativePath.split('/'))),
    )
    .digest('hex');
}

export function sha256PackageBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Go `encoding/json.Marshal`-compatible canonical JSON: object keys sorted at
 * every level, HTML-sensitive characters escaped, and `strconv`-compatible
 * number spelling for the float64 values the projection can carry.
 */
export function goCanonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return goNumber(value);
  if (typeof value === 'string') return goString(value);
  if (Array.isArray(value)) {
    return `[${value.map(goCanonicalJson).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${goString(key)}:${goCanonicalJson(record[key])}`)
    .join(',')}}`;
}

function goNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`cannot marshal non-finite number ${String(value)}`);
  }
  if (Object.is(value, -0)) return '-0';
  const text = String(value);
  const exponent = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/u.exec(text);
  if (exponent === null) return text;
  const [, sign, lead, fraction, expSign, digits] = exponent;
  const mantissa = fraction === undefined ? lead : `${lead}.${fraction}`;
  return `${sign}${mantissa}e${expSign}${digits.padStart(2, '0')}`;
}

function goString(value: string): string {
  let encoded = '"';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    switch (char) {
      case '"':
        encoded += '\\"';
        continue;
      case '\\':
        encoded += '\\\\';
        continue;
      case '\n':
        encoded += '\\n';
        continue;
      case '\r':
        encoded += '\\r';
        continue;
      case '\t':
        encoded += '\\t';
        continue;
      default:
        break;
    }
    if (code < 0x20) {
      encoded += `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }
    if (char === '<' || char === '>' || char === '&') {
      encoded += `\\u${code.toString(16)}`;
      continue;
    }
    if (code === 0x2028 || code === 0x2029) {
      encoded += `\\u${code.toString(16)}`;
      continue;
    }
    encoded += char;
  }
  return `${encoded}"`;
}
