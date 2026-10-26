/**
 * Public story registry entries and the external checkpoint envelope.
 *
 * Strict shape parsing is deliberately separate from owner admission: a URL
 * spelling never proves public readability, and an envelope's opaque project
 * value is admitted only by its owning adapter. A digest content pin must equal
 * the declaration digest wherever it binds. Admitted descriptors and envelopes
 * are independent snapshots, never aliases of caller structures. Matching is
 * pure and returns a decision only; consuming once, pause/scheduling, retained-
 * completion storage and authority lifecycle remain runtime owner work.
 */
import {
  WALKTHROUGH_CHALLENGE_ID_PATTERN,
  WALKTHROUGH_ID_PATTERN,
  Checker,
  decodeWalkthroughJsonObject,
  isValidWalkthroughAttemptId,
  walkthroughIntegerAtMost,
} from './walkthrough-declaration';
import {
  WalkthroughIssueCode,
  type WalkthroughIssue,
} from './walkthrough-error';
import { jsonMember } from './walkthrough-json';
import {
  type WalkthroughContentPin,
} from './walkthrough-contract';
import {
  equalContentPin,
  validContentPin,
  type WalkthroughDeclaredWalkthrough,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectIdentity,
} from './walkthrough-source';
import {
  snapshotContentPin,
  snapshotProjectIdentity,
} from './walkthrough-snapshot';

// ---------------------------------------------------------------------------
// Public story registry entry
// ---------------------------------------------------------------------------

export interface WalkthroughStoryRegistryEntry {
  readonly storyId: string;
  readonly revision: string;
  readonly projectUrl: string;
  readonly walkthroughId: string;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
}

export type WalkthroughStoryRegistryResult =
  | {
      readonly entry: WalkthroughStoryRegistryEntry;
      readonly issues: readonly [];
    }
  | {
      readonly entry: undefined;
      readonly issues: readonly WalkthroughIssue[];
    };

export interface WalkthroughRouteDescriptor {
  readonly storyId: string;
  readonly revision: string;
  readonly projectUrl: string;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
}

export type WalkthroughRegistryAdmission =
  | { readonly route: WalkthroughRouteDescriptor; readonly issues: readonly [] }
  | { readonly route: undefined; readonly issues: readonly WalkthroughIssue[] };

const STORY_REGISTRY_FIELDS = new Set([
  'storyId',
  'revision',
  'projectUrl',
  'walkthroughId',
  'contentPin',
  'declarationSha256',
]);

export function parseWalkthroughStoryRegistryEntry(
  bytes: Uint8Array,
): WalkthroughStoryRegistryResult {
  const decoded = decodeWalkthroughJsonObject(bytes);
  if (decoded.issue !== undefined)
    return { entry: undefined, issues: [decoded.issue] };
  const root = decoded.root;
  if (root === undefined) {
    return {
      entry: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.invalidJson,
          path: '',
          message: 'invalid JSON',
        },
      ],
    };
  }
  const checker = new Checker('training');
  checker.rejectUnknown(root, '', STORY_REGISTRY_FIELDS);
  const storyId = checker.requiredId(root, '', 'storyId');
  const revision = checker.positiveInteger(root, '', 'revision', true);
  const walkthroughId = checker.requiredId(root, '', 'walkthroughId');
  const url = checker.text(root, '', 'projectUrl', true);
  let projectUrl = '';
  if (url.ok) {
    if (url.value === '') {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        '/projectUrl',
        'must not be empty',
      );
    } else {
      projectUrl = url.value;
    }
  }
  const contentPinValue = jsonMember(root, 'contentPin');
  let contentPin: WalkthroughContentPin = { kind: 'digest', sha256: '' };
  if (contentPinValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      '/contentPin',
      'required field is missing',
    );
  } else {
    contentPin = checker.contentPin(contentPinValue, '/contentPin');
  }
  const declarationSha256 = checker.hexDigest(
    root,
    '',
    'declarationSha256',
    true,
  );
  if (checker.issues.length > 0)
    return { entry: undefined, issues: checker.issues };
  return {
    entry: {
      storyId,
      revision,
      projectUrl,
      walkthroughId,
      contentPin,
      declarationSha256,
    },
    issues: [],
  };
}

