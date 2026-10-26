import {
  WALKTHROUGH_MATCH_REASONS,
  admitWalkthroughCheckpointEnvelope,
  admitWalkthroughStoryChapter,
  matchWalkthroughCheckpointEnvelope,
  matchWalkthroughRetainedCompletion,
  parseWalkthroughCheckpointEnvelope,
  parseWalkthroughStoryRegistryEntry,
  validateWalkthroughActiveWait,
  type WalkthroughActiveWait,
  type WalkthroughCheckpointEnvelope,
  type WalkthroughCompletionRecord,
  type WalkthroughDialogueChallengeBinding,
  type WalkthroughStoryRegistryEntry,
} from './walkthrough-envelope';
import type {
  WalkthroughDeclaredWalkthrough,
  WalkthroughProjectAuthority,
  WalkthroughProjectBinding,
  WalkthroughProjectIdentity,
} from './walkthrough-source';
import {
  readWalkthroughTrainingDeclarationBytes,
  sha256Bytes,
} from './walkthrough-parity.spec-helper';

const SHA = (character: string) => character.repeat(64);
const COMMIT = 'a'.repeat(40);
const ENVELOPE_PROJECT = '"demo@datatug@x@HEAD"';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function mutable<T>(value: T): Mutable<T> {
  return value as Mutable<T>;
}

function identity(name: string): WalkthroughProjectIdentity {
  return { ownerOpaque: name };
}

function authority(overrides: Partial<WalkthroughProjectAuthority> = {}) {
  return {
    bindProject: (): WalkthroughProjectBinding => {
      throw new Error('unexpected bindProject');
    },
    admitProject: (): WalkthroughProjectIdentity => {
      throw new Error('unexpected admitProject');
    },
    equalProject: (left: WalkthroughProjectIdentity, right: WalkthroughProjectIdentity) =>
      left.ownerOpaque === right.ownerOpaque,
    ...overrides,
  } satisfies WalkthroughProjectAuthority;
}

function envelopeJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    project: 'demo@datatug@x@HEAD',
    authorityGeneration: 1,
    contentPin: { kind: 'git', commit: COMMIT },
    declarationSha256: SHA('c'),
    narrativeSha256: SHA('b'),
    trainingPackageSha256: SHA('a'),
    walkthroughId: 'training-demo',
    chapterId: 'retries',
    stepId: 'solve',
    challengeId: 'retry-query',
    challengeRevision: 1,
    checkpointId: 'result',
    attemptId: 'attempt-1',
    submissionGeneration: 1,
    outcome: 'passed',
    complete: true,
    assisted: false,
    ...overrides,
  });
}

function parseEnvelope(overrides: Record<string, unknown> = {}) {
  const result = parseWalkthroughCheckpointEnvelope(
    new TextEncoder().encode(envelopeJson(overrides)),
  );
  if (result.draft === undefined) {
    throw new Error(`envelope refused: ${JSON.stringify(result.issues)}`);
  }
  return result.draft;
}

const REGISTRY_URL =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';

function registryEntry(
  overrides: Partial<WalkthroughStoryRegistryEntry> = {},
): WalkthroughStoryRegistryEntry {
  return {
    storyId: 'phantom-orders',
    revision: '1',
    projectUrl: REGISTRY_URL,
    walkthroughId: 'training-demo',
    contentPin: { kind: 'git', commit: COMMIT },
    declarationSha256: SHA('c'),
    ...overrides,
  };
}

function declared(): WalkthroughDeclaredWalkthrough {
  return {
    id: 'training-demo',
    revision: SHA('C'),
    chapters: ['retries', 'discussion'],
  };
}

function publicBinding(): WalkthroughProjectBinding {
  return {
    identity: identity('registered-project'),
    canonicalUrl: REGISTRY_URL,
    public: true,
    commit: COMMIT,
    digestAddressed: false,
  };
}

