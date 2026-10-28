/**
 * Pure TypeScript mirror of Core's stage-1 training-package inventory contract
 * (`datatug-core/pkg/walkthrough/training_package.go` at
 * `3c9740899ab7d721ddb569c5173e3d9bba1be8e8`).
 *
 * The caller supplies the exact pinned index bytes, declared child bytes and a
 * trusted external binding. This module parses the closed root object and every
 * package-local record array; it reads no file, fetches nothing, executes
 * nothing and holds no live authority.
 *
 * It is deliberately additive: no existing walkthrough module is edited and no
 * root export is wired.
 */
import {
  WalkthroughIssueCode,
  type WalkthroughIssue,
} from './walkthrough-error';
import {
  jsonMember,
  jsonPointerChild,
  jsonPointerIndex,
  type WalkthroughJson,
} from './walkthrough-json';
import type { ChallengeManifest } from '../challenges/challenge-contract';
import type {
  WalkthroughAssetReference,
  WalkthroughContentPin,
  WalkthroughPackageReference,
} from './walkthrough-contract';
import type { WalkthroughProjectIdentity } from './walkthrough-source';
import {
  emptyNativeTypedValue,
  parseRfc3339,
  runeCount,
  validInputValue,
  validNativeCheck,
  validParameterName,
  validQueryRef,
  validTypedValue,
  type HydratedQueryParameter,
  type NativeBinding,
  type NativeCheck,
  type NativeInput,
  type NativeInputValue,
  type NativeStep,
  type NativeTypedValue,
  type NativeValidator,
} from './walkthrough-package-native';

/** The only training package index schema this stage admits. */
export const PACKAGE_SCHEMA_V1 = 'datatug-training-package/1';

/** Inventory bounds owned by the training-package format. */
export const PACKAGE_LIMITS = Object.freeze({
  maxIndexBytes: 1 << 20,
  maxAssets: 1000,
  maxRecords: 200,
  maxPresentationTargets: 1000,
  maxCaseFindings: 1000,
  maxCaseTimeline: 1000,
  maxTextAssetBytes: 64 << 10,
  maxTextBytes: 6 << 20,
  maxBinaryBytes: 64 << 20,
  maxChallengeFixtureBytes: 10 << 20,
  maxTitleChars: 120,
  maxTextChars: 400,
});

/**
 * The shared walkthrough code set plus Core's inventory-only `missing_asset`
 * code. The shared union in `walkthrough-error.ts` predates that Core code, so
 * the package stage carries the one addition locally instead of editing a
 * shared module another lane owns. A root-owned follow-up can add it there.
 */
export type PackageIssueCode = WalkthroughIssueCode | 'missing_asset';

/** One structured package refusal. Path is a JSON Pointer; `''` is the root. */
export interface PackageIssue {
  readonly code: PackageIssueCode;
  readonly path: string;
  readonly message: string;
}

/** Trusted external owner context, never duplicated inside package JSON. */
export interface WalkthroughTrainingPackageBinding {
  /** The resolved declaring project identity; opaque to this stage. */
  readonly project?: WalkthroughProjectIdentity;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly packageSha256: string;
  readonly scenarioId: string;
  /** Canonical positive decimal lexeme. */
  readonly scenarioRevision: string;
}

