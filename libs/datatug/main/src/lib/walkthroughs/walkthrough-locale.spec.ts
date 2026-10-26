import {
  LOCALE_EXTENSION_SINGLETONS,
  LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
  LOCALE_EXTENSIONS_REGISTRY_SHA256,
  LOCALE_EXTLANG_PREFIXES,
  LOCALE_GRANDFATHERED_RECORDS,
  LOCALE_LANGUAGES,
  LOCALE_PREFERRED_LANGUAGES,
  LOCALE_PREFERRED_REGIONS,
  LOCALE_PREFERRED_SCRIPTS,
  LOCALE_PREFERRED_VARIANTS,
  LOCALE_PRIVATE_USE_LANGUAGE_RANGES,
  LOCALE_PRIVATE_USE_REGION_RANGES,
  LOCALE_PRIVATE_USE_SCRIPT_RANGES,
  LOCALE_REDUNDANT_RECORDS,
  LOCALE_REGIONS,
  LOCALE_REGISTRY_FILE_DATE,
  LOCALE_REGISTRY_SHA256,
  LOCALE_SCRIPTS,
  LOCALE_TABLES_SHA256,
  LOCALE_VARIANTS,
} from './walkthrough-locale-tables';
import {
  WALKTHROUGH_LOCALE_MAX_CHARACTERS,
  WALKTHROUGH_LOCALE_PROFILE,
  WalkthroughLocaleError,
  admitAuthoredLocale,
  localeResultError,
  normalizeVisitorLocale,
  type LocaleIssue,
  type LocaleResult,
} from './walkthrough-locale';
import {
  WALKTHROUGH_LOCALE_FIXTURE_SHA256,
  WALKTHROUGH_LOCALE_PARITY_CORE_COMMIT,
  WALKTHROUGH_LOCALE_PARITY_SOURCE_PREFIX,
  readWalkthroughLocaleBytes,
  sha256Bytes,
  sha256WalkthroughLocaleFile,
} from './walkthrough-parity.spec-helper';

interface LocaleSourceFile {
  readonly url: string;
  readonly fileDate: string;
  readonly sha256: string;
}

interface LocaleWholeTagExpected {
  readonly tag: string;
  readonly canonical: string;
  readonly primaryLanguage: string;
}

interface LocaleCorpusIssue {
  readonly code: string;
  readonly subtag?: string;
  readonly snapshot?: string;
}

interface LocaleCorpusWant {
  readonly accepted: boolean;
  readonly tag?: string;
  readonly primaryLanguage?: string;
  readonly issues?: readonly LocaleCorpusIssue[];
}

interface LocaleCorpusVector {
  readonly id: string;
  readonly operation: string;
  readonly input: string;
  readonly want: LocaleCorpusWant;
}

interface LocaleCorpus {
  readonly corpusVersion: string;
  readonly profile: string;
  readonly languageRegistry: LocaleSourceFile;
  readonly extensionsRegistry: LocaleSourceFile;
  readonly note: string;
  readonly grandfathered: readonly LocaleWholeTagExpected[];
  readonly redundant: readonly LocaleWholeTagExpected[];
  readonly vectors: readonly LocaleCorpusVector[];
}

interface LocaleWholeTagTable {
  readonly tag: string;
  readonly preferred?: string;
}

interface LocaleTables {
  readonly profile: string;
  readonly languageRegistry: LocaleSourceFile;
  readonly extensionsRegistry: LocaleSourceFile;
  readonly languages: readonly string[];
  readonly scripts: readonly string[];
  readonly regions: readonly string[];
  readonly variants: readonly string[];
  readonly extlangs: Readonly<Record<string, string>>;
  readonly preferredLanguages: Readonly<Record<string, string>>;
  readonly preferredScripts: Readonly<Record<string, string>>;
  readonly preferredRegions: Readonly<Record<string, string>>;
  readonly preferredVariants: Readonly<Record<string, string>>;
  readonly grandfathered: readonly LocaleWholeTagTable[];
  readonly redundant: readonly LocaleWholeTagTable[];
  readonly extensionSingletons: readonly string[];
  readonly privateUseRanges: Readonly<Record<string, readonly (readonly string[])[]>>;
}

