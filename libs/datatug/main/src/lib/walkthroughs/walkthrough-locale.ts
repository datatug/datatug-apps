/**
 * Pure, framework-free mirror of `datatug-core/pkg/walkthrough/locale.go`.
 *
 * Two separate operations share one pinned BCP-47 profile: authored locale
 * fields must be registered in the exact IANA snapshots, while visitor
 * requests keep syntactically well-formed unknown values for the later
 * catalogue selector. Neither operation reads the browser language, Intl,
 * ICU, CLDR, the network or storage, and neither renders or navigates.
 */
import {
  LOCALE_EXTENSION_SINGLETONS,
  LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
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
  LOCALE_SCRIPTS,
  LOCALE_VARIANTS,
} from './walkthrough-locale-tables';

export const WALKTHROUGH_LOCALE_PROFILE = 'datatug-bcp47-profile/1';

/** Inclusive bound on both the input tag and the canonical tag, in characters. */
export const WALKTHROUGH_LOCALE_MAX_CHARACTERS = 64;

export const LocaleIssueCode = Object.freeze({
  empty: 'empty_locale',
  tooLong: 'too_long',
  nonAscii: 'non_ascii',
  malformed: 'malformed_locale',
  duplicateVariant: 'duplicate_variant',
  duplicateSingleton: 'duplicate_singleton',
  reservedExtlangPosition: 'reserved_extlang_position',
  extlangPrefixMismatch: 'extlang_prefix_mismatch',
  unsupportedRegistryVersion: 'unsupported_registry_version',
} as const);

export type LocaleIssueCode =
  (typeof LocaleIssueCode)[keyof typeof LocaleIssueCode];

export interface LocaleIssue {
  readonly code: LocaleIssueCode;
  readonly subtag?: string;
  readonly snapshot?: string;
  readonly message: string;
}

/**
 * One locale outcome. `tag` is the canonical comparison key when accepted;
 * aliases that collide on it must be rejected as duplicate catalogue tags.
 * `primaryLanguage` is empty for private-use-only and unreplaced irregular
 * grandfathered tags.
 */
export interface LocaleResult {
  readonly accepted: boolean;
  readonly tag: string;
  readonly primaryLanguage: string;
  readonly issues: readonly LocaleIssue[];
}

/** Recoverable locale refusal carrying an independent issue snapshot. */
export class WalkthroughLocaleError extends Error {
  readonly issues: readonly LocaleIssue[];

  constructor(issues: readonly LocaleIssue[]) {
    const first = issues[0];
    const message =
      issues.length === 1 && first !== undefined
        ? `walkthrough: ${first.code} at ${first.subtag ?? ''}: ${first.message}`
        : `walkthrough: ${issues.length} locale issues`;
    super(message);
    this.name = 'WalkthroughLocaleError';
    this.issues = Object.freeze(
      issues.map((issue) => Object.freeze({ ...issue })),
    );
  }

  get recoverable(): boolean {
    return true;
  }
}

/** Return the recoverable refusal for a refused result, or undefined. */
export function localeResultError(
  result: LocaleResult,
): WalkthroughLocaleError | undefined {
  return result.accepted ? undefined : new WalkthroughLocaleError(result.issues);
}

interface LocaleWholeTagRecord {
  readonly tag: string;
  readonly preferred: string;
}

interface LocaleRange {
  readonly low: string;
  readonly high: string;
}

interface LocaleExtension {
  singleton: string;
  payload: string[];
}

interface LocaleParts {
  language: string;
  extlang: string;
  script: string;
  region: string;
  variants: string[];
  extensions: LocaleExtension[];
  privateUse: string[];
  privateOnly: boolean;
}

interface LocaleParseResult {
  readonly parts: LocaleParts;
  readonly issue?: LocaleIssue;
}

const WHOLE_TAGS: ReadonlyMap<string, LocaleWholeTagRecord> = new Map(
  [...LOCALE_GRANDFATHERED_RECORDS, ...LOCALE_REDUNDANT_RECORDS].map(
    (record) => [record.tag.toLowerCase(), record] as const,
  ),
);