/** One caller-supplied child file. */
export interface WalkthroughTrainingPackageAssetBytes {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** One pure package-stage admission request. */
export interface WalkthroughTrainingPackageInput {
  readonly reference: WalkthroughPackageReference;
  readonly indexBytes: Uint8Array;
  readonly assets: readonly WalkthroughTrainingPackageAssetBytes[];
  readonly binding: WalkthroughTrainingPackageBinding;
}

/** A fictional presentation identity; never an actor UID or credential. */
export interface TrainingFictionalActor {
  readonly id: string;
  readonly name: string;
}

/** One package query bound to its fixture-only source. */
export interface TrainingSourceBinding {
  readonly id: string;
  readonly fixtureAssetId: string;
}

export interface TrainingRecordColumn {
  readonly name: string;
  readonly type: string;
}

export interface TrainingRecords {
  readonly columns: readonly TrainingRecordColumn[];
  readonly rows: readonly (readonly NativeTypedValue[])[];
}

export interface TrainingLogEntry {
  readonly id: string;
  readonly at: string;
  readonly actorId: string;
  readonly kind: string;
  readonly message: string;
}

/** One exact scalar SQL parameter default. */
export interface TrainingParameterDefault {
  readonly kind: string;
  readonly text: string;
  readonly bool: boolean;
  /** Exact integer lexeme for `integer`. */
  readonly number: string;
  readonly float: number;
}

export interface TrainingParameter {
  readonly id: string;
  readonly type: string;
  readonly title?: string;
  readonly isRequired?: boolean;
  readonly defaultValue?: TrainingParameterDefault;
}

/** The closed query-metadata codec projection; not a hydrated request. */
export interface TrainingQueryMetadata {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly connectionId: string;
  readonly parameters: readonly TrainingParameter[];
}

/** An unsaved, display-only Watch proposal. */
export interface TrainingWatchRecommendation {
  readonly title: string;
  readonly checkId: string;
  readonly checkVersion: string;
  readonly inputs: ReadonlyMap<string, NativeInputValue>;
  readonly intervalSeconds: string;
  readonly trigger: string;
  readonly initialObservation: string;
  readonly mode: string;
  readonly cooldownSeconds: string;
  readonly recovery: boolean;
}

/** One verified inventory entry and its codec projection. */
export interface TrainingPackageAsset {
  readonly id: string;
  readonly kind: string;
  readonly mediaType: string;
  readonly reference: WalkthroughAssetReference;
  readonly text: string;
  readonly records?: TrainingRecords;
  readonly log?: readonly TrainingLogEntry[];
  readonly metadata?: TrainingQueryMetadata;
  readonly check?: NativeCheck;
  readonly manifest?: ChallengeManifest;
  readonly watch?: TrainingWatchRecommendation;
  readonly binary: boolean;
}

/** One Case-local native Finding projection. */
export interface TrainingFinding {
  readonly id: string;
  readonly text: string;
  readonly status: string;
  readonly evidenceRefs: readonly string[];
  readonly hasEvidenceRefs: boolean;
}

export interface TrainingTimelineRef {
  readonly kind: string;
  readonly id: string;
}

export interface TrainingTimelineEntry {
  readonly id: string;
  readonly at: string;
  readonly actorId: string;
  readonly type: string;
  readonly ref: TrainingTimelineRef;
}

export interface TrainingCase {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly context: ReadonlyMap<string, NativeInputValue>;
  readonly incidentIds: readonly string[];
  readonly evidenceIds: readonly string[];
  readonly findings: readonly TrainingFinding[];
  readonly timeline: readonly TrainingTimelineEntry[];
}

export interface TrainingIncident {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly evidenceIds: readonly string[];
}

export interface TrainingCheckRecord {
  readonly id: string;
  readonly definitionAssetId: string;
}

export interface TrainingQueryRecord {
  readonly id: string;
  readonly metadataAssetId: string;
  readonly bodyAssetId: string;
  readonly sourceId: string;
  /** Present only after the separately pinned metadata and body verified. */
  readonly hydrated?: import('./walkthrough-package-native').HydratedQuery;
}

export interface TrainingChallengeFixture {
  readonly fixtureId: string;
  readonly assetId: string;
}

export interface TrainingChallengeRecord {
  readonly id: string;
  readonly revision: string;
  readonly manifestAssetId: string;
  readonly fixtures: readonly TrainingChallengeFixture[];
}

export interface TrainingProposal {
  readonly id: string;
  readonly kind: string;
  readonly definitionId: string;
  readonly evidenceIds: readonly string[];
  readonly rationale: string;
}

export interface TrainingPresentationTarget {
  readonly id: string;
  readonly kind: string;
  readonly refId: string;
}

/** One unique canonical source+path contribution. */
export interface TrainingAssetContribution {
  readonly path: string;
  readonly sha256: string;
  readonly class: string;
  readonly bytes: string;
  readonly assetIds: readonly string[];
}

/** The trusted binding with its resolved project identity narrowed to present. */
export interface AdmittedTrainingPackageBinding
  extends WalkthroughTrainingPackageBinding {
  readonly project: WalkthroughProjectIdentity;
}

/**
 * The defensive, read-only package-stage snapshot. Only typed projections and
 * pins are retained; caller byte slices are never aliased and raw fixture bytes
 * are not retained.
 */
export interface AdmittedTrainingPackage {
  readonly schema: string;
  readonly id: string;
  readonly revision: string;
  readonly reference: WalkthroughPackageReference;
  readonly binding: AdmittedTrainingPackageBinding;
  readonly assets: readonly TrainingPackageAsset[];
  readonly fictionalActors: readonly TrainingFictionalActor[];
  readonly sources: readonly TrainingSourceBinding[];
  readonly cases: readonly TrainingCase[];
  readonly incidents: readonly TrainingIncident[];
  readonly checks: readonly TrainingCheckRecord[];
  readonly queries: readonly TrainingQueryRecord[];
  readonly challenges: readonly TrainingChallengeRecord[];
  readonly proposals: readonly TrainingProposal[];
  readonly presentationTargets: readonly TrainingPresentationTarget[];
  readonly textBytes: string;
  readonly binaryBytes: string;
  readonly contributions: readonly TrainingAssetContribution[];
}

/** The outcome of package admission; `package` exists only when admitted. */
export interface WalkthroughTrainingPackageResult {
  readonly admitted: boolean;
  readonly newerClient: boolean;
  readonly reference: WalkthroughPackageReference;
  readonly package?: AdmittedTrainingPackage;
  readonly issues: readonly PackageIssue[];
}

/** Recoverable refusal with no partially admitted package. */
export class TrainingPackageRefusal extends Error {
  readonly issues: readonly PackageIssue[];

  constructor(issues: readonly PackageIssue[]) {
    super(
      issues.length > 0
        ? `walkthrough package: ${issues[0]?.code ?? ''} at ${issues[0]?.path ?? ''}`
        : 'walkthrough package refused',
    );
    this.name = 'TrainingPackageRefusal';
    this.issues = issues;
  }
}

/** Recoverable newer-client boundary; no codec or native validation ran. */
export class NewerTrainingPackage extends Error {
  constructor() {
    super('walkthrough: training package needs a newer DataTug');
    this.name = 'NewerTrainingPackage';
  }
}

const PACKAGE_ROOT_FIELDS = new Set([
  'schema',
  'id',
  'revision',
  'assets',
  'fictionalActors',
  'sources',
  'cases',
  'incidents',
  'checks',
  'queries',
  'challenges',
  'proposals',
  'presentationTargets',
]);

const TRAINING_ASSET_FIELDS = new Set([
  'id',
  'kind',
  'mediaType',
  'path',
  'sha256',
  'bytes',
]);

/** The exact owner codec/media-type registry; Kind decides text vs binary. */
export const PACKAGE_CODEC_MEDIA_TYPES: ReadonlyMap<string, string> = new Map([
  ['evidence-text', 'text/plain'],
  ['evidence-records', 'application/json'],
  ['evidence-log', 'application/x-ndjson'],
  ['query-metadata', 'application/json'],
  ['query-body-sql', 'application/sql'],
  ['check-definition', 'application/json'],
  ['challenge-manifest', 'application/json'],
  ['challenge-fixture', 'application/vnd.sqlite3'],
  ['watch-recommendation', 'application/json'],
]);

/** Kind → quota class. Binary membership never follows mediaType. */
export const PACKAGE_CODEC_KINDS: ReadonlyMap<string, 'text' | 'binary'> = new Map([
  ['evidence-text', 'text'],
  ['evidence-records', 'text'],
  ['evidence-log', 'text'],
  ['query-metadata', 'text'],
  ['query-body-sql', 'text'],
  ['check-definition', 'text'],
  ['challenge-manifest', 'text'],
  ['challenge-fixture', 'binary'],
  ['watch-recommendation', 'text'],
]);

export const EVIDENCE_KINDS: ReadonlySet<string> = new Set([
  'evidence-text',
  'evidence-records',
  'evidence-log',
]);

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const CANONICAL_INTEGER = /^(0|[1-9][0-9]*)$/u;
const CHALLENGE_ID = /^[a-z][a-z0-9-]{0,63}$/u;

/** Mutable parse state and the shared closed-JSON helpers for one admission. */
export class PackageChecker {
  readonly issues: PackageIssue[] = [];

