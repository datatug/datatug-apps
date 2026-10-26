/**
 * Pure catalogue admission, deterministic /2 locale selection and narrative
 * text accounting.
 *
 * The catalogue file is a closed JSON object; selection canonicalizes both the
 * visitor request and the declared tags with the shared Task2a3a BCP-47 profile
 * and never consults Intl, the browser language, the network or storage.
 */
import {
  NarrativeChecker,
  WALKTHROUGH_NARRATIVE_LIMITS,
  decodeNarrativeAsset,
  narrativeIssues,
  type WalkthroughNarrativeIssue,
} from './walkthrough-narrative';
import { WalkthroughIssueCode } from './walkthrough-error';
import { jsonMember, jsonPointerChild } from './walkthrough-json';
import { admitAuthoredLocale, normalizeVisitorLocale } from './walkthrough-locale';
import { sha256Hex } from './walkthrough-digest';

export interface WalkthroughMessageCatalogue {
  readonly schemaVersion: string;
  readonly locale: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface WalkthroughCatalogueResult {
  readonly accepted: boolean;
  readonly digest: string;
  readonly catalogue?: WalkthroughMessageCatalogue;
  readonly issues: readonly WalkthroughNarrativeIssue[];
}

const CATALOGUE_FIELDS = new Set(['schemaVersion', 'locale', 'messages']);
const CATALOGUE_KEY_PATTERN = /^[a-z][a-z0-9.-]{0,127}$/u;

export function parseWalkthroughMessageCatalogue(
  bytes: Uint8Array,
): WalkthroughCatalogueResult {
  const digest = sha256Hex(bytes);
  const decoded = decodeNarrativeAsset(
    bytes,
    WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueBytes,
    'message catalogue',
  );
  if (decoded.issue !== undefined) {
    return { accepted: false, digest, issues: [decoded.issue] };
  }
  const root = decoded.root;
  if (root === undefined) {
    return {
      accepted: false,
      digest,
      issues: [{ code: 'invalid_json', path: '', message: 'invalid JSON' }],
    };
  }
  const checker = new NarrativeChecker('training');
  checker.schemaVersionOne(root, '');
  const locale = checker.authoredLocale(root, '', 'locale', true);
  const values: Record<string, string> = {};
  const messagesValue = jsonMember(root, 'messages');
  if (messagesValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      '/messages',
      'required field is missing',
    );
  } else if (messagesValue.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      '/messages',
      'must be a JSON object',
    );
  } else {
    if (messagesValue.members.length < 1) {
      checker.report(
        WalkthroughIssueCode.tooMany,
        '/messages',
        'must contain at least 1 message',
      );
    }
    if (messagesValue.members.length > WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueMessages) {
      checker.report(
        WalkthroughIssueCode.tooMany,
        '/messages',
        `must contain at most ${WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueMessages} messages`,
      );
    }
    for (const member of messagesValue.members) {
      const path = jsonPointerChild('/messages', member.key);
      if (!CATALOGUE_KEY_PATTERN.test(member.key)) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          path,
          'message key must match ^[a-z][a-z0-9.-]{0,127}$',
        );
      }
      if (member.value.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          path,
          'message must be a string',
        );
        continue;
      }
      if (member.value.value === '') {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          path,
          'message must not be empty',
        );
        continue;
      }
      if (utf8ByteLength(member.value.value) > WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes) {
        checker.report(
          WalkthroughIssueCode.tooLong,
          path,
          `message must be at most ${WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes} UTF-8 bytes`,
        );
        continue;
      }
      values[member.key] = member.value.value;
    }
  }
  checker.rejectUnknown(root, '', CATALOGUE_FIELDS);
  if (checker.issues.length > 0) {
    return {
      accepted: false,
      digest,
      issues: narrativeIssues(checker.issues),
    };
  }
  return {
    accepted: true,
    digest,
    catalogue: { schemaVersion: '1', locale, values },
    issues: [],
  };
}

export function walkthroughCatalogueKeys(
  catalogue: WalkthroughMessageCatalogue,
): readonly string[] {
  return Object.keys(catalogue.values).sort();
}

export function walkthroughMessageCatalogueProjection(
  catalogue: WalkthroughMessageCatalogue,
): Record<string, unknown> {
  const messages: Record<string, string> = {};
  for (const key of walkthroughCatalogueKeys(catalogue)) {
    messages[key] = catalogue.values[key] as string;
  }
  return {
    schemaVersion: catalogue.schemaVersion,
    locale: catalogue.locale,
    messages,
  };
}

export interface WalkthroughNarrativeLocaleChoice {
  readonly requestedLocale: string;
  readonly selectedLocale: string;
  readonly matched: 'exact' | 'primary' | 'fallback';
  readonly fallbackLocale: string;
}

export interface WalkthroughNarrativeLocaleResult {
  readonly accepted: boolean;
  readonly choice: WalkthroughNarrativeLocaleChoice;
  readonly issues: readonly WalkthroughNarrativeIssue[];
}

const EMPTY_CHOICE: WalkthroughNarrativeLocaleChoice = Object.freeze({
  requestedLocale: '',
  selectedLocale: '',
  matched: 'fallback',
  fallbackLocale: '',
});