export function projectWalkthroughStoryRegistryEntry(
  entry: WalkthroughStoryRegistryEntry,
): Record<string, unknown> {
  return {
    storyId: entry.storyId,
    revision: entry.revision,
    projectUrl: entry.projectUrl,
    walkthroughId: entry.walkthroughId,
    contentPin: projectContentPin(entry.contentPin),
    declarationSha256: entry.declarationSha256,
  };
}

function registryRefusal(
  code: WalkthroughIssueCode,
  message: string,
): WalkthroughRegistryAdmission {
  return { route: undefined, issues: [{ code, path: '', message }] };
}

/**
 * Admits one public alias for one declared chapter. Requires an
 * owner-established canonical immutable project address, an
 * owner-established public scope, exact pin agreement and a declared chapter.
 */
export function admitWalkthroughStoryChapter(
  entry: WalkthroughStoryRegistryEntry,
  chapterId: string,
  declared: WalkthroughDeclaredWalkthrough,
  authority: WalkthroughProjectAuthority | undefined,
): WalkthroughRegistryAdmission {
  if (authority === undefined) {
    return registryRefusal(
      WalkthroughIssueCode.missingContext,
      'a trusted project authority is required',
    );
  }
  if (!declared.chapters.includes(chapterId)) {
    return registryRefusal(
      WalkthroughIssueCode.invalidReference,
      'the chapter is not declared by the walkthrough',
    );
  }
  if (declared.id !== entry.walkthroughId) {
    return registryRefusal(
      WalkthroughIssueCode.mismatch,
      'the registry walkthrough id does not equal the admitted walkthrough id',
    );
  }
  if (declared.revision.toLowerCase() !== entry.declarationSha256) {
    return registryRefusal(
      WalkthroughIssueCode.digestMismatch,
      'the admitted declaration digest does not equal the registry declarationSha256',
    );
  }
  if (!validContentPin(entry.contentPin)) {
    return registryRefusal(
      WalkthroughIssueCode.pinMismatch,
      'the registry content pin is not one exact immutable pin',
    );
  }
  // A digest source pins the exact declaration bytes: a shape-valid entry whose
  // digest pin and declaration digest disagree is not an admitted alias.
  if (
    entry.contentPin.kind === 'digest' &&
    entry.contentPin.sha256 !== entry.declarationSha256
  ) {
    return registryRefusal(
      WalkthroughIssueCode.pinMismatch,
      'a digest content pin must equal the declaration digest',
    );
  }
  let binding;
  try {
    binding = authority.bindProject(entry.projectUrl);
  } catch (error) {
    return registryRefusal(
      WalkthroughIssueCode.notAdmitted,
      error instanceof Error ? error.message : 'project not admitted',
    );
  }
  if (!binding.public) {
    return registryRefusal(
      WalkthroughIssueCode.ineligible,
      'the project scope is not established as publicly readable',
    );
  }
  if (binding.canonicalUrl !== entry.projectUrl) {
    return registryRefusal(
      WalkthroughIssueCode.mismatch,
      "the registry projectUrl is not the owner's canonical address",
    );
  }
  if (entry.contentPin.kind === 'git') {
    if (binding.commit === '') {
      return registryRefusal(
        WalkthroughIssueCode.pinMismatch,
        'the project reference is not pinned to one immutable commit',
      );
    }
    if (binding.commit !== entry.contentPin.commit) {
      return registryRefusal(
        WalkthroughIssueCode.pinMismatch,
        'the project commit does not agree with the registry content pin',
      );
    }
  } else if (binding.commit !== '' || !binding.digestAddressed) {
    return registryRefusal(
      WalkthroughIssueCode.pinMismatch,
      'the project source is not the digest-addressed source of the content pin',
    );
  }
  return {
    route: {
      storyId: entry.storyId,
      revision: entry.revision,
      projectUrl: binding.canonicalUrl,
      walkthroughId: entry.walkthroughId,
      chapterId,
      contentPin: snapshotContentPin(entry.contentPin),
      declarationSha256: entry.declarationSha256,
    },
    issues: [],
  };
}