  report(code: PackageIssueCode, path: string, message: string): void {
    this.issues.push({ code, path, message });
  }

  /** True when a child document's issue is appended with the asset prefix. */
  adopt(issue: WalkthroughIssue, base: string): void {
    this.issues.push({
      ...issue,
      path: suffixPointer(base, issue.path),
    });
  }

  requireObject(value: WalkthroughJson, path: string): boolean {
    if (value.kind === 'object') return true;
    this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
    return false;
  }

  rejectUnknown(
    object: WalkthroughJson,
    path: string,
    allowed: ReadonlySet<string>,
  ): void {
    if (object.kind !== 'object') return;
    for (const member of object.members) {
      if (!allowed.has(member.key)) {
        this.report(
          WalkthroughIssueCode.unknownField,
          jsonPointerChild(path, member.key),
          `unknown field "${member.key}"`,
        );
      }
    }
  }

  text(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): { readonly text: string; readonly ok: boolean } {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
        return { text: '', ok: false };
      }
      return { text: '', ok: true };
    }
    if (value.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a string',
      );
      return { text: '', ok: false };
    }
    return { text: value.value, ok: true };
  }

  textValue(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    return this.text(object, path, name, required).text;
  }

  textLimited(
    object: WalkthroughJson,
    path: string,
    name: string,
    maxChars: number,
    required: boolean,
  ): string {
    const read = this.text(object, path, name, required);
    if (!read.ok) return '';
    if (maxChars > 0 && runeCount(read.text) > maxChars) {
      this.report(
        WalkthroughIssueCode.tooLong,
        jsonPointerChild(path, name),
        `must be at most ${maxChars} characters`,
      );
    }
    return read.text;
  }

  checkId(value: string, path: string): string {
    if (!ID_PATTERN.test(value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        path,
        'must match ^[a-z0-9][a-z0-9-]{0,47}$',
      );
      return '';
    }
    return value;
  }

  requiredId(object: WalkthroughJson, path: string, name: string): string {
    const read = this.text(object, path, name, true);
    if (!read.ok) return '';
    return this.checkId(read.text, jsonPointerChild(path, name));
  }

  idValue(value: WalkthroughJson, path: string): string {
    if (value.kind !== 'string') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a string ID');
      return '';
    }
    return this.checkId(value.value, path);
  }

  arrayField(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    min: number,
    max: number,
  ): readonly WalkthroughJson[] {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return [];
    }
    if (value.kind !== 'array') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be an array',
      );
      return [];
    }
    if (value.items.length < min) {
      this.report(
        WalkthroughIssueCode.tooMany,
        jsonPointerChild(path, name),
        `must contain at least ${min} items`,
      );
    }
    if (max > 0 && value.items.length > max) {
      this.report(
        WalkthroughIssueCode.tooMany,
        jsonPointerChild(path, name),
        `must contain at most ${max} items`,
      );
    }
    return value.items;
  }

  /** Core `checker.idArray`: an array of walkthrough IDs. */
  idArray(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    min: number,
    max: number,
  ): string[] {
    return this.arrayField(object, path, name, required, min, max).map(
      (value, index) =>
        this.idValue(
          value,
          jsonPointerIndex(jsonPointerChild(path, name), index),
        ),
    );
  }

  /** Core `checker.optionalArray`. */
  optionalArray(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): readonly WalkthroughJson[] | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    if (value.kind !== 'array') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be an array',
      );
      return undefined;
    }
    return value.items;
  }

  assetPath(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const read = this.text(object, path, name, required);
    if (!read.ok) return '';
    if (!validAssetPath(read.text)) {
      this.report(
        WalkthroughIssueCode.invalidPath,
        jsonPointerChild(path, name),
        'must be a safe project-relative path without empty, . or .. segments, backslash, scheme, query or fragment',
      );
      return '';
    }
    return read.text;
  }

  lowerDigest(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const read = this.text(object, path, name, required);
    if (!read.ok) return '';
    if (!isLowerHex(read.text, 64)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be 64 lowercase hexadecimal characters',
      );
      return '';
    }
    return read.text;
  }

  positiveInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return '';
    }
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a number',
      );
      return '';
    }
    if (!CANONICAL_INTEGER.test(value.lexeme) || value.lexeme === '0') {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a positive canonical integer',
      );
      return '';
    }
    return value.lexeme;
  }

  optionalTextField(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    if (value.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a string',
      );
      return undefined;
    }
    return value.value;
  }

  optionalBoolField(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): boolean | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    if (value.kind !== 'boolean') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a boolean',
      );
      return undefined;
    }
    return value.value;
  }

  requiredBool(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): { readonly value: boolean; readonly ok: boolean } {
    const value = jsonMember(object, name);
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, name),
        'required field is missing',
      );
      return { value: false, ok: false };
    }
    if (value.kind !== 'boolean') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a boolean',
      );
      return { value: false, ok: false };
    }
    return { value: value.value, ok: true };
  }

  /** One canonical non-negative integer that must fit the native int64 field. */
  canonicalInt64Field(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): { readonly value: string; readonly ok: boolean } {
    const value = jsonMember(object, name);
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, name),
        'required field is missing',
      );
      return { value: '', ok: false };
    }
    if (value.kind !== 'number' || !CANONICAL_INTEGER.test(value.lexeme)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a canonical non-negative integer',
      );
      return { value: '', ok: false };
    }
    if (BigInt(value.lexeme) > 9223372036854775807n) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must fit a native 64-bit integer',
      );
      return { value: '', ok: false };
    }
    return { value: value.lexeme, ok: true };
  }

  boundedPositiveInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
    max: number,
  ): string {
    const value = this.positiveInteger(object, path, name, true);
    if (value === '') return '';
    const parsed = integerAsInt(value, max);
    if (!parsed.ok || parsed.value === 0) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        `must be between 1 and ${max}`,
      );
      return '';
    }
    return value;
  }

  nonNegativeInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): { readonly value: string; readonly ok: boolean } {
    const value = jsonMember(object, name);
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, name),
        'required field is missing',
      );
      return { value: '', ok: false };
    }
    if (value.kind !== 'number' || !CANONICAL_INTEGER.test(value.lexeme)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a canonical non-negative integer',
      );
      return { value: '', ok: false };
    }
    return { value: value.lexeme, ok: true };
  }
}