interface LocaleProvenance {
  readonly profile: string;
  readonly generatedBy: string;
  readonly sources: Readonly<Record<string, LocaleSourceFile>>;
  readonly tablesFile: string;
  readonly tablesSha256: string;
  readonly inventory: Readonly<Record<string, number>>;
}

function readLocaleJson<T>(name: string): T {
  return JSON.parse(
    new TextDecoder().decode(readWalkthroughLocaleBytes(name)),
  ) as T;
}

function readLocaleCorpus(): LocaleCorpus {
  return readLocaleJson<LocaleCorpus>('locale-corpus.json');
}

function readLocaleTables(): LocaleTables {
  return readLocaleJson<LocaleTables>('locale-tables.json');
}

function readLocaleProvenance(): LocaleProvenance {
  return readLocaleJson<LocaleProvenance>('locale-provenance.json');
}

function issueView(issues: readonly LocaleIssue[]): LocaleCorpusIssue[] {
  return issues.map((issue) => ({
    code: issue.code,
    ...(issue.subtag === undefined ? {} : { subtag: issue.subtag }),
    ...(issue.snapshot === undefined ? {} : { snapshot: issue.snapshot }),
  }));
}

function operationFor(name: string): (input: string) => LocaleResult {
  switch (name) {
    case 'authored-admission':
      return admitAuthoredLocale;
    case 'visitor-normalization':
      return normalizeVisitorLocale;
    default:
      throw new Error(`unknown locale operation ${name}`);
  }
}

function wholeTagTable(
  records: readonly { readonly tag: string; readonly preferred: string }[],
): LocaleWholeTagTable[] {
  return records.map((record) => ({
    tag: record.tag,
    preferred: record.preferred,
  }));
}

function rangeTable(
  ranges: readonly { readonly low: string; readonly high: string }[],
): string[][] {
  return ranges.map((range) => [range.low, range.high]);
}