describe('walkthrough story registry admission', () => {
  it('requires owner-established canonical, public and immutable agreement', () => {
    const entry = registryEntry();
    const port = authority({ bindProject: () => publicBinding() });
    const admission = admitWalkthroughStoryChapter(
      entry,
      'retries',
      declared(),
      port,
    );
    expect(admission.route).toEqual({
      storyId: entry.storyId,
      revision: entry.revision,
      projectUrl: REGISTRY_URL,
      walkthroughId: entry.walkthroughId,
      chapterId: 'retries',
      contentPin: entry.contentPin,
      declarationSha256: entry.declarationSha256,
    });

    expect(
      admitWalkthroughStoryChapter(entry, 'retries', declared(), undefined)
        .issues[0]?.code,
    ).toBe('missing_context');
    expect(
      admitWalkthroughStoryChapter(entry, 'unknown', declared(), port).issues[0]
        ?.code,
    ).toBe('invalid_reference');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        { ...declared(), id: 'other' },
        port,
      ).issues[0]?.code,
    ).toBe('mismatch');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        { ...declared(), revision: SHA('0') },
        port,
      ).issues[0]?.code,
    ).toBe('digest_mismatch');
    expect(
      admitWalkthroughStoryChapter(
        registryEntry({ contentPin: { kind: 'git', commit: 'main' } }),
        'retries',
        declared(),
        port,
      ).issues[0]?.code,
    ).toBe('pin_mismatch');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        declared(),
        authority({
          bindProject: () => {
            throw new Error('not a project');
          },
        }),
      ).issues[0]?.code,
    ).toBe('not_admitted');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        declared(),
        authority({
          bindProject: () => ({ ...publicBinding(), public: false }),
        }),
      ).issues[0]?.code,
    ).toBe('ineligible');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        declared(),
        authority({
          bindProject: () => ({ ...publicBinding(), canonicalUrl: '/other' }),
        }),
      ).issues[0]?.code,
    ).toBe('mismatch');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        declared(),
        authority({
          bindProject: () => ({ ...publicBinding(), commit: '' }),
        }),
      ).issues[0]?.code,
    ).toBe('pin_mismatch');
    expect(
      admitWalkthroughStoryChapter(
        entry,
        'retries',
        declared(),
        authority({
          bindProject: () => ({ ...publicBinding(), commit: 'b'.repeat(40) }),
        }),
      ).issues[0]?.code,
    ).toBe('pin_mismatch');

    const digestEntry = registryEntry({
      contentPin: { kind: 'digest', sha256: SHA('c') },
    });
    const digestAdmission = admitWalkthroughStoryChapter(
      digestEntry,
      'retries',
      declared(),
      authority({
        bindProject: () => ({
          ...publicBinding(),
          commit: '',
          digestAddressed: true,
        }),
      }),
    );
    expect(digestAdmission.route?.chapterId).toBe('retries');
    expect(
      admitWalkthroughStoryChapter(
        digestEntry,
        'retries',
        declared(),
        authority({
          bindProject: () => ({ ...publicBinding(), commit: '' }),
        }),
      ).issues[0]?.code,
    ).toBe('pin_mismatch');
    expect(
      admitWalkthroughStoryChapter(
        digestEntry,
        'retries',
        declared(),
        authority({ bindProject: () => publicBinding() }),
      ).issues[0]?.code,
    ).toBe('pin_mismatch');

    const mismatchedDigest = registryEntry({
      contentPin: { kind: 'digest', sha256: SHA('d') },
    });
    const digestPort = authority({
      bindProject: () => ({
        ...publicBinding(),
        commit: '',
        digestAddressed: true,
      }),
    });
    expect(
      admitWalkthroughStoryChapter(
        mismatchedDigest,
        'retries',
        declared(),
        digestPort,
      ).issues[0]?.code,
    ).toBe('pin_mismatch');
  });

  it('does not admit a shape-valid entry whose digest pin is unbound', () => {
    const parsed = parseWalkthroughStoryRegistryEntry(
      readWalkthroughTrainingDeclarationBytes(
        'declarations-v2/registry-digest-pin.json',
      ),
    );
    expect(parsed.entry?.contentPin).toEqual({
      kind: 'digest',
      sha256: SHA('e'),
    });
    expect(parsed.entry?.declarationSha256).toBe(SHA('c'));
    if (parsed.entry === undefined) return;
    const admission = admitWalkthroughStoryChapter(
      parsed.entry,
      'retries',
      { ...declared(), revision: parsed.entry.declarationSha256 },
      authority({
        bindProject: () => ({
          ...publicBinding(),
          commit: '',
          digestAddressed: true,
        }),
      }),
    );
    expect(admission.route).toBeUndefined();
    expect(admission.issues[0]?.code).toBe('pin_mismatch');
  });

  it('snapshots the admitted registry descriptor independently of its entry', () => {
    const entry = registryEntry({
      contentPin: { kind: 'digest', sha256: SHA('c') },
    });
    const admission = admitWalkthroughStoryChapter(
      entry,
      'retries',
      declared(),
      authority({
        bindProject: () => ({
          ...publicBinding(),
          commit: '',
          digestAddressed: true,
        }),
      }),
    );
    const route = admission.route;
    expect(route).toBeDefined();
    if (route === undefined) return;
    expect(route.contentPin).not.toBe(entry.contentPin);

    const callerEntry = mutable(entry);
    const callerPin = callerEntry.contentPin;
    if (callerPin.kind !== 'digest') return;
    mutable(callerPin).sha256 = SHA('d');
    callerEntry.declarationSha256 = SHA('d');
    expect(route.contentPin).toEqual({ kind: 'digest', sha256: SHA('c') });
    expect(route.declarationSha256).toBe(SHA('c'));
  });

  it('parses the closed registry shape', () => {
    const registryBytes = readWalkthroughTrainingDeclarationBytes(
      'declarations-v2/registry-valid.json',
    );
    const result = parseWalkthroughStoryRegistryEntry(registryBytes);
    expect(result.entry?.storyId).toBe('phantom-orders');
    expect(result.entry?.declarationSha256).toBe(SHA('c'));
  });
});