/** JSON Pointer helpers re-exported so codecs keep one spelling. */
export { jsonPointerChild, jsonPointerIndex };

/** Joins a child-document pointer to the package asset path. */
export function suffixPointer(base: string, suffix: string): string {
  return suffix === '' ? base : `${base}${suffix}`;
}

/** Parses a canonical non-negative lexeme no greater than `max`. */
export function integerAsInt(
  lexeme: string,
  max: number,
): { readonly value: number; readonly ok: boolean } {
  let value = 0;
  for (const char of lexeme) {
    if (char < '0' || char > '9') return { value: 0, ok: false };
    value = value * 10 + (char.charCodeAt(0) - 0x30);
    if (value > max) return { value: 0, ok: false };
  }
  return { value, ok: true };
}

/** Core `itoa` for a non-negative integer. */
export function itoa(value: number): string {
  return String(value);
}

export function isLowerHex(value: string, length: number): boolean {
  if (typeof value !== 'string' || value.length !== length) return false;
  return /^[0-9a-f]*$/u.test(value);
}

export function isHex(value: string, length: number): boolean {
  if (typeof value !== 'string' || value.length !== length) return false;
  return /^[0-9a-fA-F]*$/u.test(value);
}

function hasUrlScheme(path: string): boolean {
  const colon = path.indexOf(':');
  if (colon <= 0) return false;
  const first = path[0] ?? '';
  const letter =
    (first >= 'a' && first <= 'z') || (first >= 'A' && first <= 'Z');
  if (!letter) return false;
  for (let index = 1; index < colon; index += 1) {
    const char = path[index] ?? '';
    const allowed =
      (char >= 'a' && char <= 'z') ||
      (char >= 'A' && char <= 'Z') ||
      (char >= '0' && char <= '9') ||
      char === '+' ||
      char === '-' ||
      char === '.';
    if (!allowed) return false;
  }
  return true;
}

/** Core `validAssetPath`: safe project-relative path, no scheme or fragment. */
export function validAssetPath(path: string): boolean {
  if (path === '' || path.startsWith('/') || /[\\?#]/u.test(path) || hasUrlScheme(path)) {
    return false;
  }
  for (const char of path) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  for (const segment of path.split('/')) {
    if (
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      segment !== segment.trim()
    ) {
      return false;
    }
  }
  return true;
}

/** Core `positiveIntegerLexeme`. */
export function positiveIntegerLexeme(lexeme: string): boolean {
  return CANONICAL_INTEGER.test(lexeme) && lexeme !== '0';
}

/** Trusted external binding and receiving package reference. */
export function validateTrainingPackageBinding(
  input: WalkthroughTrainingPackageInput,
): readonly PackageIssue[] {
  const checker = new PackageChecker();
  const reference = input.reference;
  if (!ID_PATTERN.test(reference.id)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/reference/id',
      'package id must match ^[a-z0-9][a-z0-9-]{0,47}$',
    );
  }
  if (!positiveIntegerLexeme(reference.revision)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/reference/revision',
      'package revision must be a positive canonical integer',
    );
  }
  if (!validAssetPath(reference.path)) {
    checker.report(
      WalkthroughIssueCode.invalidPath,
      '/reference/path',
      'package path must be a safe project-relative path',
    );
  }
  if (!isLowerHex(reference.sha256, 64)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/reference/sha256',
      'package digest must be 64 lowercase hexadecimal characters',
    );
  }
  if (!positiveIntegerLexeme(reference.bytes)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/reference/bytes',
      'package byte length must be a positive canonical integer',
    );
  }
  const binding = input.binding;
  if (binding.project === undefined || binding.project.ownerOpaque === undefined) {
    checker.report(
      WalkthroughIssueCode.missingContext,
      '/binding/project',
      'the resolved declaring project identity is required',
    );
  }
  if (!contentPinValid(binding.contentPin)) {
    checker.report(
      WalkthroughIssueCode.pinMismatch,
      '/binding/contentPin',
      'the content pin must be one exact immutable pin',
    );
  }
  if (!isLowerHex(binding.declarationSha256, 64)) {
    checker.report(
      WalkthroughIssueCode.digestMismatch,
      '/binding/declarationSha256',
      'the declaration digest must be 64 lowercase hexadecimal characters',
    );
  }
  if (!isLowerHex(binding.narrativeSha256, 64)) {
    checker.report(
      WalkthroughIssueCode.digestMismatch,
      '/binding/narrativeSha256',
      'the narrative digest must be 64 lowercase hexadecimal characters',
    );
  }
  if (!isLowerHex(binding.packageSha256, 64)) {
    checker.report(
      WalkthroughIssueCode.digestMismatch,
      '/binding/packageSha256',
      'the package digest must be 64 lowercase hexadecimal characters',
    );
  } else if (binding.packageSha256 !== reference.sha256) {
    checker.report(
      WalkthroughIssueCode.mismatch,
      '/binding/packageSha256',
      'the bound package digest does not equal the declaring package reference',
    );
  }
  if (!ID_PATTERN.test(binding.scenarioId)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/binding/scenarioId',
      'the admitted scenario id must match ^[a-z0-9][a-z0-9-]{0,47}$',
    );
  }
  if (!positiveIntegerLexeme(binding.scenarioRevision)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      '/binding/scenarioRevision',
      'the admitted scenario revision must be a positive canonical integer',
    );
  }
  return checker.issues;
}

/** Core `ContentPin.Valid`: exactly one immutable variant, nothing else set. */
export function contentPinValid(pin: WalkthroughContentPin): boolean {
  if (pin.kind === 'git') {
    return isHex(pin.commit, 40);
  }
  if (pin.kind === 'digest') {
    return isLowerHex(pin.sha256, 64);
  }
  return false;
}