export function selectWalkthroughNarrativeLocale(
  request: string | undefined,
  declaredLocales: readonly string[],
  defaultLocale: string,
  fallbackLocale: string,
): WalkthroughNarrativeLocaleResult {
  const checker = new NarrativeChecker('training');
  const declared: string[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of declaredLocales.entries()) {
    const result = admitAuthoredLocale(raw);
    if (!result.accepted) {
      reportLocaleIssues(checker, `/declaredLocales/${index}`, result.issues);
      continue;
    }
    if (seen.has(result.tag)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        `/declaredLocales/${index}`,
        `catalogue locale "${result.tag}" is repeated after canonicalization`,
      );
      continue;
    }
    seen.add(result.tag);
    declared.push(result.tag);
  }
  const defaultResult = admitAuthoredLocale(defaultLocale);
  if (!defaultResult.accepted) {
    reportLocaleIssues(checker, '/defaultLocale', defaultResult.issues);
  }
  const fallbackResult = admitAuthoredLocale(fallbackLocale);
  if (!fallbackResult.accepted) {
    reportLocaleIssues(checker, '/fallbackLocale', fallbackResult.issues);
  }
  if (defaultResult.accepted && !seen.has(defaultResult.tag)) {
    checker.report(
      WalkthroughIssueCode.invalidReference,
      '/defaultLocale',
      'the default locale has no pinned catalogue',
    );
  }
  if (fallbackResult.accepted && !seen.has(fallbackResult.tag)) {
    checker.report(
      WalkthroughIssueCode.invalidReference,
      '/fallbackLocale',
      'the fallback locale has no pinned catalogue',
    );
  }
  if (checker.issues.length > 0) {
    return {
      accepted: false,
      choice: EMPTY_CHOICE,
      issues: narrativeIssues(checker.issues),
    };
  }
  if (request === undefined) {
    return {
      accepted: true,
      choice: {
        requestedLocale: defaultResult.tag,
        selectedLocale: defaultResult.tag,
        matched: 'exact',
        fallbackLocale: fallbackResult.tag,
      },
      issues: [],
    };
  }
  const normalized = normalizeVisitorLocale(request);
  if (!normalized.accepted) {
    reportLocaleIssues(checker, '/request', normalized.issues);
    return {
      accepted: false,
      choice: EMPTY_CHOICE,
      issues: narrativeIssues(checker.issues),
    };
  }
  const base = {
    requestedLocale: normalized.tag,
    fallbackLocale: fallbackResult.tag,
  };
  if (seen.has(normalized.tag)) {
    return {
      accepted: true,
      choice: { ...base, matched: 'exact', selectedLocale: normalized.tag },
      issues: [],
    };
  }
  if (normalized.primaryLanguage !== '' && seen.has(normalized.primaryLanguage)) {
    return {
      accepted: true,
      choice: {
        ...base,
        matched: 'primary',
        selectedLocale: normalized.primaryLanguage,
      },
      issues: [],
    };
  }
  return {
    accepted: true,
    choice: { ...base, matched: 'fallback', selectedLocale: fallbackResult.tag },
    issues: [],
  };
}

function reportLocaleIssues(
  checker: NarrativeChecker,
  path: string,
  issues: readonly { readonly code: string; readonly message: string }[],
): void {
  for (const issue of issues) {
    checker.report(
      issue.code as unknown as Parameters<NarrativeChecker['report']>[0],
      path,
      issue.message,
    );
  }
}

export interface WalkthroughNarrativeTextItem {
  readonly path: string;
  readonly sha256: string;
  readonly pinnedBytes: string;
  readonly actualBytes: number;
  readonly perAssetLimit: boolean;
}

export interface WalkthroughNarrativeTextResult {
  readonly bytes: string;
  readonly issues: readonly WalkthroughNarrativeIssue[];
}

/**
 * Sums unique canonical source+path text contributions. Identical aliases
 * count once; conflicting pins at one path reject; different paths count
 * separately even when their bytes and digest are equal.
 */
export function accountWalkthroughNarrativeText(
  items: readonly WalkthroughNarrativeTextItem[],
): WalkthroughNarrativeTextResult {
  const issues: WalkthroughNarrativeIssue[] = [];
  const seen = new Map<string, WalkthroughNarrativeTextItem>();
  let total = 0;
  for (const item of items) {
    const pinned = lexemeAsSafeInt(
      item.pinnedBytes,
      WALKTHROUGH_NARRATIVE_LIMITS.maxTextBytes + 1,
    );
    if (pinned === undefined) {
      issues.push({
        code: 'invalid_value',
        path: '',
        message: 'a text asset byte count is not representable',
      });
      continue;
    }
    if (item.actualBytes !== pinned) {
      issues.push({
        code: 'byte_count_mismatch',
        path: '',
        message: `text asset ${item.path} actual bytes disagree with its pin`,
      });
      continue;
    }
    const existing = seen.get(item.path);
    if (existing !== undefined) {
      if (
        existing.sha256 !== item.sha256 ||
        existing.pinnedBytes !== item.pinnedBytes
      ) {
        issues.push({
          code: 'mismatch',
          path: '',
          message: `conflicting pins for canonical source+path ${item.path}`,
        });
      }
      continue;
    }
    seen.set(item.path, item);
    if (
      item.perAssetLimit &&
      pinned > WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes
    ) {
      issues.push({
        code: 'too_long',
        path: '',
        message: `text asset ${item.path} exceeds 64 KiB`,
      });
      continue;
    }
    total += pinned;
  }
  if (total > WALKTHROUGH_NARRATIVE_LIMITS.maxTextBytes) {
    issues.push({
      code: 'too_large',
      path: '',
      message: 'narrative sidecar, catalogues and package text exceed 6 MiB',
    });
  }
  return { bytes: String(total), issues };
}

export function lexemeAsSafeInt(
  lexeme: string,
  max: number,
): number | undefined {
  if (!/^(0|[1-9][0-9]*)$/u.test(lexeme)) return undefined;
  if (lexeme.length > 16) return undefined;
  const value = Number(lexeme);
  if (!Number.isSafeInteger(value) || value > max) return undefined;
  return value;
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}