// ---------------------------------------------------------------------------
// External checkpoint envelope
// ---------------------------------------------------------------------------

export interface WalkthroughEnvelopeDraft {
  /** Exact input text of the opaque project reference. */
  readonly projectRaw: string;
  readonly authorityGeneration: string;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly trainingPackageSha256: string;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly stepId: string;
  readonly challengeId: string;
  readonly challengeRevision: string;
  readonly checkpointId: string;
  readonly attemptId: string;
  readonly submissionGeneration: string;
  readonly outcome: string;
  readonly complete: boolean;
  readonly assisted: boolean;
}

export interface WalkthroughCheckpointEnvelope extends WalkthroughEnvelopeDraft {
  readonly project: WalkthroughProjectIdentity;
}

export type WalkthroughEnvelopeResult =
  | { readonly draft: WalkthroughEnvelopeDraft; readonly issues: readonly [] }
  | { readonly draft: undefined; readonly issues: readonly WalkthroughIssue[] };

export type WalkthroughEnvelopeAdmission =
  | {
      readonly envelope: WalkthroughCheckpointEnvelope;
      readonly issues: readonly [];
    }
  | {
      readonly envelope: undefined;
      readonly issues: readonly WalkthroughIssue[];
    };

export const WALKTHROUGH_ENVELOPE_OUTCOMES = Object.freeze([
  'passed',
  'failed',
  'cancelled',
  'timed-out',
  'error',
]);

const ENVELOPE_FIELDS = new Set([
  'project',
  'authorityGeneration',
  'contentPin',
  'declarationSha256',
  'narrativeSha256',
  'trainingPackageSha256',
  'walkthroughId',
  'chapterId',
  'stepId',
  'challengeId',
  'challengeRevision',
  'checkpointId',
  'attemptId',
  'submissionGeneration',
  'outcome',
  'complete',
  'assisted',
]);

/**
 * Parses exactly one closed envelope shape. An inconsistent outcome/complete
 * summary refuses here; the adapter must never hand one to matching.
 */