/** The mutable root record used while parsing; frozen into the snapshot later. */
export interface PackageRoot {
  schema: string;
  id: string;
  revision: string;
  assets: TrainingPackageAsset[];
  fictionalActors: TrainingFictionalActor[];
  sources: TrainingSourceBinding[];
  cases: TrainingCase[];
  incidents: TrainingIncident[];
  checks: TrainingCheckRecord[];
  queries: TrainingQueryRecord[];
  challenges: TrainingChallengeRecord[];
  proposals: TrainingProposal[];
  presentationTargets: TrainingPresentationTarget[];
}

/** Core `trainingPackageRoot`: the closed root plus every local record array. */
export function parsePackageRoot(
  checker: PackageChecker,
  root: WalkthroughJson,
  reference: WalkthroughPackageReference,
): PackageRoot {
  checker.rejectUnknown(root, '', PACKAGE_ROOT_FIELDS);
  const pkg: PackageRoot = {
    schema: PACKAGE_SCHEMA_V1,
    id: checker.requiredId(root, '', 'id'),
    revision: checker.positiveInteger(root, '', 'revision', true),
    assets: [],
    fictionalActors: [],
    sources: [],
    cases: [],
    incidents: [],
    checks: [],
    queries: [],
    challenges: [],
    proposals: [],
    presentationTargets: [],
  };
  if (pkg.id !== reference.id) {
    checker.report(
      WalkthroughIssueCode.mismatch,
      '/id',
      'package id must equal the declaring package reference id',
    );
  }
  if (pkg.revision !== reference.revision) {
    checker.report(
      WalkthroughIssueCode.mismatch,
      '/revision',
      'package revision must equal the declaring package reference revision',
    );
  }
  pkg.assets = parseAssets(
    checker,
    checker.arrayField(root, '', 'assets', true, 0, PACKAGE_LIMITS.maxAssets),
  );
  pkg.fictionalActors = parseActors(
    checker,
    checker.arrayField(root, '', 'fictionalActors', true, 0, 0),
  );
  pkg.sources = parseSources(
    checker,
    checker.arrayField(root, '', 'sources', true, 0, 0),
  );
  pkg.cases = parseCases(
    checker,
    checker.arrayField(root, '', 'cases', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.incidents = parseIncidents(
    checker,
    checker.arrayField(root, '', 'incidents', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.checks = parseChecks(
    checker,
    checker.arrayField(root, '', 'checks', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.queries = parseQueries(
    checker,
    checker.arrayField(root, '', 'queries', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.challenges = parseChallenges(
    checker,
    checker.arrayField(root, '', 'challenges', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.proposals = parseProposals(
    checker,
    checker.arrayField(root, '', 'proposals', true, 0, PACKAGE_LIMITS.maxRecords),
  );
  pkg.presentationTargets = parsePresentationTargets(
    checker,
    checker.arrayField(
      root,
      '',
      'presentationTargets',
      true,
      0,
      PACKAGE_LIMITS.maxPresentationTargets,
    ),
  );
  uniqueTrainingIds(checker, pkg.assets.map((asset) => asset.id), 'assets');
  uniqueTrainingIds(
    checker,
    pkg.fictionalActors.map((actor) => actor.id),
    'fictionalActors',
  );
  uniqueTrainingIds(checker, pkg.sources.map((source) => source.id), 'sources');
  uniqueTrainingIds(checker, pkg.cases.map((item) => item.id), 'cases');
  uniqueTrainingIds(checker, pkg.incidents.map((item) => item.id), 'incidents');
  uniqueTrainingIds(checker, pkg.checks.map((item) => item.id), 'checks');
  uniqueTrainingIds(checker, pkg.queries.map((item) => item.id), 'queries');
  uniqueTrainingIds(checker, pkg.challenges.map((item) => item.id), 'challenges');
  uniqueTrainingIds(checker, pkg.proposals.map((item) => item.id), 'proposals');
  uniqueTrainingIds(
    checker,
    pkg.presentationTargets.map((item) => item.id),
    'presentationTargets',
  );
  return pkg;
}

function uniqueTrainingIds(
  checker: PackageChecker,
  ids: readonly string[],
  array: string,
): void {
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (seen.has(id)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        jsonPointerIndex(`/${array}`, index),
        `id "${id}" is repeated`,
      );
      return;
    }
    seen.add(id);
  });
}

function parseAssets(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingPackageAsset[] {
  return values.map((value, index) =>
    parseAsset(checker, value, jsonPointerIndex('/assets', index)),
  );
}

function parseAsset(
  checker: PackageChecker,
  value: WalkthroughJson,
  path: string,
): TrainingPackageAsset {
  const empty: TrainingPackageAsset = {
    id: '',
    kind: '',
    mediaType: '',
    reference: { path: '', sha256: '', bytes: '' },
    text: '',
    binary: false,
  };
  if (!checker.requireObject(value, path)) return empty;
  checker.rejectUnknown(value, path, TRAINING_ASSET_FIELDS);
  const asset: TrainingPackageAsset = {
    id: checker.requiredId(value, path, 'id'),
    kind: checker.textValue(value, path, 'kind', true),
    mediaType: checker.textValue(value, path, 'mediaType', true),
    reference: {
      path: checker.assetPath(value, path, 'path', true),
      sha256: checker.lowerDigest(value, path, 'sha256', true),
      bytes: checker.positiveInteger(value, path, 'bytes', true),
    },
    text: '',
    binary: false,
  };
  const requiredMediaType = PACKAGE_CODEC_MEDIA_TYPES.get(asset.kind);
  if (requiredMediaType === undefined) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, 'kind'),
      'unknown or unreviewed codec kind',
    );
    return asset;
  }
  if (asset.mediaType !== requiredMediaType) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, 'mediaType'),
      `mediaType must equal the codec's required media type "${requiredMediaType}"`,
    );
  }
  return asset;
}

function parseActors(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingFictionalActor[] {
  const actors: TrainingFictionalActor[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/fictionalActors', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(value, path, new Set(['id', 'name']));
    actors.push({
      id: checker.requiredId(value, path, 'id'),
      name: checker.textLimited(
        value,
        path,
        'name',
        PACKAGE_LIMITS.maxTitleChars,
        true,
      ),
    });
  });
  return actors;
}

function parseSources(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingSourceBinding[] {
  const sources: TrainingSourceBinding[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/sources', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(value, path, new Set(['id', 'fixtureAssetId']));
    sources.push({
      id: checker.requiredId(value, path, 'id'),
      fixtureAssetId: checker.requiredId(value, path, 'fixtureAssetId'),
    });
  });
  return sources;
}

function parseCases(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingCase[] {
  const cases: TrainingCase[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/cases', index);
    if (!checker.requireObject(value, path)) return;
    const trainingCase: TrainingCase = {
      id: checker.requiredId(value, path, 'id'),
      title: checker.textLimited(
        value,
        path,
        'title',
        PACKAGE_LIMITS.maxTitleChars,
        true,
      ),
      status: checker.textValue(value, path, 'status', true),
      context: parseInputValues(checker, value, path, 'context'),
      incidentIds: checker.idArray(value, path, 'incidentIds', true, 0, 0),
      evidenceIds: checker.idArray(value, path, 'evidenceIds', true, 0, 0),
      findings: parseFindings(checker, value, path),
      timeline: parseTimeline(checker, value, path),
    };
    checker.rejectUnknown(
      value,
      path,
      new Set([
        'id',
        'title',
        'status',
        'context',
        'incidentIds',
        'evidenceIds',
        'findings',
        'timeline',
      ]),
    );
    if (!oneOfTraining(trainingCase.status, ['active', 'closed', 'archived'])) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'status'),
        'status must be active, closed or archived',
      );
    }
    uniqueCaseLocalIds(
      checker,
      trainingCase.findings.map((finding) => finding.id),
      path,
      'findings',
    );
    uniqueCaseLocalIds(
      checker,
      trainingCase.timeline.map((entry) => entry.id),
      path,
      'timeline',
    );
    uniqueReferenceIds(checker, trainingCase.incidentIds, path, 'incidentIds');
    uniqueReferenceIds(checker, trainingCase.evidenceIds, path, 'evidenceIds');
    cases.push(trainingCase);
  });
  return cases;
}