describe('walkthrough checkpoint envelope', () => {
  it('preserves the exact opaque project text and admits it through the owner', () => {
    const draft = parseEnvelope();
    expect(draft.projectRaw).toBe(ENVELOPE_PROJECT);
    const admission = admitWalkthroughCheckpointEnvelope(
      draft,
      authority({
        admitProject: (raw) => {
          expect(raw).toBe(ENVELOPE_PROJECT);
          return identity('envelope-project');
        },
      }),
    );
    expect(admission.envelope?.project).toEqual(identity('envelope-project'));
    expect(
      admitWalkthroughCheckpointEnvelope(draft, undefined).issues[0]?.code,
    ).toBe('missing_context');
    expect(
      admitWalkthroughCheckpointEnvelope(
        draft,
        authority({
          admitProject: () => {
            throw new Error('unknown project');
          },
        }),
      ).issues[0]?.code,
    ).toBe('not_admitted');
    expect(
      admitWalkthroughCheckpointEnvelope(
        draft,
        authority({ admitProject: () => ({ ownerOpaque: undefined }) }),
      ).issues[0]?.code,
    ).toBe('not_admitted');
  });

  it('requires a digest content pin to equal the declaration digest', () => {
    const port = authority({
      admitProject: () => identity('envelope-project'),
    });
    const matching = parseEnvelope({
      contentPin: { kind: 'digest', sha256: SHA('c') },
    });
    expect(
      admitWalkthroughCheckpointEnvelope(matching, port).envelope,
    ).toBeDefined();

    const mismatched = parseEnvelope({
      contentPin: { kind: 'digest', sha256: SHA('d') },
    });
    const refused = admitWalkthroughCheckpointEnvelope(mismatched, port);
    expect(refused.envelope).toBeUndefined();
    expect(refused.issues[0]?.code).toBe('pin_mismatch');
    expect(refused.issues[0]?.path).toBe('/contentPin');
  });

  it('snapshots the admitted envelope independently of its draft', () => {
    const draft = parseEnvelope();
    const admission = admitWalkthroughCheckpointEnvelope(
      draft,
      authority({ admitProject: () => identity('envelope-project') }),
    );
    const envelopeValue = admission.envelope;
    expect(envelopeValue).toBeDefined();
    if (envelopeValue === undefined) return;
    expect(envelopeValue.contentPin).not.toBe(draft.contentPin);

    const caller = mutable(draft);
    const callerPin = caller.contentPin;
    if (callerPin.kind !== 'git') return;
    mutable(callerPin).commit = 'b'.repeat(40);
    caller.outcome = 'failed';
    caller.complete = false;
    expect(envelopeValue.contentPin).toEqual({ kind: 'git', commit: COMMIT });
    expect(envelopeValue.outcome).toBe('passed');
    expect(envelopeValue.complete).toBe(true);
  });
});