export function parseWalkthroughCheckpointEnvelope(
  bytes: Uint8Array,
): WalkthroughEnvelopeResult {
  const decoded = decodeWalkthroughJsonObject(bytes);
  if (decoded.issue !== undefined)
    return { draft: undefined, issues: [decoded.issue] };
  const root = decoded.root;
  if (root === undefined) {
    return {
      draft: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.invalidJson,
          path: '',
          message: 'invalid JSON',
        },
      ],
    };
  }
  const checker = new Checker('training');
  checker.rejectUnknown(root, '', ENVELOPE_FIELDS);

  let projectRaw = '';
  const project = jsonMember(root, 'project');
  if (project === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      '/project',
      'required field is missing',
    );
  } else if (project.kind === 'null') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      '/project',
      'must not be null',
    );
  } else {
    projectRaw = project.raw ?? '';
  }
  const authorityGeneration = checker.positiveInteger(
    root,
    '',
    'authorityGeneration',
    true,
  );
  const contentPinValue = jsonMember(root, 'contentPin');
  let contentPin: WalkthroughContentPin = { kind: 'digest', sha256: '' };
  if (contentPinValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      '/contentPin',
      'required field is missing',
    );
  } else {
    contentPin = checker.contentPin(contentPinValue, '/contentPin');
  }
  const declarationSha256 = checker.hexDigest(
    root,
    '',
    'declarationSha256',
    true,
  );
  const narrativeSha256 = checker.hexDigest(root, '', 'narrativeSha256', true);
  const trainingPackageSha256 = checker.hexDigest(
    root,
    '',
    'trainingPackageSha256',
    true,
  );
  const walkthroughId = checker.requiredId(root, '', 'walkthroughId');
  const chapterId = checker.requiredId(root, '', 'chapterId');
  const stepId = checker.requiredId(root, '', 'stepId');
  const challengeId = checker.challengeId(root, '');
  const challengeRevision = checker.challengeRevisionNamed(
    root,
    '',
    'challengeRevision',
  );
  const checkpointId = checker.requiredId(root, '', 'checkpointId');
  const attemptId = checker.attemptID(root, '');
  const submissionGeneration = checker.positiveInteger(
    root,
    '',
    'submissionGeneration',
    true,
  );
  const outcome = checker.enumField(root, '', 'outcome', true, [
    ...WALKTHROUGH_ENVELOPE_OUTCOMES,
  ]);
  const complete = checker.requiredBool(root, '', 'complete');
  const assisted = checker.requiredBool(root, '', 'assisted');
  if (
    complete !== undefined &&
    outcome !== '' &&
    (outcome === 'passed') !== complete
  ) {
    checker.report(
      WalkthroughIssueCode.inconsistentSummary,
      '/complete',
      'outcome passed requires complete true and every other outcome requires complete false',
    );
  }
  if (
    checker.issues.length > 0 ||
    complete === undefined ||
    assisted === undefined
  ) {
    return { draft: undefined, issues: checker.issues };
  }
  return {
    draft: {
      projectRaw,
      authorityGeneration,
      contentPin,
      declarationSha256,
      narrativeSha256,
      trainingPackageSha256,
      walkthroughId,
      chapterId,
      stepId,
      challengeId,
      challengeRevision,
      checkpointId,
      attemptId,
      submissionGeneration,
      outcome,
      complete,
      assisted,
    },
    issues: [],
  };
}

export function projectWalkthroughEnvelopeDraft(
  draft: WalkthroughEnvelopeDraft,
): Record<string, unknown> {
  return {
    projectPresent: draft.projectRaw !== '',
    authorityGeneration: draft.authorityGeneration,
    contentPin: projectContentPin(draft.contentPin),
    declarationSha256: draft.declarationSha256,
    narrativeSha256: draft.narrativeSha256,
    trainingPackageSha256: draft.trainingPackageSha256,
    walkthroughId: draft.walkthroughId,
    chapterId: draft.chapterId,
    stepId: draft.stepId,
    challengeId: draft.challengeId,
    challengeRevision: draft.challengeRevision,
    checkpointId: draft.checkpointId,
    attemptId: draft.attemptId,
    submissionGeneration: draft.submissionGeneration,
    outcome: draft.outcome,
    complete: draft.complete,
    assisted: draft.assisted,
  };
}

/**
 * Resolves the envelope's opaque project reference through the trusted owner
 * authority. A missing or refusing adapter admits nothing.
 */
export function admitWalkthroughCheckpointEnvelope(
  draft: WalkthroughEnvelopeDraft,
  authority: WalkthroughProjectAuthority | undefined,
): WalkthroughEnvelopeAdmission {
  if (authority === undefined) {
    return {
      envelope: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.missingContext,
          path: '',
          message: 'a trusted project authority is required',
        },
      ],
    };
  }
  // A digest source's content pin is the exact declaration digest, so the two
  // fields must agree before this shape can become an admitted envelope.
  if (
    draft.contentPin.kind === 'digest' &&
    draft.contentPin.sha256 !== draft.declarationSha256
  ) {
    return {
      envelope: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.pinMismatch,
          path: '/contentPin',
          message: 'a digest content pin must equal the declaration digest',
        },
      ],
    };
  }
  let project: WalkthroughProjectIdentity;
  try {
    project = authority.admitProject(draft.projectRaw);
  } catch (error) {
    return {
      envelope: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.notAdmitted,
          path: '/project',
          message: error instanceof Error ? error.message : 'project not admitted',
        },
      ],
    };
  }
  if (project.ownerOpaque === undefined) {
    return {
      envelope: undefined,
      issues: [
        {
          code: WalkthroughIssueCode.notAdmitted,
          path: '/project',
          message: 'the project authority did not return an identity',
        },
      ],
    };
  }
  // Every contract-owned field is snapshotted; the opaque owner identity value
  // stays the adapter's snapshot responsibility.
  return {
    envelope: {
      ...snapshotEnvelopeDraft(draft),
      project: snapshotProjectIdentity(project),
    },
    issues: [],
  };
}