function uniqueCaseLocalIds(
  checker: PackageChecker,
  ids: readonly string[],
  path: string,
  name: string,
): void {
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (seen.has(id)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        jsonPointerIndex(jsonPointerChild(path, name), index),
        `id "${id}" is repeated in this Case`,
      );
    }
    seen.add(id);
  });
}

function uniqueReferenceIds(
  checker: PackageChecker,
  ids: readonly string[],
  path: string,
  name: string,
): void {
  const seen = new Set<string>();
  ids.forEach((id, index) => {
    if (seen.has(id)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        jsonPointerIndex(jsonPointerChild(path, name), index),
        `reference "${id}" is repeated`,
      );
    }
    seen.add(id);
  });
}

function parseFindings(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): TrainingFinding[] {
  const values = checker.arrayField(
    object,
    path,
    'findings',
    true,
    0,
    PACKAGE_LIMITS.maxCaseFindings,
  );
  const findings: TrainingFinding[] = [];
  values.forEach((value, index) => {
    const findingPath = jsonPointerIndex(
      jsonPointerChild(path, 'findings'),
      index,
    );
    if (!checker.requireObject(value, findingPath)) return;
    checker.rejectUnknown(
      value,
      findingPath,
      new Set(['id', 'text', 'status', 'evidenceRefs']),
    );
    const finding = {
      id: checker.requiredId(value, findingPath, 'id'),
      text: checker.textValue(value, findingPath, 'text', true),
      status: checker.textValue(value, findingPath, 'status', true),
      evidenceRefs: [] as string[],
      hasEvidenceRefs: false,
    };
    const refs = checker.optionalArray(value, findingPath, 'evidenceRefs');
    if (refs !== undefined) {
      finding.hasEvidenceRefs = true;
      refs.forEach((ref, refIndex) => {
        finding.evidenceRefs.push(
          checker.idValue(
            ref,
            jsonPointerIndex(
              jsonPointerChild(findingPath, 'evidenceRefs'),
              refIndex,
            ),
          ),
        );
      });
    }
    findings.push(finding);
  });
  return findings;
}

function parseTimeline(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): TrainingTimelineEntry[] {
  const values = checker.arrayField(
    object,
    path,
    'timeline',
    true,
    0,
    PACKAGE_LIMITS.maxCaseTimeline,
  );
  const entries: TrainingTimelineEntry[] = [];
  values.forEach((value, index) => {
    const entryPath = jsonPointerIndex(jsonPointerChild(path, 'timeline'), index);
    if (!checker.requireObject(value, entryPath)) return;
    checker.rejectUnknown(
      value,
      entryPath,
      new Set(['id', 'at', 'actorId', 'type', 'ref']),
    );
    const entry: TrainingTimelineEntry = {
      id: checker.requiredId(value, entryPath, 'id'),
      at: checker.textValue(value, entryPath, 'at', true),
      actorId: checker.requiredId(value, entryPath, 'actorId'),
      type: checker.textValue(value, entryPath, 'type', true),
      ref: parseTimelineRef(checker, value, entryPath),
    };
    if (
      !oneOfTraining(entry.type, [
        'evidence-revealed',
        'finding-recorded',
        'check-observed',
      ])
    ) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(entryPath, 'type'),
        'type must be evidence-revealed, finding-recorded or check-observed',
      );
    }
    if (!validFictionalTimestamp(entry.at)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(entryPath, 'at'),
        'at must be a fictional RFC3339 UTC timestamp',
      );
    }
    entries.push(entry);
  });
  return entries;
}

function parseTimelineRef(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): TrainingTimelineRef {
  const refPath = jsonPointerChild(path, 'ref');
  const value = jsonMember(object, 'ref');
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      refPath,
      'required field is missing',
    );
    return { kind: '', id: '' };
  }
  if (!checker.requireObject(value, refPath)) return { kind: '', id: '' };
  checker.rejectUnknown(value, refPath, new Set(['kind', 'id']));
  const ref = {
    kind: checker.textValue(value, refPath, 'kind', true),
    id: checker.requiredId(value, refPath, 'id'),
  };
  if (!oneOfTraining(ref.kind, ['evidence', 'finding', 'check'])) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(refPath, 'kind'),
      'kind must be evidence, finding or check',
    );
  }
  return ref;
}