describe('walkthrough locale profile', () => {
  it('runs every committed expected vector through its explicit operation', () => {
    const corpus = readLocaleCorpus();
    expect(corpus.corpusVersion).toBe('walkthrough-locale-v1');
    expect(corpus.profile).toBe(WALKTHROUGH_LOCALE_PROFILE);
    expect(corpus.languageRegistry.fileDate).toBe(LOCALE_REGISTRY_FILE_DATE);
    expect(corpus.languageRegistry.sha256).toBe(LOCALE_REGISTRY_SHA256);
    expect(corpus.extensionsRegistry.fileDate).toBe(
      LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
    );
    expect(corpus.extensionsRegistry.sha256).toBe(
      LOCALE_EXTENSIONS_REGISTRY_SHA256,
    );
    expect(corpus.note).toContain('RFC 5646');

    const ids = new Set<string>();
    for (const vector of corpus.vectors) {
      expect(ids.has(vector.id), vector.id).toBe(false);
      ids.add(vector.id);
      const result = operationFor(vector.operation)(vector.input);
      expect(result.accepted, vector.id).toBe(vector.want.accepted);
      if (vector.want.accepted) {
        expect(result.tag, vector.id).toBe(vector.want.tag);
        expect(result.primaryLanguage, vector.id).toBe(
          vector.want.primaryLanguage,
        );
        expect(result.issues, vector.id).toEqual([]);
        expect(localeResultError(result), vector.id).toBeUndefined();
        continue;
      }
      expect(result.tag, vector.id).toBe('');
      expect(result.primaryLanguage, vector.id).toBe('');
      expect(issueView(result.issues), vector.id).toEqual(
        vector.want.issues ?? [],
      );
      const error = localeResultError(result);
      expect(error, vector.id).toBeInstanceOf(WalkthroughLocaleError);
      expect(error?.recoverable, vector.id).toBe(true);
      expect(error?.issues[0]?.code, vector.id).toBe(vector.want.issues?.[0]?.code);
    }
  });

  it('covers every grandfathered and redundant record in both operations', () => {
    const corpus = readLocaleCorpus();
    expect(corpus.grandfathered).toHaveLength(26);
    expect(corpus.redundant).toHaveLength(67);
    expect(LOCALE_GRANDFATHERED_RECORDS).toHaveLength(26);
    expect(LOCALE_REDUNDANT_RECORDS).toHaveLength(67);

    const expected = new Map<string, LocaleWholeTagExpected>();
    for (const record of [...corpus.grandfathered, ...corpus.redundant]) {
      expected.set(record.tag.toLowerCase(), record);
    }
    expect(expected.size).toBe(93);

    const generated = new Set<string>();
    for (const record of [
      ...LOCALE_GRANDFATHERED_RECORDS,
      ...LOCALE_REDUNDANT_RECORDS,
    ]) {
      const lower = record.tag.toLowerCase();
      generated.add(lower);
      const want = expected.get(lower);
      expect(want, record.tag).toBeDefined();
      for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
        const result = operation(record.tag);
        expect(result.accepted, record.tag).toBe(true);
        expect(result.tag, record.tag).toBe(want?.canonical);
        expect(result.primaryLanguage, record.tag).toBe(
          want?.primaryLanguage,
        );
      }
    }
    for (const lower of expected.keys()) {
      expect(generated.has(lower), lower).toBe(true);
    }
  });

  it('asserts complete runtime inventories and the committed data hashes', () => {
    const tables = readLocaleTables();
    const provenance = readLocaleProvenance();
    const tablesBytes = readWalkthroughLocaleBytes('locale-tables.json');

    expect(tables.profile).toBe(WALKTHROUGH_LOCALE_PROFILE);
    expect(sha256Bytes(tablesBytes)).toBe(LOCALE_TABLES_SHA256);
    for (const [name, digest] of Object.entries(
      WALKTHROUGH_LOCALE_FIXTURE_SHA256,
    )) {
      expect(sha256WalkthroughLocaleFile(name), name).toBe(digest);
    }
    expect(provenance.tablesSha256).toBe(LOCALE_TABLES_SHA256);
    expect(provenance.tablesFile).toBe('locale-tables.json');
    expect(provenance.generatedBy).toBe(
      `${WALKTHROUGH_LOCALE_PARITY_SOURCE_PREFIX}generate_locale_tables.py`,
    );
    expect(provenance.sources['languageSubtagRegistry']?.fileDate).toBe(
      LOCALE_REGISTRY_FILE_DATE,
    );
    expect(provenance.sources['languageSubtagRegistry']?.sha256).toBe(
      LOCALE_REGISTRY_SHA256,
    );
    expect(provenance.sources['languageTagExtensionsRegistry']?.fileDate).toBe(
      LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
    );
    expect(provenance.sources['languageTagExtensionsRegistry']?.sha256).toBe(
      LOCALE_EXTENSIONS_REGISTRY_SHA256,
    );

    expect([...LOCALE_LANGUAGES].sort()).toEqual([...tables.languages].sort());
    expect([...LOCALE_SCRIPTS].sort()).toEqual([...tables.scripts].sort());
    expect([...LOCALE_REGIONS].sort()).toEqual([...tables.regions].sort());
    expect([...LOCALE_VARIANTS].sort()).toEqual([...tables.variants].sort());
    expect(Object.fromEntries(LOCALE_EXTLANG_PREFIXES)).toEqual(
      tables.extlangs,
    );
    expect(Object.fromEntries(LOCALE_PREFERRED_LANGUAGES)).toEqual(
      tables.preferredLanguages,
    );
    expect(Object.fromEntries(LOCALE_PREFERRED_SCRIPTS)).toEqual(
      tables.preferredScripts,
    );
    expect(Object.fromEntries(LOCALE_PREFERRED_REGIONS)).toEqual(
      tables.preferredRegions,
    );
    expect(Object.fromEntries(LOCALE_PREFERRED_VARIANTS)).toEqual(
      tables.preferredVariants,
    );
    expect(wholeTagTable(LOCALE_GRANDFATHERED_RECORDS)).toEqual(
      tables.grandfathered.map((record) => ({
        tag: record.tag,
        preferred: record.preferred ?? '',
      })),
    );
    expect(wholeTagTable(LOCALE_REDUNDANT_RECORDS)).toEqual(
      tables.redundant.map((record) => ({
        tag: record.tag,
        preferred: record.preferred ?? '',
      })),
    );
    expect([...LOCALE_EXTENSION_SINGLETONS].sort()).toEqual(
      [...tables.extensionSingletons].sort(),
    );
    expect(rangeTable(LOCALE_PRIVATE_USE_LANGUAGE_RANGES)).toEqual(
      tables.privateUseRanges['language'],
    );
    expect(rangeTable(LOCALE_PRIVATE_USE_SCRIPT_RANGES)).toEqual(
      tables.privateUseRanges['script'],
    );
    expect(rangeTable(LOCALE_PRIVATE_USE_REGION_RANGES)).toEqual(
      tables.privateUseRanges['region'],
    );

    expect(provenance.inventory['languages']).toBe(tables.languages.length);
    expect(provenance.inventory['scripts']).toBe(tables.scripts.length);
    expect(provenance.inventory['regions']).toBe(tables.regions.length);
    expect(provenance.inventory['variants']).toBe(tables.variants.length);
    expect(provenance.inventory['extlangs']).toBe(
      Object.keys(tables.extlangs).length,
    );
    expect(provenance.inventory['preferredLanguages']).toBe(
      Object.keys(tables.preferredLanguages).length,
    );
    expect(provenance.inventory['preferredScripts']).toBe(
      Object.keys(tables.preferredScripts).length,
    );
    expect(provenance.inventory['preferredRegions']).toBe(
      Object.keys(tables.preferredRegions).length,
    );
    expect(provenance.inventory['preferredVariants']).toBe(
      Object.keys(tables.preferredVariants).length,
    );
    expect(provenance.inventory['grandfathered']).toBe(
      tables.grandfathered.length,
    );
    expect(provenance.inventory['redundant']).toBe(tables.redundant.length);
    expect(provenance.inventory['extensionSingletons']).toBe(
      tables.extensionSingletons.length,
    );

    expect(WALKTHROUGH_LOCALE_PARITY_CORE_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    expect(LOCALE_EXTLANG_PREFIXES.get('cmn')).toBe('zh');
    expect(LOCALE_PREFERRED_LANGUAGES.get('iw')).toBe('he');
    expect(LOCALE_PREFERRED_REGIONS.get('BU')).toBe('MM');
    expect(LOCALE_PREFERRED_VARIANTS.get('heploc')).toBe('alalc97');
    expect(LOCALE_EXTENSION_SINGLETONS.has('t')).toBe(true);
    expect(LOCALE_EXTENSION_SINGLETONS.has('u')).toBe(true);
  });

  it('keeps aliases colliding on one canonical tag', () => {
    const pairs: readonly [string, string][] = [
      ['iw-IL', 'he-IL'],
      ['en-GB-oed', 'en-GB-oxendict'],
      ['i-klingon', 'tlh'],
      ['zh-cmn', 'cmn'],
      ['sgn-US', 'ase'],
    ];
    for (const [leftInput, rightInput] of pairs) {
      const left = admitAuthoredLocale(leftInput);
      const right = admitAuthoredLocale(rightInput);
      expect(left.accepted, leftInput).toBe(true);
      expect(right.accepted, rightInput).toBe(true);
      expect(left.tag, leftInput).toBe(right.tag);
    }
  });

  it('supplies exact, primary-language and fallback selection inputs', () => {
    const request = normalizeVisitorLocale('en-US');
    expect(request.tag).toBe('en-US');
    expect(request.primaryLanguage).toBe('en');
    const declared = [
      normalizeVisitorLocale('en').tag,
      normalizeVisitorLocale('en-GB').tag,
    ];
    expect(declared).not.toContain(request.tag);
    expect(declared).toContain(request.primaryLanguage);

    const scripted = normalizeVisitorLocale('zh-Hant-TW');
    expect(scripted.tag).toBe('zh-Hant-TW');
    expect(scripted.primaryLanguage).toBe('zh');
    expect([normalizeVisitorLocale('zh-Hant').tag, normalizeVisitorLocale('zh').tag])
      .not.toContain(scripted.tag);
    expect([normalizeVisitorLocale('zh-Hant').tag, normalizeVisitorLocale('zh').tag])
      .toContain(scripted.primaryLanguage);

    const privateOnly = normalizeVisitorLocale('x-request');
    expect(privateOnly.tag).toBe('x-request');
    expect(privateOnly.primaryLanguage).toBe('');

    const invalid = normalizeVisitorLocale('en_US');
    expect(invalid.accepted).toBe(false);
    expect(localeResultError(invalid)?.issues[0]?.code).toBe('malformed_locale');
  });

  it('returns immutable, independent refusal data', () => {
    const result = normalizeVisitorLocale('en_US');
    const first = localeResultError(result);
    const second = localeResultError(result);
    expect(first).toBeInstanceOf(WalkthroughLocaleError);
    expect(first).not.toBe(second);
    expect(first?.issues).not.toBe(result.issues);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.issues)).toBe(true);
    expect(Object.isFrozen(first?.issues)).toBe(true);
    expect(Object.isFrozen(first?.issues[0])).toBe(true);
    expect(first?.message).toContain('malformed_locale');
    expect(first?.recoverable).toBe(true);
    expect(localeResultError(admitAuthoredLocale('en'))).toBeUndefined();
  });

  it('names the pinned snapshot for unsupported authored values', () => {
    const language = admitAuthoredLocale('zz');
    expect(localeResultError(language)?.issues[0]).toMatchObject({
      code: 'unsupported_registry_version',
      subtag: 'zz',
      snapshot: LOCALE_REGISTRY_FILE_DATE,
    });
    expect(language.issues[0]?.message).toContain(LOCALE_REGISTRY_FILE_DATE);

    const singleton = admitAuthoredLocale('en-a-bbb');
    expect(localeResultError(singleton)?.issues[0]).toMatchObject({
      code: 'unsupported_registry_version',
      subtag: 'a',
      snapshot: LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
    });
    expect(singleton.issues[0]?.message).toContain(
      LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
    );
  });

  it('enforces the 64/65-character boundary and alias output bound', () => {
    const within = `x${'-abcdefgh'.repeat(7)}`;
    expect(within).toHaveLength(WALKTHROUGH_LOCALE_MAX_CHARACTERS);
    expect(admitAuthoredLocale(within).accepted).toBe(true);
    expect(normalizeVisitorLocale(within).accepted).toBe(true);

    const beyond = `x${'-abcdefg'.repeat(8)}`;
    expect(beyond).toHaveLength(WALKTHROUGH_LOCALE_MAX_CHARACTERS + 1);
    expect(localeResultError(admitAuthoredLocale(beyond))?.issues[0]?.code).toBe(
      'too_long',
    );
    expect(
      localeResultError(normalizeVisitorLocale(beyond))?.issues[0]?.code,
    ).toBe('too_long');

    const alias = normalizeVisitorLocale('en-GB-oed');
    expect(alias.accepted).toBe(true);
    expect(alias.tag).toBe('en-GB-oxendict');
    expect(alias.tag.length).toBeLessThanOrEqual(
      WALKTHROUGH_LOCALE_MAX_CHARACTERS,
    );
  });

  it('stays deterministic and separates authored from visitor policy', () => {
    expect(admitAuthoredLocale('ZH-cmn-Hans-CN')).toEqual(
      admitAuthoredLocale('ZH-cmn-Hans-CN'),
    );
    expect(admitAuthoredLocale('ZH-cmn-Hans-CN').tag).toBe('cmn-Hans-CN');
    expect(normalizeVisitorLocale('en-xyz').accepted).toBe(true);
    expect(normalizeVisitorLocale('en-xyz').tag).toBe('en-xyz');
    expect(admitAuthoredLocale('en-xyz').accepted).toBe(false);
  });

  it('requires equal-length private-use range subtags', () => {
    for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
      for (const input of [
        'qaa',
        'qtz',
        'en-Qaaa',
        'en-Qabx',
        'en-AA',
        'en-QM',
        'en-QZ',
        'en-XA',
        'en-XZ',
        'en-ZZ',
      ]) {
        expect(operation(input).accepted, input).toBe(true);
      }
    }

    for (const input of ['qaaa', 'qaab', 'qaaabcd', 'QAAA']) {
      const result = admitAuthoredLocale(input);
      expect(result.accepted, input).toBe(false);
      expect(result.tag, input).toBe('');
      expect(localeResultError(result)?.issues[0]?.code, input).toBe(
        'unsupported_registry_version',
      );
      expect(result.issues[0]?.subtag, input).toBe(input.toLowerCase());
    }
    for (const [input, canonical] of [
      ['qaaa', 'qaaa'],
      ['qaab', 'qaab'],
      ['qaaabcd', 'qaaabcd'],
      ['QAAA', 'qaaa'],
    ] as const) {
      const result = normalizeVisitorLocale(input);
      expect(result.accepted, input).toBe(true);
      expect(result.tag, input).toBe(canonical);
      expect(result.primaryLanguage, input).toBe(canonical);
    }
  });

  it('rejects variants that collide after preferred substitution', () => {
    for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
      for (const input of [
        'ja-Latn-heploc-alalc97',
        'ja-Latn-alalc97-heploc',
        'JA-latn-HEPLOC-alalc97',
      ]) {
        const result = operation(input);
        expect(result.accepted, input).toBe(false);
        expect(result.tag, input).toBe('');
        expect(localeResultError(result)?.issues[0]?.code, input).toBe(
          'duplicate_variant',
        );
        expect(result.issues[0]?.subtag, input).toBe('alalc97');
        expect(result.issues[0]?.message, input).toContain('Preferred-Value');
      }
    }
    for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
      const valid = operation('ja-Latn-heploc');
      expect(valid.accepted).toBe(true);
      expect(valid.tag).toBe('ja-Latn-alalc97');
      const repeated = operation(valid.tag);
      expect(repeated.accepted).toBe(true);
      expect(repeated.tag).toBe(valid.tag);
    }
  });

  it('checks non-ASCII before the character bound', () => {
    const cases = [
      ['multibyte-33', 'é'.repeat(33)],
      ['multibyte-65', 'é'.repeat(65)],
      ['nonbmp-short', 'en-😀'],
      ['nonbmp-long', `en-${'😀'.repeat(20)}`],
      ['ascii-64-then-multibyte', `${'a'.repeat(64)}é`],
      ['utf16-64-utf8-65-mixed', `en-${'a'.repeat(60)}é`],
    ] as const;
    for (const [name, input] of cases) {
      for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
        const result = operation(input);
        expect(result.accepted, name).toBe(false);
        expect(localeResultError(result)?.issues[0]?.code, name).toBe(
          'non_ascii',
        );
        expect(result.tag, name).toBe('');
      }
    }
    for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
      expect(localeResultError(operation(''))?.issues[0]?.code).toBe(
        'empty_locale',
      );
      expect(
        localeResultError(
          operation('a'.repeat(WALKTHROUGH_LOCALE_MAX_CHARACTERS + 1)),
        )?.issues[0]?.code,
      ).toBe('too_long');
    }
  });

  it('applies the canonical output bound to supported public input', () => {
    const input = `ja-Latn-heploc-x-${'abcdefgh-'.repeat(5)}ab`;
    expect(input).toHaveLength(WALKTHROUGH_LOCALE_MAX_CHARACTERS);
    for (const operation of [admitAuthoredLocale, normalizeVisitorLocale]) {
      const result = operation(input);
      expect(result.accepted).toBe(false);
      expect(result.tag).toBe('');
      expect(localeResultError(result)?.issues[0]?.code).toBe('too_long');
    }
  });

  it('keeps every accepted canonical tag idempotent', () => {
    const corpus = readLocaleCorpus();
    for (const vector of corpus.vectors) {
      if (!vector.want.accepted) continue;
      const operation = operationFor(vector.operation);
      const first = operation(vector.input);
      expect(first.accepted, vector.id).toBe(true);
      const second = operation(first.tag);
      expect(second.accepted, `${vector.id}: ${first.tag}`).toBe(true);
      expect(second.tag, vector.id).toBe(first.tag);
      expect(second.primaryLanguage, vector.id).toBe(first.primaryLanguage);
    }
  });
});