/** Snapshots only the caller-owned structures of a shape-valid draft. */
function snapshotEnvelopeDraft(
  source: WalkthroughEnvelopeDraft,
): WalkthroughEnvelopeDraft {
  return { ...source, contentPin: snapshotContentPin(source.contentPin) };
}

// ---------------------------------------------------------------------------
// Pure matching decisions
// ---------------------------------------------------------------------------

export type WalkthroughMatchVerdict = 'consume' | 'revisit' | 'no-match';

export const WALKTHROUGH_MATCH_REASONS = Object.freeze({
  matched: 'matched',
  missingContext: 'missing_context',
  waitInvalid: 'wait_invalid',
  projectMismatch: 'project_mismatch',
  authorityStale: 'authority_stale',
  pinMismatch: 'pin_mismatch',
  declarationMismatch: 'declaration_mismatch',
  narrativeMismatch: 'narrative_mismatch',
  packageMismatch: 'package_mismatch',
  walkthroughMismatch: 'walkthrough_mismatch',
  chapterMismatch: 'chapter_mismatch',
  stepMismatch: 'step_mismatch',
  challengeMismatch: 'challenge_mismatch',
  revisionMismatch: 'revision_mismatch',
  checkpointMismatch: 'checkpoint_mismatch',
  attemptMismatch: 'attempt_mismatch',
  submissionStale: 'submission_stale',
  outcomeNotPassed: 'outcome_not_passed',
  attemptIncomplete: 'attempt_incomplete',
} as const);

export interface WalkthroughMatchDecision {
  readonly verdict: WalkthroughMatchVerdict;
  readonly reason: string;
}

/** The a3 narrative validator's verdict binding a dialogue segment to a challenge step. */
export interface WalkthroughDialogueChallengeBinding {
  readonly validated: boolean;
  readonly segmentId: string;
  readonly chapterId: string;
  readonly dialogueStepId: string;
  readonly challengeStepId: string;
}

export interface WalkthroughActiveWait {
  readonly project: WalkthroughProjectIdentity;
  readonly authorityGeneration: string;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly trainingPackageSha256: string;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly challengeStepId: string;
  readonly challengeId: string;
  readonly challengeRevision: string;
  readonly checkpointId: string;
  readonly attemptId: string;
  readonly submissionGeneration: string;
  readonly dialogue: WalkthroughDialogueChallengeBinding;
}

export interface WalkthroughCompletionRecord {
  readonly project: WalkthroughProjectIdentity;
  readonly authorityGeneration: string;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly trainingPackageSha256: string;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly challengeStepId: string;
  readonly challengeId: string;
  readonly challengeRevision: string;
  readonly checkpointId: string;
  readonly outcome: string;
  readonly complete: boolean;
}

function noMatch(reason: string): WalkthroughMatchDecision {
  return { verdict: 'no-match', reason };
}

function isPositiveIntegerLexeme(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/u.test(value) && value !== '0';
}

function isLowerHex64(value: string): boolean {
  return /^[0-9a-f]{64}$/u.test(value);
}