function parseIncidents(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingIncident[] {
  const incidents: TrainingIncident[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/incidents', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(
      value,
      path,
      new Set(['id', 'title', 'description', 'status', 'evidenceIds']),
    );
    const incident: TrainingIncident = {
      id: checker.requiredId(value, path, 'id'),
      title: checker.textLimited(
        value,
        path,
        'title',
        PACKAGE_LIMITS.maxTitleChars,
        true,
      ),
      description: checker.textLimited(
        value,
        path,
        'description',
        PACKAGE_LIMITS.maxTextChars,
        true,
      ),
      status: checker.textValue(value, path, 'status', true),
      evidenceIds: checker.idArray(value, path, 'evidenceIds', true, 0, 0),
    };
    if (
      !oneOfTraining(incident.status, [
        'open',
        'investigating',
        'mitigating',
        'recovering',
        'resolved',
        'watching',
        'closed',
      ])
    ) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'status'),
        'status must be one of the native incident statuses',
      );
    }
    uniqueReferenceIds(checker, incident.evidenceIds, path, 'evidenceIds');
    incidents.push(incident);
  });
  return incidents;
}

function parseChecks(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingCheckRecord[] {
  const checks: TrainingCheckRecord[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/checks', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(value, path, new Set(['id', 'definitionAssetId']));
    checks.push({
      id: checker.textValue(value, path, 'id', true),
      definitionAssetId: checker.requiredId(value, path, 'definitionAssetId'),
    });
  });
  return checks;
}

function parseQueries(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingQueryRecord[] {
  const queries: TrainingQueryRecord[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/queries', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(
      value,
      path,
      new Set(['id', 'metadataAssetId', 'bodyAssetId', 'sourceId']),
    );
    const query: TrainingQueryRecord = {
      id: checker.textValue(value, path, 'id', true),
      metadataAssetId: checker.requiredId(value, path, 'metadataAssetId'),
      bodyAssetId: checker.requiredId(value, path, 'bodyAssetId'),
      sourceId: checker.requiredId(value, path, 'sourceId'),
    };
    if (!validQueryRef(query.id)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'id'),
        'id must be an owner-valid query identifier, including folder qualification',
      );
    }
    queries.push(query);
  });
  return queries;
}

function parseChallenges(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingChallengeRecord[] {
  const challenges: TrainingChallengeRecord[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/challenges', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(
      value,
      path,
      new Set(['id', 'revision', 'manifestAssetId', 'fixtures']),
    );
    const fixtures = parseChallengeFixtures(checker, value, path);
    const record: TrainingChallengeRecord = {
      id: checker.textValue(value, path, 'id', true),
      revision: checker.boundedPositiveInteger(value, path, 'revision', 1000000),
      manifestAssetId: checker.requiredId(value, path, 'manifestAssetId'),
      fixtures,
    };
    if (!CHALLENGE_ID.test(record.id)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'id'),
        'id must be a challenge-execution lowercase slug',
      );
    }
    uniqueFixtureIds(checker, record.fixtures, path);
    challenges.push(record);
  });
  return challenges;
}

function uniqueFixtureIds(
  checker: PackageChecker,
  fixtures: readonly TrainingChallengeFixture[],
  path: string,
): void {
  const seen = new Set<string>();
  fixtures.forEach((fixture, index) => {
    if (seen.has(fixture.fixtureId)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        jsonPointerIndex(jsonPointerChild(path, 'fixtures'), index),
        `fixture id "${fixture.fixtureId}" is repeated`,
      );
    }
    seen.add(fixture.fixtureId);
  });
}

function parseChallengeFixtures(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): TrainingChallengeFixture[] {
  const values = checker.arrayField(object, path, 'fixtures', true, 0, 0);
  const fixtures: TrainingChallengeFixture[] = [];
  values.forEach((value, index) => {
    const fixturePath = jsonPointerIndex(
      jsonPointerChild(path, 'fixtures'),
      index,
    );
    if (!checker.requireObject(value, fixturePath)) return;
    checker.rejectUnknown(value, fixturePath, new Set(['fixtureId', 'assetId']));
    fixtures.push({
      fixtureId: checker.textValue(value, fixturePath, 'fixtureId', true),
      assetId: checker.requiredId(value, fixturePath, 'assetId'),
    });
  });
  return fixtures;
}

function parseProposals(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingProposal[] {
  const proposals: TrainingProposal[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/proposals', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(
      value,
      path,
      new Set(['id', 'kind', 'definitionId', 'evidenceIds', 'rationale']),
    );
    const proposal: TrainingProposal = {
      id: checker.requiredId(value, path, 'id'),
      kind: checker.textValue(value, path, 'kind', true),
      definitionId: checker.textValue(value, path, 'definitionId', true),
      evidenceIds: checker.idArray(value, path, 'evidenceIds', true, 0, 0),
      rationale: checker.textLimited(
        value,
        path,
        'rationale',
        PACKAGE_LIMITS.maxTextChars,
        true,
      ),
    };
    if (!oneOfTraining(proposal.kind, ['query', 'check', 'watch'])) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'kind'),
        'kind must be query, check or watch',
      );
    }
    uniqueReferenceIds(checker, proposal.evidenceIds, path, 'evidenceIds');
    proposals.push(proposal);
  });
  return proposals;
}

function parsePresentationTargets(
  checker: PackageChecker,
  values: readonly WalkthroughJson[],
): TrainingPresentationTarget[] {
  const targets: TrainingPresentationTarget[] = [];
  values.forEach((value, index) => {
    const path = jsonPointerIndex('/presentationTargets', index);
    if (!checker.requireObject(value, path)) return;
    checker.rejectUnknown(value, path, new Set(['id', 'kind', 'refId']));
    const target: TrainingPresentationTarget = {
      id: checker.requiredId(value, path, 'id'),
      kind: checker.textValue(value, path, 'kind', true),
      refId: checker.textValue(value, path, 'refId', true),
    };
    if (
      !oneOfTraining(target.kind, [
        'case',
        'incident',
        'evidence',
        'check',
        'proposal',
      ])
    ) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'kind'),
        'kind must be case, incident, evidence, check or proposal',
      );
    }
    targets.push(target);
  });
  return targets;
}