function emptyParts(): LocaleParts {
  return {
    language: '',
    extlang: '',
    script: '',
    region: '',
    variants: [],
    extensions: [],
    privateUse: [],
    privateOnly: false,
  };
}

function success(tag: string, primaryLanguage: string): LocaleResult {
  return Object.freeze({
    accepted: true,
    tag,
    primaryLanguage,
    issues: Object.freeze([] as LocaleIssue[]),
  });
}

function refusal(issue: LocaleIssue): LocaleResult {
  return Object.freeze({
    accepted: false,
    tag: '',
    primaryLanguage: '',
    issues: Object.freeze([Object.freeze(issue)]),
  });
}

function malformed(message: string): LocaleIssue {
  return { code: LocaleIssueCode.malformed, message };
}

function unsupportedValue(kind: string, subtag: string): LocaleIssue {
  return {
    code: LocaleIssueCode.unsupportedRegistryVersion,
    subtag,
    snapshot: LOCALE_REGISTRY_FILE_DATE,
    message: `${kind} subtag '${subtag}' is not recognized in the IANA Language Subtag Registry ${LOCALE_REGISTRY_FILE_DATE}`,
  };
}

function unsupportedSingleton(singleton: string): LocaleIssue {
  return {
    code: LocaleIssueCode.unsupportedRegistryVersion,
    subtag: singleton,
    snapshot: LOCALE_EXTENSIONS_REGISTRY_FILE_DATE,
    message: `extension singleton '${singleton}' is not registered in the IANA Language Tag Extensions Registry ${LOCALE_EXTENSIONS_REGISTRY_FILE_DATE}`,
  };
}

function rangeContains(ranges: readonly LocaleRange[], value: string): boolean {
  return ranges.some((range) => {
    // Each registered range is a same-length family. Lexical comparison alone
    // would admit a longer lookalike such as qaaa through qaa..qtz, so the
    // candidate must match both endpoints in length first.
    if (value.length !== range.low.length || value.length !== range.high.length) {
      return false;
    }
    return value >= range.low && value <= range.high;
  });
}

/**
 * Admit one authored `/2` locale field against the pinned registry snapshots.
 * Unknown but well-formed values are a recoverable
 * `unsupported_registry_version`, never a silent rewrite.
 */
export function admitAuthoredLocale(input: string): LocaleResult {
  return resolveLocale(input, true);
}

/**
 * Normalize one visitor request. Well-formed unknown values are preserved for
 * the later exact / primary / fallback selection; malformed syntax is a
 * structured refusal rather than an ambient browser language.
 */
export function normalizeVisitorLocale(input: string): LocaleResult {
  return resolveLocale(input, false);
}

function resolveLocale(input: string, authored: boolean): LocaleResult {
  if (input.length === 0) {
    return refusal({
      code: LocaleIssueCode.empty,
      message: 'explicit locale is empty; absence is a caller decision',
    });
  }
  // ASCII is checked before the bound so both implementations agree that a
  // multibyte or non-BMP input is non_ascii, whatever its UTF-8 byte length or
  // UTF-16 code-unit length would otherwise suggest.
  for (let index = 0; index < input.length; index++) {
    if (input.charCodeAt(index) >= 0x80) {
      return refusal({
        code: LocaleIssueCode.nonAscii,
        message: 'locale must contain only US-ASCII characters',
      });
    }
  }
  if (input.length > WALKTHROUGH_LOCALE_MAX_CHARACTERS) {
    return refusal({
      code: LocaleIssueCode.tooLong,
      message: `locale exceeds ${WALKTHROUGH_LOCALE_MAX_CHARACTERS} characters`,
    });
  }

  const whole = WHOLE_TAGS.get(input.toLowerCase());
  if (whole !== undefined) {
    if (whole.preferred !== '') return resolveLocale(whole.preferred, authored);
    return success(whole.tag, syntaxPrimaryLanguage(whole.tag));
  }

  const parsed = parseLocaleSyntax(input);
  if (parsed.issue !== undefined) return refusal(parsed.issue);
  return resolveLocaleParts(parsed.parts, authored);
}