/** Reports every structural problem that would make a wait unable to match. */
export function validateWalkthroughActiveWait(
  wait: WalkthroughActiveWait,
): readonly WalkthroughIssue[] {
  const issues: WalkthroughIssue[] = [];
  const report = (
    code: WalkthroughIssueCode,
    message: string,
  ): void => {
    issues.push({ code, path: '', message });
  };
  if (wait.project.ownerOpaque === undefined) {
    report(
      WalkthroughIssueCode.missingContext,
      'the active wait has no project identity',
    );
  }
  if (!isPositiveIntegerLexeme(wait.authorityGeneration)) {
    report(
      WalkthroughIssueCode.invalidValue,
      'authorityGeneration must be a positive canonical integer',
    );
  }
  if (!validContentPin(wait.contentPin)) {
    report(
      WalkthroughIssueCode.pinMismatch,
      'the active wait content pin is not one exact immutable pin',
    );
  }
  if (
    wait.contentPin.kind === 'digest' &&
    wait.contentPin.sha256 !== wait.declarationSha256
  ) {
    report(
      WalkthroughIssueCode.pinMismatch,
      'a digest content pin must equal the declaration digest',
    );
  }
  if (
    !isLowerHex64(wait.declarationSha256) ||
    !isLowerHex64(wait.narrativeSha256) ||
    !isLowerHex64(wait.trainingPackageSha256)
  ) {
    report(
      WalkthroughIssueCode.digestMismatch,
      'active wait digests must be lowercase 64-hex',
    );
  }
  if (
    !WALKTHROUGH_ID_PATTERN.test(wait.walkthroughId) ||
    !WALKTHROUGH_ID_PATTERN.test(wait.chapterId) ||
    !WALKTHROUGH_ID_PATTERN.test(wait.challengeStepId) ||
    !WALKTHROUGH_ID_PATTERN.test(wait.checkpointId)
  ) {
    report(
      WalkthroughIssueCode.invalidValue,
      'active wait identifiers must be walkthrough IDs',
    );
  }
  if (!WALKTHROUGH_CHALLENGE_ID_PATTERN.test(wait.challengeId)) {
    report(
      WalkthroughIssueCode.invalidValue,
      'active wait challengeId must be a challenge slug',
    );
  }
  if (
    !isPositiveIntegerLexeme(wait.challengeRevision) ||
    !walkthroughIntegerAtMost(wait.challengeRevision, '1000000')
  ) {
    report(
      WalkthroughIssueCode.invalidValue,
      'active wait challengeRevision must be between 1 and 1000000',
    );
  }
  if (!isValidWalkthroughAttemptId(wait.attemptId)) {
    report(
      WalkthroughIssueCode.invalidValue,
      'active wait attemptId must be 1..128 printable ASCII characters',
    );
  }
  if (!isPositiveIntegerLexeme(wait.submissionGeneration)) {
    report(
      WalkthroughIssueCode.invalidValue,
      'submissionGeneration must be a positive canonical integer',
    );
  }
  if (!wait.dialogue.validated) {
    report(
      WalkthroughIssueCode.missingContext,
      'the active wait dialogue-to-challenge binding is not validated',
    );
  } else {
    if (wait.dialogue.chapterId !== wait.chapterId) {
      report(
        WalkthroughIssueCode.invalidReference,
        'the dialogue binding belongs to another chapter',
      );
    }
    if (wait.dialogue.challengeStepId !== wait.challengeStepId) {
      report(
        WalkthroughIssueCode.invalidReference,
        'the dialogue binding names another challenge step',
      );
    }
    if (
      !WALKTHROUGH_ID_PATTERN.test(wait.dialogue.segmentId) ||
      !WALKTHROUGH_ID_PATTERN.test(wait.dialogue.dialogueStepId)
    ) {
      report(
        WalkthroughIssueCode.invalidValue,
        'the dialogue binding identifiers must be walkthrough IDs',
      );
    }
  }
  return issues;
}

/**
 * Compares every envelope field with the explicit active wait. Only a
 * validated, fully consistent, fully matching pass may be consumed. The
 * validation envelope type has no reference/Test namespace field, so such a
 * payload is an unknown-field refusal rather than a match.
 */