/** Core `trainingInputValues`: the closed native InputValue map of a Case. */
export function parseInputValues(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): ReadonlyMap<string, NativeInputValue> {
  const mapPath = jsonPointerChild(path, name);
  const value = jsonMember(object, name);
  const values = new Map<string, NativeInputValue>();
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      mapPath,
      'required field is missing',
    );
    return values;
  }
  if (!checker.requireObject(value, mapPath)) return values;
  if (value.kind !== 'object') return values;
  for (const member of value.members) {
    if (!validParameterName(member.key)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(mapPath, member.key),
        'context name must be a valid native parameter name',
      );
      continue;
    }
    values.set(
      member.key,
      parseInputValue(checker, member.value, jsonPointerChild(mapPath, member.key)),
    );
  }
  return values;
}

/** Core `trainingInputValue`: one closed native InputValue wire value. */
export function parseInputValue(
  checker: PackageChecker,
  value: WalkthroughJson,
  path: string,
): NativeInputValue {
  if (!checker.requireObject(value, path)) return {};
  const before = checker.issues.length;
  const typeValue = jsonMember(value, 'type');
  if (typeValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, 'type'),
      'required field is missing',
    );
    return {};
  }
  if (typeValue.kind !== 'string') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      jsonPointerChild(path, 'type'),
      'must be a string',
    );
    return {};
  }
  let input: NativeInputValue;
  switch (typeValue.value) {
    case 'set': {
      checker.rejectUnknown(value, path, new Set(['type', 'values']));
      const set: NativeTypedValue[] = [];
      checker
        .arrayField(value, path, 'values', true, 0, 0)
        .forEach((item, index) => {
          set.push(
            parseTypedValue(
              checker,
              item,
              jsonPointerIndex(jsonPointerChild(path, 'values'), index),
            ),
          );
        });
      input = { set };
      break;
    }
    case 'range': {
      checker.rejectUnknown(value, path, new Set(['type', 'start', 'end']));
      input = {
        range: {
          type: 'range',
          start: requiredTypedValue(checker, value, path, 'start'),
          end: requiredTypedValue(checker, value, path, 'end'),
        },
      };
      break;
    }
    default: {
      checker.rejectUnknown(value, path, new Set(['type', 'value']));
      input = { scalar: parseTypedValue(checker, value, path) };
      break;
    }
  }
  if (!validInputValue(input) && checker.issues.length === before) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      path,
      'native InputValue validation refused the value',
    );
  }
  return input;
}

function requiredTypedValue(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): NativeTypedValue {
  const value = jsonMember(object, name);
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, name),
      'required field is missing',
    );
    return emptyNativeTypedValue();
  }
  return parseTypedValue(checker, value, jsonPointerChild(path, name));
}

/** Core `typedValue`: one closed native TypedValue plus its own Validate. */
export function parseTypedValue(
  checker: PackageChecker,
  value: WalkthroughJson,
  path: string,
): NativeTypedValue {
  if (!checker.requireObject(value, path)) return emptyNativeTypedValue();
  checker.rejectUnknown(value, path, new Set(['type', 'value']));
  const typeValue = jsonMember(value, 'type');
  if (typeValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, 'type'),
      'required field is missing',
    );
    return emptyNativeTypedValue();
  }
  if (typeValue.kind !== 'string') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      jsonPointerChild(path, 'type'),
      'must be a string',
    );
    return emptyNativeTypedValue();
  }
  const valueMember = jsonMember(value, 'value');
  if (valueMember === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, 'value'),
      'required field is missing',
    );
    return emptyNativeTypedValue();
  }
  let typed: NativeTypedValue;
  switch (typeValue.value) {
    case 'string':
    case 'integer':
    case 'decimal':
    case 'date':
    case 'datetime':
      if (valueMember.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'value'),
          'must be a JSON string',
        );
        return emptyNativeTypedValue();
      }
      typed = {
        type: typeValue.value,
        str: valueMember.value,
        num: 0,
        bool: false,
      };
      break;
    case 'number': {
      if (valueMember.kind !== 'number') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'value'),
          'must be a JSON number',
        );
        return emptyNativeTypedValue();
      }
      const parsed = Number(valueMember.lexeme);
      if (!Number.isFinite(parsed)) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'value'),
          'must be a finite number',
        );
        return emptyNativeTypedValue();
      }
      typed = { type: 'number', str: '', num: parsed, bool: false };
      break;
    }
    case 'boolean':
      if (valueMember.kind !== 'boolean') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'value'),
          'must be a JSON boolean',
        );
        return emptyNativeTypedValue();
      }
      typed = { type: 'boolean', str: '', num: 0, bool: valueMember.value };
      break;
    case 'null':
      if (valueMember.kind !== 'null') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'value'),
          'must be JSON null',
        );
        return emptyNativeTypedValue();
      }
      typed = { type: 'null', str: '', num: 0, bool: false };
      break;
    default:
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'type'),
        'unknown TypedValue type',
      );
      return emptyNativeTypedValue();
  }
  if (!validTypedValue(typed)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, 'value'),
      'native TypedValue validation refused the value',
    );
    return emptyNativeTypedValue();
  }
  return typed;
}

/** Core `oneOfTraining`. */
export function oneOfTraining(value: string, options: readonly string[]): boolean {
  return options.includes(value);
}

/** Core `validFictionalTimestamp`: one RFC3339 *UTC* instant. */
export function validFictionalTimestamp(text: string): boolean {
  return text.endsWith('Z') && parseRfc3339(text) !== undefined;
}

/** Adds an `idArray` helper to the shared checker, mirroring Core. */

/** Re-exported for the codec module without a second native definition. */
export type {
  HydratedQueryParameter,
  NativeBinding,
  NativeCheck,
  NativeInput,
  NativeInputValue,
  NativeStep,
  NativeTypedValue,
  NativeValidator,
};

/** True when a parsed check would pass `detective.ValidateCheck`. */
export { validNativeCheck };