const DIALOGUE: WalkthroughDialogueChallengeBinding = {
  validated: true,
  segmentId: 'discussion',
  chapterId: 'retries',
  dialogueStepId: 'discussion',
  challengeStepId: 'solve',
};

function wait(): WalkthroughActiveWait {
  return {
    project: identity('envelope-project'),
    authorityGeneration: '1',
    contentPin: { kind: 'git', commit: COMMIT },
    declarationSha256: SHA('c'),
    narrativeSha256: SHA('b'),
    trainingPackageSha256: SHA('a'),
    walkthroughId: 'training-demo',
    chapterId: 'retries',
    challengeStepId: 'solve',
    challengeId: 'retry-query',
    challengeRevision: '1',
    checkpointId: 'result',
    attemptId: 'attempt-1',
    submissionGeneration: '1',
    dialogue: DIALOGUE,
  };
}

function envelope(): WalkthroughCheckpointEnvelope {
  return {
    ...parseEnvelope(),
    project: identity('envelope-project'),
  };
}

describe('walkthrough checkpoint matching', () => {
  it('consumes one validated, consistent, fully matching pass', () => {
    expect(
      matchWalkthroughCheckpointEnvelope(wait(), envelope(), authority()),
    ).toEqual({ verdict: 'consume', reason: WALKTHROUGH_MATCH_REASONS.matched });
    expect(
      matchWalkthroughCheckpointEnvelope(
        wait(),
        envelope(),
        authority({
          equalProject: () => false,
        }),
      ),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.projectMismatch,
    });
    expect(
      matchWalkthroughCheckpointEnvelope(
        { ...wait(), dialogue: { ...DIALOGUE, validated: false } },
        envelope(),
        authority(),
      ),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.waitInvalid,
    });
    expect(
      matchWalkthroughCheckpointEnvelope(wait(), envelope(), undefined),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.missingContext,
    });
  });

  it('returns a no-match reason for every stale or inconsistent field', () => {
    const envelopeValue = envelope();
    const cases: readonly [string, WalkthroughActiveWait, WalkthroughCheckpointEnvelope][] = [
      [WALKTHROUGH_MATCH_REASONS.authorityStale, { ...wait(), authorityGeneration: '2' }, envelopeValue],
      [WALKTHROUGH_MATCH_REASONS.pinMismatch, { ...wait(), contentPin: { kind: 'git', commit: 'b'.repeat(40) } }, envelopeValue],
      [WALKTHROUGH_MATCH_REASONS.declarationMismatch, { ...wait(), declarationSha256: SHA('d') }, envelopeValue],
      [WALKTHROUGH_MATCH_REASONS.narrativeMismatch, { ...wait(), narrativeSha256: SHA('d') }, envelopeValue],
      [WALKTHROUGH_MATCH_REASONS.packageMismatch, { ...wait(), trainingPackageSha256: SHA('d') }, envelopeValue],
      [WALKTHROUGH_MATCH_REASONS.walkthroughMismatch, wait(), { ...envelopeValue, walkthroughId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.chapterMismatch, wait(), { ...envelopeValue, chapterId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.stepMismatch, wait(), { ...envelopeValue, stepId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.challengeMismatch, wait(), { ...envelopeValue, challengeId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.revisionMismatch, wait(), { ...envelopeValue, challengeRevision: '2' }],
      [WALKTHROUGH_MATCH_REASONS.checkpointMismatch, wait(), { ...envelopeValue, checkpointId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.attemptMismatch, wait(), { ...envelopeValue, attemptId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.submissionStale, wait(), { ...envelopeValue, submissionGeneration: '2' }],
      [WALKTHROUGH_MATCH_REASONS.outcomeNotPassed, wait(), { ...envelopeValue, outcome: 'failed', complete: false }],
      [WALKTHROUGH_MATCH_REASONS.attemptIncomplete, wait(), { ...envelopeValue, complete: false }],
    ];
    for (const [reason, waitValue, envelopeValueCase] of cases) {
      expect(
        matchWalkthroughCheckpointEnvelope(
          waitValue,
          envelopeValueCase,
          authority(),
        ),
        reason,
      ).toEqual({ verdict: 'no-match', reason });
    }
  });

  it('recognizes a retained completion for revisit without a new envelope', () => {
    const record = (): WalkthroughCompletionRecord => ({
      project: identity('envelope-project'),
      authorityGeneration: '1',
      contentPin: { kind: 'git', commit: COMMIT },
      declarationSha256: SHA('c'),
      narrativeSha256: SHA('b'),
      trainingPackageSha256: SHA('a'),
      walkthroughId: 'training-demo',
      chapterId: 'retries',
      challengeStepId: 'solve',
      challengeId: 'retry-query',
      challengeRevision: '1',
      checkpointId: 'result',
      outcome: 'passed',
      complete: true,
    });
    expect(matchWalkthroughRetainedCompletion(record(), wait(), authority())).toEqual(
      { verdict: 'revisit', reason: WALKTHROUGH_MATCH_REASONS.matched },
    );
    expect(
      matchWalkthroughRetainedCompletion(record(), wait(), undefined),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.missingContext,
    });
    expect(
      matchWalkthroughRetainedCompletion(
        record(),
        { ...wait(), dialogue: { ...DIALOGUE, validated: false } },
        authority(),
      ),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.waitInvalid,
    });
    const mismatches: readonly [string, Partial<WalkthroughCompletionRecord>][] = [
      [WALKTHROUGH_MATCH_REASONS.authorityStale, { authorityGeneration: '2' }],
      [WALKTHROUGH_MATCH_REASONS.pinMismatch, { contentPin: { kind: 'digest', sha256: SHA('d') } }],
      [WALKTHROUGH_MATCH_REASONS.declarationMismatch, { declarationSha256: SHA('d') }],
      [WALKTHROUGH_MATCH_REASONS.narrativeMismatch, { narrativeSha256: SHA('d') }],
      [WALKTHROUGH_MATCH_REASONS.packageMismatch, { trainingPackageSha256: SHA('d') }],
      [WALKTHROUGH_MATCH_REASONS.walkthroughMismatch, { walkthroughId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.chapterMismatch, { chapterId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.stepMismatch, { challengeStepId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.challengeMismatch, { challengeId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.revisionMismatch, { challengeRevision: '2' }],
      [WALKTHROUGH_MATCH_REASONS.checkpointMismatch, { checkpointId: 'other' }],
      [WALKTHROUGH_MATCH_REASONS.outcomeNotPassed, { outcome: 'failed', complete: false }],
      [WALKTHROUGH_MATCH_REASONS.attemptIncomplete, { complete: false }],
    ];
    for (const [reason, change] of mismatches) {
      expect(
        matchWalkthroughRetainedCompletion(
          { ...record(), ...change },
          wait(),
          authority(),
        ),
        reason,
      ).toEqual({ verdict: 'no-match', reason });
    }
    expect(
      matchWalkthroughRetainedCompletion(
        { ...record(), project: identity('other') },
        wait(),
        authority(),
      ),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.projectMismatch,
    });
  });

  it('rejects an unvalidated or inconsistent active wait', () => {
    expect(validateWalkthroughActiveWait(wait())).toEqual([]);
    expect(
      validateWalkthroughActiveWait({
        ...wait(),
        contentPin: { kind: 'digest', sha256: SHA('c') },
      }),
    ).toEqual([]);
    const invalid: readonly Partial<WalkthroughActiveWait>[] = [
      { project: { ownerOpaque: undefined } },
      { authorityGeneration: '0' },
      { contentPin: { kind: 'git', commit: 'main' } },
      { contentPin: { kind: 'digest', sha256: SHA('d') } },
      { declarationSha256: 'abc' },
      { narrativeSha256: SHA('A') },
      { walkthroughId: 'Bad' },
      { challengeId: 'Bad' },
      { challengeRevision: '1000001' },
      { attemptId: '' },
      { submissionGeneration: '0' },
      { dialogue: { ...DIALOGUE, validated: false } },
      { dialogue: { ...DIALOGUE, chapterId: 'other' } },
      { dialogue: { ...DIALOGUE, challengeStepId: 'other' } },
      { dialogue: { ...DIALOGUE, segmentId: 'Bad' } },
    ];
    for (const change of invalid) {
      expect(validateWalkthroughActiveWait({ ...wait(), ...change }).length).toBeGreaterThan(0);
    }
    expect(
      matchWalkthroughCheckpointEnvelope(
        { ...wait(), contentPin: { kind: 'digest', sha256: SHA('d') } },
        envelope(),
        authority(),
      ),
    ).toEqual({
      verdict: 'no-match',
      reason: WALKTHROUGH_MATCH_REASONS.waitInvalid,
    });
  });
});

describe('walkthrough envelope shape boundaries', () => {
  it('refuses extra namespaces and inconsistent summaries', () => {
    const encode = (overrides: Record<string, unknown>) =>
      new TextEncoder().encode(envelopeJson(overrides));
    expect(
      parseWalkthroughCheckpointEnvelope(encode({ namespace: 'reference' }))
        .issues[0]?.code,
    ).toBe('unknown_field');
    expect(
      parseWalkthroughCheckpointEnvelope(encode({ complete: false })).issues[0]
        ?.code,
    ).toBe('inconsistent_summary');
    expect(
      parseWalkthroughCheckpointEnvelope(encode({ outcome: 'failed', complete: true }))
        .issues[0]?.code,
    ).toBe('inconsistent_summary');
    expect(
      parseWalkthroughCheckpointEnvelope(encode({ attemptId: 'a'.repeat(129) }))
        .issues[0]?.code,
    ).toBe('invalid_value');
    expect(
      parseWalkthroughCheckpointEnvelope(encode({ authorityGeneration: 9007199254740992 }))
        .draft?.authorityGeneration,
    ).toBe('9007199254740992');
    expect(
      parseWalkthroughCheckpointEnvelope(new TextEncoder().encode('{')).issues[0]
        ?.code,
    ).toBe('invalid_json');
    expect(
      sha256Bytes(
        readWalkthroughTrainingDeclarationBytes(
          'declarations-v2/envelope-valid.json',
        ),
      ),
    ).toMatch(/^[0-9a-f]{64}$/u);
  });
});