function resolveLocaleParts(parts: LocaleParts, authored: boolean): LocaleResult {
  const issue = validateLocaleRegistry(parts, authored);
  if (issue !== undefined) return refusal(issue);
  const canonical = canonicalizeLocaleParts(parts);
  const collision = validateCanonicalLocaleParts(canonical);
  if (collision !== undefined) return refusal(collision);
  const tag = renderLocaleParts(canonical);
  if (tag === undefined) {
    return refusal({
      code: LocaleIssueCode.tooLong,
      message: `canonical locale exceeds ${WALKTHROUGH_LOCALE_MAX_CHARACTERS} characters`,
    });
  }
  return success(tag, canonicalPrimaryLanguage(canonical));
}

/**
 * Reject a canonical form that only becomes invalid after Preferred-Value
 * substitution. Variants keep their authored order and are never
 * deduplicated: a collision refuses the whole tag instead of rewriting it.
 */
function validateCanonicalLocaleParts(
  parts: LocaleParts,
): LocaleIssue | undefined {
  const seen = new Set<string>();
  for (const variant of parts.variants) {
    if (seen.has(variant)) {
      return {
        code: LocaleIssueCode.duplicateVariant,
        subtag: variant,
        message: `variant subtag '${variant}' collides after Preferred-Value substitution`,
      };
    }
    seen.add(variant);
  }
  return undefined;
}

function parseLocaleSyntax(input: string): LocaleParseResult {
  const parts = emptyParts();
  const segments = input.split('-');
  for (const segment of segments) {
    if (segment.length === 0) {
      return { parts, issue: malformed('locale contains an empty subtag') };
    }
    if (!isAlphanumeric(segment)) {
      return {
        parts,
        issue: malformed(
          `subtag '${segment}' must contain only ASCII letters and digits`,
        ),
      };
    }
  }

  const first = segments[0];
  if (first !== undefined && first.toLowerCase() === 'x') {
    if (segments.length === 1) {
      return {
        parts,
        issue: malformed('private-use sequence needs at least one subtag'),
      };
    }
    const privateParts = privateUseParts(segments.slice(1));
    if (typeof privateParts === 'string') {
      return { parts, issue: malformed(privateParts) };
    }
    parts.privateOnly = true;
    parts.privateUse = privateParts;
    return { parts };
  }

  const language = first?.toLowerCase() ?? '';
  if (language.length < 2 || language.length > 8 || !isAlphabetic(language)) {
    return {
      parts,
      issue: malformed(
        `primary language subtag '${first ?? ''}' must be 2 to 8 ASCII letters`,
      ),
    };
  }
  parts.language = language;
  let index = 1;

  if (
    language.length <= 3 &&
    index < segments.length &&
    isExtlangShape(segments[index] ?? '')
  ) {
    parts.extlang = (segments[index] ?? '').toLowerCase();
    index++;
    if (index < segments.length && isExtlangShape(segments[index] ?? '')) {
      return {
        parts,
        issue: {
          code: LocaleIssueCode.reservedExtlangPosition,
          subtag: (segments[index] ?? '').toLowerCase(),
          message: `extended language subtag '${segments[index]}' is in a permanently reserved position`,
        },
      };
    }
  }

  if (index < segments.length && isScriptShape(segments[index] ?? '')) {
    parts.script = titleCaseAscii(segments[index] ?? '');
    index++;
  }
  if (index < segments.length && isRegionShape(segments[index] ?? '')) {
    parts.region = (segments[index] ?? '').toUpperCase();
    index++;
  }

  const seenVariants = new Set<string>();
  while (index < segments.length && isVariantShape(segments[index] ?? '')) {
    const variant = (segments[index] ?? '').toLowerCase();
    if (seenVariants.has(variant)) {
      return {
        parts,
        issue: {
          code: LocaleIssueCode.duplicateVariant,
          subtag: variant,
          message: `variant subtag '${variant}' appears more than once`,
        },
      };
    }
    seenVariants.add(variant);
    parts.variants.push(variant);
    index++;
  }

  const seenSingletons = new Set<string>();
  while (index < segments.length) {
    const segment = segments[index] ?? '';
    if (segment.length !== 1) {
      return {
        parts,
        issue: malformed(`unexpected subtag '${segment}' after variants`),
      };
    }
    const singleton = segment.toLowerCase();
    if (singleton === 'x') {
      index++;
      if (index >= segments.length) {
        return {
          parts,
          issue: malformed('private-use sequence needs at least one subtag'),
        };
      }
      const privateParts = privateUseParts(segments.slice(index));
      if (typeof privateParts === 'string') {
        return { parts, issue: malformed(privateParts) };
      }
      parts.privateUse = privateParts;
      return { parts };
    }
    if (seenSingletons.has(singleton)) {
      return {
        parts,
        issue: {
          code: LocaleIssueCode.duplicateSingleton,
          subtag: singleton,
          message: `extension singleton '${singleton}' appears more than once`,
        },
      };
    }
    seenSingletons.add(singleton);
    index++;
    if (index >= segments.length || (segments[index] ?? '').length === 1) {
      return {
        parts,
        issue: malformed(
          `extension singleton '${singleton}' needs at least one 2-8 character subtag`,
        ),
      };
    }
    const extension: LocaleExtension = { singleton, payload: [] };
    while (index < segments.length && (segments[index] ?? '').length !== 1) {
      const payload = segments[index] ?? '';
      if (payload.length < 2 || payload.length > 8) {
        return {
          parts,
          issue: malformed(
            `extension subtag '${payload}' must be 2 to 8 characters`,
          ),
        };
      }
      extension.payload.push(payload.toLowerCase());
      index++;
    }
    parts.extensions.push(extension);
  }

  return { parts };
}