export function matchWalkthroughCheckpointEnvelope(
  wait: WalkthroughActiveWait,
  envelope: WalkthroughCheckpointEnvelope,
  authority: WalkthroughProjectAuthority | undefined,
): WalkthroughMatchDecision {
  if (validateWalkthroughActiveWait(wait).length > 0) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.waitInvalid);
  }
  if (authority === undefined) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.missingContext);
  }
  if (!authority.equalProject(wait.project, envelope.project)) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.projectMismatch);
  }
  if (wait.authorityGeneration !== envelope.authorityGeneration) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.authorityStale);
  }
  if (!equalContentPin(wait.contentPin, envelope.contentPin)) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.pinMismatch);
  }
  if (wait.declarationSha256 !== envelope.declarationSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.declarationMismatch);
  }
  if (wait.narrativeSha256 !== envelope.narrativeSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.narrativeMismatch);
  }
  if (wait.trainingPackageSha256 !== envelope.trainingPackageSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.packageMismatch);
  }
  if (wait.walkthroughId !== envelope.walkthroughId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.walkthroughMismatch);
  }
  if (wait.chapterId !== envelope.chapterId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.chapterMismatch);
  }
  if (wait.challengeStepId !== envelope.stepId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.stepMismatch);
  }
  if (wait.challengeId !== envelope.challengeId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.challengeMismatch);
  }
  if (wait.challengeRevision !== envelope.challengeRevision) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.revisionMismatch);
  }
  if (wait.checkpointId !== envelope.checkpointId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.checkpointMismatch);
  }
  if (wait.attemptId !== envelope.attemptId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.attemptMismatch);
  }
  if (wait.submissionGeneration !== envelope.submissionGeneration) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.submissionStale);
  }
  if (envelope.outcome !== 'passed') {
    return noMatch(WALKTHROUGH_MATCH_REASONS.outcomeNotPassed);
  }
  if (!envelope.complete) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.attemptIncomplete);
  }
  return { verdict: 'consume', reason: WALKTHROUGH_MATCH_REASONS.matched };
}

/** Decides whether a runtime-retained completion may satisfy a revisit. */
export function matchWalkthroughRetainedCompletion(
  record: WalkthroughCompletionRecord,
  wait: WalkthroughActiveWait,
  authority: WalkthroughProjectAuthority | undefined,
): WalkthroughMatchDecision {
  if (validateWalkthroughActiveWait(wait).length > 0) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.waitInvalid);
  }
  if (authority === undefined) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.missingContext);
  }
  if (!authority.equalProject(wait.project, record.project)) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.projectMismatch);
  }
  if (wait.authorityGeneration !== record.authorityGeneration) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.authorityStale);
  }
  if (!equalContentPin(wait.contentPin, record.contentPin)) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.pinMismatch);
  }
  if (wait.declarationSha256 !== record.declarationSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.declarationMismatch);
  }
  if (wait.narrativeSha256 !== record.narrativeSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.narrativeMismatch);
  }
  if (wait.trainingPackageSha256 !== record.trainingPackageSha256) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.packageMismatch);
  }
  if (wait.walkthroughId !== record.walkthroughId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.walkthroughMismatch);
  }
  if (wait.chapterId !== record.chapterId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.chapterMismatch);
  }
  if (wait.challengeStepId !== record.challengeStepId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.stepMismatch);
  }
  if (wait.challengeId !== record.challengeId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.challengeMismatch);
  }
  if (wait.challengeRevision !== record.challengeRevision) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.revisionMismatch);
  }
  if (wait.checkpointId !== record.checkpointId) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.checkpointMismatch);
  }
  if (record.outcome !== 'passed') {
    return noMatch(WALKTHROUGH_MATCH_REASONS.outcomeNotPassed);
  }
  if (!record.complete) {
    return noMatch(WALKTHROUGH_MATCH_REASONS.attemptIncomplete);
  }
  return { verdict: 'revisit', reason: WALKTHROUGH_MATCH_REASONS.matched };
}

function projectContentPin(pin: WalkthroughContentPin): unknown {
  return pin.kind === 'git'
    ? { kind: 'git', commit: pin.commit }
    : { kind: 'digest', sha256: pin.sha256 };
}