/** Return lowercased private-use subtags, or a refusal message. */
function privateUseParts(segments: readonly string[]): string[] | string {
  const values: string[] = [];
  for (const segment of segments) {
    if (segment.length > 8) {
      return `private-use subtag '${segment}' exceeds 8 characters`;
    }
    values.push(segment.toLowerCase());
  }
  return values;
}

function validateLocaleRegistry(
  parts: LocaleParts,
  authored: boolean,
): LocaleIssue | undefined {
  if (
    authored &&
    !parts.privateOnly &&
    !LOCALE_LANGUAGES.has(parts.language) &&
    !rangeContains(LOCALE_PRIVATE_USE_LANGUAGE_RANGES, parts.language)
  ) {
    return unsupportedValue('language', parts.language);
  }

  if (parts.extlang !== '') {
    const prefix = LOCALE_EXTLANG_PREFIXES.get(parts.extlang);
    if (prefix !== undefined && prefix !== parts.language) {
      return {
        code: LocaleIssueCode.extlangPrefixMismatch,
        subtag: parts.extlang,
        message: `extended language subtag '${parts.extlang}' requires primary language '${prefix}'`,
      };
    }
    if (prefix === undefined && authored) {
      return unsupportedValue('extended language', parts.extlang);
    }
  }

  if (
    authored &&
    parts.script !== '' &&
    !LOCALE_SCRIPTS.has(parts.script) &&
    !rangeContains(LOCALE_PRIVATE_USE_SCRIPT_RANGES, parts.script)
  ) {
    return unsupportedValue('script', parts.script);
  }
  if (
    authored &&
    parts.region !== '' &&
    !LOCALE_REGIONS.has(parts.region) &&
    !rangeContains(LOCALE_PRIVATE_USE_REGION_RANGES, parts.region)
  ) {
    return unsupportedValue('region', parts.region);
  }
  if (authored) {
    for (const variant of parts.variants) {
      if (!LOCALE_VARIANTS.has(variant)) {
        return unsupportedValue('variant', variant);
      }
    }
    for (const extension of parts.extensions) {
      if (!LOCALE_EXTENSION_SINGLETONS.has(extension.singleton)) {
        return unsupportedSingleton(extension.singleton);
      }
    }
  }
  return undefined;
}

/**
 * Return the registered Preferred-Value for a value, or the value itself when
 * the table has none. All four subtag mappings share this pure path, so the
 * currently empty script table keeps its future semantics without a separate
 * untestable branch.
 */
function preferredSubtag(
  table: ReadonlyMap<string, string>,
  value: string,
): string {
  const preferred = table.get(value);
  return preferred === undefined ? value : preferred;
}

function canonicalizeLocaleParts(parts: LocaleParts): LocaleParts {
  const canonical: LocaleParts = {
    language: parts.language,
    extlang: parts.extlang,
    script: parts.script,
    region: parts.region,
    variants: [...parts.variants],
    extensions: parts.extensions.map((extension) => ({
      singleton: extension.singleton,
      payload: [...extension.payload],
    })),
    privateUse: [...parts.privateUse],
    privateOnly: parts.privateOnly,
  };
  canonical.language = preferredSubtag(
    LOCALE_PREFERRED_LANGUAGES,
    canonical.language,
  );
  if (canonical.extlang !== '') {
    if (LOCALE_EXTLANG_PREFIXES.has(canonical.extlang)) {
      canonical.language = preferredSubtag(
        LOCALE_PREFERRED_LANGUAGES,
        canonical.extlang,
      );
      canonical.extlang = '';
    }
  }
  canonical.script = preferredSubtag(LOCALE_PREFERRED_SCRIPTS, canonical.script);
  canonical.region = preferredSubtag(LOCALE_PREFERRED_REGIONS, canonical.region);
  canonical.variants = canonical.variants.map((variant) =>
    preferredSubtag(LOCALE_PREFERRED_VARIANTS, variant),
  );
  canonical.extensions.sort((left, right) =>
    left.singleton < right.singleton
      ? -1
      : left.singleton > right.singleton
        ? 1
        : 0,
  );
  return canonical;
}

function renderLocaleParts(parts: LocaleParts): string | undefined {
  const segments: string[] = [];
  if (parts.privateOnly) {
    segments.push('x', ...parts.privateUse);
  } else {
    segments.push(parts.language);
    if (parts.extlang !== '') segments.push(parts.extlang);
    if (parts.script !== '') segments.push(parts.script);
    if (parts.region !== '') segments.push(parts.region);
    segments.push(...parts.variants);
    for (const extension of parts.extensions) {
      segments.push(extension.singleton, ...extension.payload);
    }
    if (parts.privateUse.length > 0) {
      segments.push('x', ...parts.privateUse);
    }
  }
  const tag = segments.join('-');
  return tag.length > WALKTHROUGH_LOCALE_MAX_CHARACTERS ? undefined : tag;
}

function canonicalPrimaryLanguage(parts: LocaleParts): string {
  return parts.privateOnly ? '' : parts.language;
}

function syntaxPrimaryLanguage(tag: string): string {
  const parsed = parseLocaleSyntax(tag);
  if (parsed.issue !== undefined) return '';
  return canonicalPrimaryLanguage(parsed.parts);
}

function isAlphaCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAlphaDigitCode(code: number): boolean {
  return isAlphaCode(code) || (code >= 48 && code <= 57);
}

function isAlphanumeric(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (!isAlphaDigitCode(value.charCodeAt(index))) return false;
  }
  return true;
}

function isAlphabetic(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    if (!isAlphaCode(value.charCodeAt(index))) return false;
  }
  return true;
}

function isNumeric(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code < 48 || code > 57) return false;
  }
  return true;
}

function isExtlangShape(value: string): boolean {
  return value.length === 3 && isAlphabetic(value);
}

function isScriptShape(value: string): boolean {
  return value.length === 4 && isAlphabetic(value);
}

function isRegionShape(value: string): boolean {
  return (
    (value.length === 2 && isAlphabetic(value)) ||
    (value.length === 3 && isNumeric(value))
  );
}

function isVariantShape(value: string): boolean {
  if (value.length < 4 || value.length > 8 || !isAlphanumeric(value)) {
    return false;
  }
  const first = value.charCodeAt(0);
  return first >= 48 && first <= 57 ? true : value.length >= 5;
}

function titleCaseAscii(value: string): string {
  const lower = value.toLowerCase();
  return lower.slice(0, 1).toUpperCase() + lower.slice(1);
}
