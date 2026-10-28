import { describe, expect, it } from 'vitest';
import { admitWalkthroughNarrative, walkthroughAdmittedNarrativeProjection } from './walkthrough-closure';
import type {
  WalkthroughCheckBinding,
  WalkthroughPresentationTargetBinding,
  WalkthroughProposalBinding,
} from './walkthrough-closure';
import {
  WALKTHROUGH_NARRATIVE_LIMITS,
  parseWalkthroughNarrativeSidecar,
  narrativeSidecarProjection,
} from './walkthrough-narrative';
import {
  parseWalkthroughMessageCatalogue,
  selectWalkthroughNarrativeLocale,
  walkthroughMessageCatalogueProjection,
} from './walkthrough-catalogue';
import { sha256Hex } from './walkthrough-digest';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import { resolveWalkthroughTraining } from './walkthrough-source';
import {
  admissionInput,
  catalogueBytesFixture,
  catalogueReferenceAt,
  fakeAuthority,
  newNarrativeFixture,
  snapshotCheck,
  snapshotProposal,
  snapshotTarget,
  targetFixture,
  type NarrativeFixture,
} from './walkthrough-narrative.spec-helper';

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`missing ${label}`);
  return value;
}

function checkTargetFixture(): NarrativeFixture {
  const fixture = targetFixture();
  const target = required(fixture.owner.targets.get('case-panel'), 'target');
  const check = required(fixture.owner.checks.get('owner-check'), 'check');
  fixture.owner.targets.set('case-panel', {
    ...target,
    kind: 'check',
    refId: 'owner-check',
    closure: {
      kind: 'check',
      id: 'owner-check',
      check: snapshotCheck(check),
    },
  });
  return fixture;
}

function proposalTargetFixture(): NarrativeFixture {
  const fixture = targetFixture();
  const target = required(fixture.owner.targets.get('case-panel'), 'target');
  const proposal = required(fixture.owner.proposals.get('patch'), 'proposal');
  fixture.owner.targets.set('case-panel', {
    ...target,
    kind: 'proposal',
    refId: 'patch',
    closure: {
      kind: 'proposal',
      id: 'patch',
      proposal: snapshotProposal(proposal),
    },
  });
  return fixture;
}

function withNestedCheck(
  target: WalkthroughPresentationTargetBinding,
  mutate: (check: WalkthroughCheckBinding) => WalkthroughCheckBinding,
): WalkthroughPresentationTargetBinding {
  const closure = required(target.closure, 'closure');
  const check = required(closure.check, 'nested check');
  return { ...target, closure: { ...closure, check: mutate(check) } };
}

function withNestedProposal(
  target: WalkthroughPresentationTargetBinding,
  mutate: (proposal: WalkthroughProposalBinding) => WalkthroughProposalBinding,
): WalkthroughPresentationTargetBinding {
  const closure = required(target.closure, 'closure');
  const proposal = required(closure.proposal, 'nested proposal');
  return { ...target, closure: { ...closure, proposal: mutate(proposal) } };
}

function paddedSidecar(source: Uint8Array, size: number): Uint8Array {
  if (source.byteLength > size) throw new Error('sidecar exceeds target size');
  const padded = new Uint8Array(size);
  padded.set(source);
  padded.fill(0x20, source.byteLength);
  return padded;
}

function admit(fixture: NarrativeFixture, sidecar = fixture.sidecarBytes, catalogue = fixture.catalogueBytes) {
  return admitWalkthroughNarrative(
    fixture.bundle,
    fixture.authority,
    fixture.owner,
    admissionInput(fixture, sidecar, catalogue),
  );
}

function mutatedSidecar(fixture: NarrativeFixture, transform: (value: string) => string): Uint8Array {
  const value = transform(new TextDecoder().decode(fixture.sidecarBytes));
  return new TextEncoder().encode(value);
}

function cloneOwner(fixture: NarrativeFixture) {
  const clone = Object.create(
    Object.getPrototypeOf(fixture.owner),
  ) as typeof fixture.owner;
  clone.ref = fixture.owner.ref;
  clone.packageAssets = [...fixture.owner.packageAssets];
  clone.packageCases = [...fixture.owner.packageCases];
  clone.admittedAssets = new Set(fixture.owner.admittedAssets);
  clone.challenge = { ...fixture.owner.challenge };
  clone.narrative = {
    ...fixture.owner.narrative,
    binding: {
      project: { ownerOpaque: fixture.owner.narrative.binding.project.ownerOpaque },
      contentPin: { ...fixture.owner.narrative.binding.contentPin },
      declarationSha256: fixture.owner.narrative.binding.declarationSha256,
      package: { ...fixture.owner.narrative.binding.package },
    },
    assets: fixture.owner.narrative.assets.map((asset) => ({
      ...asset,
      reference: { ...asset.reference },
    })),
    cases: [...fixture.owner.narrative.cases],
    incidents: [...fixture.owner.narrative.incidents],
    checks: [...fixture.owner.narrative.checks],
    queries: [...fixture.owner.narrative.queries],
    proposals: [...fixture.owner.narrative.proposals],
    presentationTargets: [...fixture.owner.narrative.presentationTargets],
  };
  clone.inventoryReads = 0;
  clone.mutateOnSecondRead = false;
  clone.mutateReturnedInventory = false;
  clone.checks = new Map(fixture.owner.checks);
  clone.proposals = new Map(fixture.owner.proposals);
  clone.targets = new Map(fixture.owner.targets);
  return clone;
}

function rebuildFixture(fixture: NarrativeFixture, sidecarBytes: Uint8Array): NarrativeFixture {
  const declarationBytes = new TextEncoder().encode(
    new TextDecoder()
      .decode(fixture.declarationBytes)
      .replace(
        /"narrative": \{[^}]*\}/u,
        `"narrative": {"path":"walkthroughs/training-demo/narrative.json","sha256":"${sha256Hex(
          sidecarBytes,
        )}","bytes":${sidecarBytes.byteLength}}`,
      ),
  );
  const parsed = parseWalkthroughTrainingDeclarationForTest(declarationBytes);
  const owner = cloneOwner(fixture);
  const binding = {
    project: { ownerOpaque: 'project-one' },
    contentPin: { kind: 'git', commit: FIXTURE_COMMIT_LOCAL } as const,
    declarationSha256: sha256Hex(declarationBytes),
    package: fixture.packageRef,
  };
  owner.narrative = { ...owner.narrative, binding };
  for (const [key, value] of owner.checks) {
    owner.checks.set(key, { ...value, binding });
  }
  for (const [key, value] of owner.proposals) {
    owner.proposals.set(key, { ...value, binding });
  }
  for (const [key, value] of owner.targets) {
    owner.targets.set(key, { ...value, binding });
  }
  owner.admittedAssets.add(
    `walkthroughs/training-demo/narrative.json\u0000${sha256Hex(sidecarBytes)}\u0000${sidecarBytes.byteLength}`,
  );
  const resolution = resolveTrainingForTest(parsed, owner);
  return {
    ...fixture,
    declarationBytes,
    declaration: parsed,
    sidecarBytes,
    owner,
    bundle: resolution,
    source: {
      project: { ownerOpaque: 'project-one' },
      contentPin: { kind: 'git', commit: FIXTURE_COMMIT_LOCAL },
      declarationSha256: sha256Hex(declarationBytes),
    },
  };
}

const FIXTURE_COMMIT_LOCAL = '0123456789abcdef0123456789abcdef01234567';

function parseWalkthroughTrainingDeclarationForTest(bytes: Uint8Array) {
  const parsed = parseWalkthroughTrainingDeclaration('training-demo', bytes);
  if (!parsed.accepted || parsed.definition === undefined) {
    throw new Error(`rebuilt declaration refused: ${JSON.stringify(parsed.issues)}`);
  }
  return parsed.definition;
}

function resolveTrainingForTest(
  declaration: ReturnType<typeof parseWalkthroughTrainingDeclarationForTest>,
  owner: NarrativeFixture['owner'],
) {
  const source = {
    project: { ownerOpaque: 'project-one' },
    contentPin: { kind: 'git', commit: FIXTURE_COMMIT_LOCAL } as const,
    declarationSha256: declaration.revision,
  };
  const resolution = resolveWalkthroughTraining(
    declaration,
    source,
    fakeAuthority,
    owner,
  );
  if (!resolution.admitted) {
    throw new Error(`rebuilt bundle refused: ${JSON.stringify(resolution.issues)}`);
  }
  return resolution.bundle;
}

describe('walkthrough narrative sidecar', () => {
  it('accepts and projects a minimal sidecar', () => {
    const fixture = newNarrativeFixture();
    const result = parseWalkthroughNarrativeSidecar(fixture.sidecarBytes);
    expect(result.accepted).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.digest).toBe(sha256Hex(fixture.sidecarBytes));
    const sidecar = result.sidecar;
    expect(sidecar).toBeDefined();
    if (sidecar === undefined) return;
    expect(sidecar.schemaVersion).toBe('1');
    expect(sidecar.chapterRefs).toEqual(['retries']);
    expect(sidecar.events).toHaveLength(2);
    expect(sidecar.events[1]?.chatMessage?.attachmentIds).toEqual(['photo']);
    expect(sidecar.events[1]?.presentation?.delayBeforeMs).toBe(10);
    expect(narrativeSidecarProjection(sidecar)).toMatchObject({
      schemaVersion: '1',
      scenarioId: 'training-demo',
    });
  });

  it('refuses closed-shape and reference violations', () => {
    const fixture = newNarrativeFixture();
    const valid = new TextDecoder().decode(fixture.sidecarBytes);
    const cases: readonly [string, string, string, string][] = [
      ['unknown top field', valid.replace('"schemaVersion": 1,', '"schemaVersion": 1, "extra": 1,'), 'unknown_field', '/extra'],
      ['schema string', valid.replace('"schemaVersion": 1', '"schemaVersion": "1"'), 'invalid_type', '/schemaVersion'],
      ['schema two', valid.replace('"schemaVersion": 1', '"schemaVersion": 2'), 'invalid_value', '/schemaVersion'],
      ['bad scenario id', valid.replace('"scenarioId": "training-demo"', '"scenarioId": "Training Demo"'), 'invalid_value', '/scenarioId'],
      ['zero revision', valid.replace('"revision": 1', '"revision": 0'), 'invalid_value', '/revision'],
      ['malformed locale', valid.replace('"locale": "en"', '"locale": "en_US"'), 'malformed_locale', '/locale'],
      ['duplicate actor', valid.replace('{"id":"guide","name":"Guide"}', '{"id":"guide","name":"Guide"},{"id":"guide","name":"Other"}'), 'duplicate_id', '/actors/1/id'],
      ['unknown event type', valid.replace('"type":"challenge.await_validation"', '"type":"chat.literal"'), 'invalid_value', '/events/0/type'],
      ['literal chat', valid.replace('"messageKey":"retry.explanation"', '"message":"literal"'), 'unknown_field', '/events/1/payload/message'],
      ['unknown payload', valid.replace('"messageKey":"retry.explanation"', '"messageKey":"retry.explanation","extra":1'), 'unknown_field', '/events/1/payload/extra'],
      ['bad typing speed', valid.replace('"typingSpeed":"fast"', '"typingSpeed":4'), 'invalid_value', '/events/1/presentation/typingSpeed'],
      ['bad transition', valid.replace('"transition":"fade"', '"transition":"slide"'), 'invalid_value', '/events/1/presentation/transition'],
      ['null actors', valid.replace('"actors": [{"id":"guide","name":"Guide"}]', '"actors": null'), 'invalid_type', '/actors'],
      ['too large', ' '.repeat(WALKTHROUGH_NARRATIVE_LIMITS.maxSidecarBytes + 1), 'too_large', ''],
    ];
    for (const [name, data, code, path] of cases) {
      const result = parseWalkthroughNarrativeSidecar(new TextEncoder().encode(data));
      expect(result.accepted, name).toBe(false);
      expect(result.sidecar, name).toBeUndefined();
      expect(result.issues[0]?.code, name).toBe(code);
      expect(result.issues[0]?.path, name).toBe(path);
    }
    const invalidUtf8 = parseWalkthroughNarrativeSidecar(new Uint8Array([0xff]));
    expect(invalidUtf8.issues[0]?.code).toBe('invalid_utf8');
  });

  it('rejects duplicate canonical catalogue tags and earlier branch targets', () => {
    const fixture = newNarrativeFixture();
    const valid = new TextDecoder().decode(fixture.sidecarBytes);
    const aliased = valid.replace(
      /"messageCatalogues": \[[^\]]*\]/u,
      `"messageCatalogues": [{"locale":"en-US","path":"a/b.json","sha256":"${'a'.repeat(64)}","bytes":1},{"locale":"EN-us","path":"a/c.json","sha256":"${'b'.repeat(64)}","bytes":1}]`,
    );
    let result = parseWalkthroughNarrativeSidecar(new TextEncoder().encode(aliased));
    expect(result.accepted).toBe(false);
    expect(result.issues[0]).toMatchObject({ code: 'duplicate_id', path: '/messageCatalogues/1/locale' });

    const branch = valid
      .replace('"eventIds":["await-result","explain"]', '"eventIds":["branch-back","explain"]')
      .replace(
        '{"id":"await-result","chapterId":"retries","type":"challenge.await_validation","payload":{"stepId":"solve","checkpointId":"result"}}',
        '{"id":"branch-back","chapterId":"retries","type":"branch","payload":{"stepId":"solve","checkpointId":"result","outcome":"passed","assisted":false,"targetEventId":"await-result"}}',
      );
    result = parseWalkthroughNarrativeSidecar(new TextEncoder().encode(branch));
    expect(result.accepted).toBe(false);
    expect(result.issues[0]?.code).toBe('invalid_reference');
    expect(result.issues[0]?.path).toBe('/events/0/payload/targetEventId');
  });
});

describe('walkthrough message catalogue', () => {
  it('accepts and projects a catalogue with sorted keys', () => {
    const data = new TextEncoder().encode(
      '{"schemaVersion":1,"locale":"en-US","messages":{"z.last":"Z","a.first":"A"}}',
    );
    const result = parseWalkthroughMessageCatalogue(data);
    expect(result.accepted).toBe(true);
    expect(result.digest).toBe(sha256Hex(data));
    if (result.catalogue === undefined) return;
    expect(walkthroughMessageCatalogueProjection(result.catalogue)).toEqual({
      schemaVersion: '1',
      locale: 'en-US',
      messages: { 'a.first': 'A', 'z.last': 'Z' },
    });
  });

  it('refuses closed-shape violations', () => {
    const cases: readonly [string, string, string][] = [
      ['{"schemaVersion":1,"locale":"en","messages":{"a":"A"},"extra":1}', 'unknown_field', '/extra'],
      ['{"schemaVersion":1,"locale":"en"}', 'missing_field', '/messages'],
      ['{"schemaVersion":1,"locale":"en","messages":{}}', 'too_many', '/messages'],
      ['{"schemaVersion":1,"locale":"en","messages":{"A":"A"}}', 'invalid_value', '/messages/A'],
      ['{"schemaVersion":1,"locale":"en","messages":{"a":""}}', 'invalid_value', '/messages/a'],
      ['{"schemaVersion":1,"locale":"en","messages":{"a":1}}', 'invalid_type', '/messages/a'],
      ['{"schemaVersion":1,"locale":"en_US","messages":{"a":"A"}}', 'malformed_locale', '/locale'],
      ['{"schemaVersion":1,"locale":"en","messages":{"a":"A","a":"B"}}', 'duplicate_key', '/messages/a'],
    ];
    for (const [data, code, path] of cases) {
      const result = parseWalkthroughMessageCatalogue(new TextEncoder().encode(data));
      expect(result.accepted).toBe(false);
      expect(result.issues[0]?.code).toBe(code);
      expect(result.issues[0]?.path).toBe(path);
    }
    const tooLarge = parseWalkthroughMessageCatalogue(
      new TextEncoder().encode(' '.repeat(WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueBytes + 1)),
    );
    expect(tooLarge.issues[0]?.code).toBe('too_large');
  });
});

describe('walkthrough narrative locale selection', () => {
  it('selects exact, primary and fallback deterministically', () => {
    const cases: readonly [
      string | undefined,
      readonly string[],
      string,
      string,
      string,
      string,
      string,
    ][] = [
      [undefined, ['en-US', 'fr'], 'en-US', 'en-US', 'en-US', 'exact', 'en-US'],
      ['en-us', ['en-US', 'fr'], 'en-US', 'en-US', 'en-US', 'exact', 'en-US'],
      ['en-GB', ['en', 'fr'], 'en', 'fr', 'en', 'primary', 'en-GB'],
      ['de-DE', ['en', 'fr'], 'en', 'fr', 'fr', 'fallback', 'de-DE'],
      ['zz-ZZ', ['en', 'fr'], 'en', 'fr', 'fr', 'fallback', 'zz-ZZ'],
      ['x-private', ['en', 'x-private'], 'en', 'en', 'x-private', 'exact', 'x-private'],
      ['iw', ['he', 'en'], 'he', 'en', 'he', 'exact', 'he'],
    ];
    for (const [request, declared, defaultLocale, fallback, selected, matched, requested] of cases) {
      const result = selectWalkthroughNarrativeLocale(request, declared, defaultLocale, fallback);
      expect(result.accepted).toBe(true);
      expect(result.choice.selectedLocale).toBe(selected);
      expect(result.choice.matched).toBe(matched);
      expect(result.choice.requestedLocale).toBe(requested);
      expect(result.choice.fallbackLocale).toBe(fallback);
    }
  });

  it('refuses malformed and unresolved declarations', () => {
    const cases: readonly [string | undefined, readonly string[], string, string, string, string][] = [
      ['en_US', ['en'], 'en', 'en', 'malformed_locale', '/request'],
      ['', ['en'], 'en', 'en', 'empty_locale', '/request'],
      [undefined, ['en-US', 'en-us'], 'en-US', 'en-US', 'duplicate_id', '/declaredLocales/1'],
      [undefined, ['fr'], 'en', 'fr', 'invalid_reference', '/defaultLocale'],
      [undefined, ['en'], 'en', 'fr', 'invalid_reference', '/fallbackLocale'],
    ];
    for (const [request, declared, defaultLocale, fallback, code, path] of cases) {
      const result = selectWalkthroughNarrativeLocale(request, declared, defaultLocale, fallback);
      expect(result.accepted).toBe(false);
      expect(result.issues[0]?.code).toBe(code);
      expect(result.issues[0]?.path).toBe(path);
    }
  });
});

describe('walkthrough narrative admission', () => {
  it('admits the minimal narrative and accounts text', () => {
    const fixture = newNarrativeFixture();
    const result = admit(fixture);
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    expect(result.narrative.locale).toMatchObject({ selectedLocale: 'en', matched: 'exact' });
    expect(result.narrative.textBytes).toBe(
      String(fixture.sidecarBytes.byteLength + fixture.catalogueBytes.byteLength + 30),
    );
    expect(result.narrative.events[1]?.message).toEqual({
      key: 'retry.explanation',
      text: 'Repeated requests need an idempotency key.',
      locale: 'en',
      fromFallback: false,
    });
    expect(walkthroughAdmittedNarrativeProjection(result.narrative)).toMatchObject({
      scenarioId: 'training-demo',
      revision: '1',
      textBytes: result.narrative.textBytes,
      catalogueLocales: ['en'],
    });
  });

  it('closes Check, proposal and presentation-target namespaces', () => {
    const fixture = targetFixture();
    const result = admit(fixture);
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    expect(result.narrative.events[2]?.check?.definitionAssetId).toBe('owner-check-definition');
    expect(result.narrative.events[3]?.proposal?.evidenceIds).toEqual(['evidence']);
    expect(result.narrative.events[4]?.presentationTarget?.kind).toBe('case');
    expect(walkthroughAdmittedNarrativeProjection(result.narrative)).toMatchObject({
      checks: [{ checkId: 'owner-check', definitionAssetId: 'owner-check-definition' }],
      proposals: [{ proposalId: 'patch', kind: 'query', definitionId: 'queries/retries' }],
      presentationTargets: [{ targetId: 'case-panel', kind: 'case', refId: 'case-one' }],
    });
  });

  it('refuses a Check outside the admitted package inventory', () => {
    const fixture = targetFixture();
    fixture.owner.narrative = { ...fixture.owner.narrative, checks: [] };
    const result = admit(fixture);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]).toMatchObject({
      code: 'not_admitted',
      path: '/events/2/payload/checkId',
    });
  });

  it('validates the nested typed closure of a Check presentation target', () => {
    const fixture = checkTargetFixture();
    let result = admit(fixture);
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    expect(result.narrative.events[4]?.presentationTarget?.closure?.check?.checkId).toBe(
      'owner-check',
    );

    const cases: readonly [string, (target: WalkthroughPresentationTargetBinding) => WalkthroughPresentationTargetBinding][] = [
      ['nested closure absent', (target) => ({
        ...target,
        closure: { kind: 'check', id: 'owner-check' },
      })],
      ['nested check id mismatch', (target) => withNestedCheck(target, (check) => ({
        ...check,
        checkId: 'foreign-check',
      }))],
      ['nested definition missing', (target) => withNestedCheck(target, (check) => ({
        ...check,
        definitionAssetId: '',
      }))],
      ['nested definition mutated', (target) => withNestedCheck(target, (check) => ({
        ...check,
        definitionAssetId: 'evidence',
      }))],
      ['nested package pin', (target) => withNestedCheck(target, (check) => ({
        ...check,
        binding: { ...check.binding, package: { ...check.binding.package, id: 'other' } },
      }))],
      ['nested project pin', (target) => withNestedCheck(target, (check) => ({
        ...check,
        binding: { ...check.binding, project: { ownerOpaque: 'other-project' } },
      }))],
      ['nested content pin', (target) => withNestedCheck(target, (check) => ({
        ...check,
        binding: { ...check.binding, contentPin: { kind: 'git', commit: 'f'.repeat(40) } },
      }))],
      ['unrelated proposal nested', (target) => ({
        ...target,
        closure: {
          ...required(target.closure, 'closure'),
          proposal: snapshotProposal(required(fixture.owner.proposals.get('patch'), 'proposal')),
        },
      })],
    ];
    for (const [name, mutate] of cases) {
      const mutated = checkTargetFixture();
      const target = required(mutated.owner.targets.get('case-panel'), 'target');
      mutated.owner.targets.set('case-panel', mutate(target));
      result = admit(mutated);
      expect(result.admitted, name).toBe(false);
      expect(result.issues[0], name).toMatchObject({
        code: 'mismatch',
        path: '/events/4/payload/targetId',
      });
    }
  });

  it('validates the nested typed closure of a proposal presentation target', () => {
    const fixture = proposalTargetFixture();
    let result = admit(fixture);
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    expect(result.narrative.events[4]?.presentationTarget?.closure?.proposal?.proposalId).toBe(
      'patch',
    );

    const cases: readonly [string, (target: WalkthroughPresentationTargetBinding) => WalkthroughPresentationTargetBinding][] = [
      ['nested closure absent', (target) => ({
        ...target,
        closure: { kind: 'proposal', id: 'patch' },
      })],
      ['nested proposal id mismatch', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        proposalId: 'foreign-proposal',
      }))],
      ['nested proposal kind mismatch', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        kind: 'watch',
      }))],
      ['nested definition mutated', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        definitionId: 'queries/other',
      }))],
      ['nested evidence mutated', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        evidenceIds: ['owner-check-definition'],
      }))],
      ['nested rationale mutated', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        rationale: 'Different rationale.',
      }))],
      ['nested package pin', (target) => withNestedProposal(target, (proposal) => ({
        ...proposal,
        binding: { ...proposal.binding, package: { ...proposal.binding.package, id: 'other' } },
      }))],
      ['unrelated check nested', (target) => ({
        ...target,
        closure: {
          ...required(target.closure, 'closure'),
          check: snapshotCheck(required(fixture.owner.checks.get('owner-check'), 'check')),
        },
      })],
    ];
    for (const [name, mutate] of cases) {
      const mutated = proposalTargetFixture();
      const target = required(mutated.owner.targets.get('case-panel'), 'target');
      mutated.owner.targets.set('case-panel', mutate(target));
      result = admit(mutated);
      expect(result.admitted, name).toBe(false);
      expect(result.issues[0], name).toMatchObject({
        code: 'mismatch',
        path: '/events/4/payload/targetId',
      });
    }
  });

  it('refuses an unrelated nested closure on an untyped target', () => {
    const fixture = targetFixture();
    const target = required(fixture.owner.targets.get('case-panel'), 'target');
    fixture.owner.targets.set('case-panel', {
      ...target,
      closure: {
        ...required(target.closure, 'closure'),
        check: snapshotCheck(required(fixture.owner.checks.get('owner-check'), 'check')),
      },
    });
    const result = admit(fixture);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]).toMatchObject({
      code: 'mismatch',
      path: '/events/4/payload/targetId',
    });
  });

  it('applies the 64 KiB text-asset cap to the sidecar itself', () => {
    const base = newNarrativeFixture();
    const atLimitBytes = paddedSidecar(
      base.sidecarBytes,
      WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes,
    );
    const atLimit = rebuildFixture(base, atLimitBytes);
    let result = admit(atLimit);
    expect(result.admitted).toBe(true);
    if (result.admitted) {
      expect(result.narrative.textBytes).toBe(
        String(
          WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes +
            atLimit.catalogueBytes.byteLength +
            30,
        ),
      );
    }

    const over = rebuildFixture(
      base,
      paddedSidecar(base.sidecarBytes, WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes + 1),
    );
    result = admitWalkthroughNarrative(over.bundle, over.authority, over.owner, {
      sidecar: { reference: over.bundle.narrative, bytes: over.sidecarBytes },
      catalogues: [],
    });
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('too_large');
    expect(result.issues[0]?.message).toContain('byte budget');
  });

  it('refuses inherited Object property names as codec kinds', () => {
    for (const kind of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      const fixture = newNarrativeFixture();
      (fixture.owner.narrative.assets[1] as { kind: string }).kind = kind;
      const result = admit(fixture);
      expect(result.admitted, kind).toBe(false);
      expect(result.issues[0]?.code, kind).toBe('invalid_value');
    }
  });

  it('resolves a selected catalogue key through the pinned fallback', () => {
    const en = catalogueBytesFixture();
    const fr = new TextEncoder().encode(
      '{"schemaVersion":1,"locale":"fr","messages":{"other.key":"Autre"}}',
    );
    const fixture = newNarrativeFixture([
      { locale: 'en', path: 'walkthroughs/training-demo/messages.en.json', data: en },
      { locale: 'fr', path: 'walkthroughs/training-demo/messages.fr.json', data: fr },
    ]);
    const result = admitWalkthroughNarrative(
      fixture.bundle,
      fixture.authority,
      fixture.owner,
      {
        sidecar: { reference: fixture.bundle.narrative, bytes: fixture.sidecarBytes },
        catalogues: [
          { reference: catalogueReferenceAt(fixture.sidecarBytes, 0), bytes: en },
          { reference: catalogueReferenceAt(fixture.sidecarBytes, 1), bytes: fr },
        ],
        request: 'fr',
      },
    );
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    expect(result.narrative.locale).toMatchObject({ selectedLocale: 'fr', matched: 'exact' });
    expect(result.narrative.events[1]?.message).toMatchObject({
      text: 'Repeated requests need an idempotency key.',
      locale: 'en',
      fromFallback: true,
    });
  });

  it('refuses missing context without a partial narrative', () => {
    const fixture = newNarrativeFixture();
    const input = admissionInput(fixture, fixture.sidecarBytes, fixture.catalogueBytes);
    const missingBundle = admitWalkthroughNarrative(undefined, fixture.authority, fixture.owner, input);
    expect(missingBundle.admitted).toBe(false);
    expect(missingBundle.issues[0]?.code).toBe('missing_context');
    const missingAuthority = admitWalkthroughNarrative(fixture.bundle, undefined, fixture.owner, input);
    expect(missingAuthority.admitted).toBe(false);
    const missingOwners = admitWalkthroughNarrative(fixture.bundle, fixture.authority, undefined, input);
    expect(missingOwners.admitted).toBe(false);
  });

  it('refuses byte, scenario, chapter and segment mismatches', () => {
    const fixture = newNarrativeFixture();
    const tampered = new Uint8Array(fixture.sidecarBytes);
    tampered[0] = 0x20;
    const tamperedResult = admitWalkthroughNarrative(
      fixture.bundle,
      fixture.authority,
      fixture.owner,
      {
        sidecar: { reference: fixture.bundle.narrative, bytes: tampered },
        catalogues: [
          { reference: catalogueReferenceAt(fixture.sidecarBytes, 0), bytes: fixture.catalogueBytes },
        ],
      },
    );
    expect(tamperedResult.admitted).toBe(false);
    expect(tamperedResult.issues[0]?.code).not.toBe(undefined);

    const scenario = rebuildFixture(
      fixture,
      mutatedSidecar(fixture, (value) => value.replace('"scenarioId": "training-demo"', '"scenarioId": "other-package"')),
    );
    let result = admit(scenario);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]).toMatchObject({ code: 'mismatch', path: '/scenarioId' });

    const chapters = rebuildFixture(
      fixture,
      mutatedSidecar(fixture, (value) => value.replaceAll('"retries"', '"other"')),
    );
    result = admit(chapters);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]).toMatchObject({ code: 'mismatch', path: '/chapterRefs' });

    const segment = rebuildFixture(
      fixture,
      mutatedSidecar(fixture, (value) => value.replace('"id":"discussion","chapterId"', '"id":"different","chapterId"')),
    );
    result = admit(segment);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('invalid_reference');

    const actor = rebuildFixture(
      fixture,
      mutatedSidecar(fixture, (value) => value.replace('"actorId":"guide"', '"actorId":"ghost"')),
    );
    result = admit(actor);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]).toMatchObject({
      code: 'invalid_reference',
      path: '/events/1/payload/actorId',
    });
  });

  it('refuses missing or mismatched owner bindings', () => {
    const fixture = targetFixture();
    fixture.owner.checks.clear();
    let result = admit(fixture);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('not_admitted');

    const wrongPackage = targetFixture();
    const check = required(wrongPackage.owner.checks.get('owner-check'), 'check');
    wrongPackage.owner.checks.set('owner-check', {
      ...check,
      binding: {
        ...check.binding,
        package: { ...check.binding.package, id: 'other' },
      },
    });
    result = admit(wrongPackage);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('mismatch');

    const wrongDefinition = targetFixture();
    const definition = required(wrongDefinition.owner.checks.get('owner-check'), 'definition');
    wrongDefinition.owner.checks.set('owner-check', {
      ...definition,
      definitionAssetId: 'evidence',
    });
    result = admit(wrongDefinition);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('not_admitted');

    const wrongProposalKind = targetFixture();
    const proposal = required(wrongProposalKind.owner.proposals.get('patch'), 'proposal');
    wrongProposalKind.owner.proposals.set('patch', {
      ...proposal,
      kind: 'incident' as 'query',
    });
    result = admit(wrongProposalKind);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('invalid_value');

    const nilClosure = targetFixture();
    const target = required(nilClosure.owner.targets.get('case-panel'), 'target');
    nilClosure.owner.targets.set('case-panel', { ...target, closure: undefined });
    result = admit(nilClosure);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('mismatch');
  });

  it('refuses a changing owner inventory', () => {
    const fixture = newNarrativeFixture();
    fixture.owner.mutateOnSecondRead = true;
    const result = admit(fixture);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('mismatch');
    expect(result.issues[0]?.message).toContain('changed during admission');
  });

  it('does not alias caller or owner structures after admission', () => {
    const fixture = targetFixture();
    const result = admit(fixture);
    expect(result.admitted).toBe(true);
    if (!result.admitted) return;
    const before = walkthroughAdmittedNarrativeProjection(result.narrative);
    (fixture.owner.narrative.cases as string[])[0] = 'mutated-case';
    (required(fixture.owner.narrative.assets[0], 'asset').reference as { path: string }).path = 'training/mutated.txt';
    const check = required(fixture.owner.checks.get('owner-check'), 'check');
    fixture.owner.checks.set('owner-check', snapshotCheck({ ...check, checkId: 'mutated-check' }));
    const proposal = required(fixture.owner.proposals.get('patch'), 'proposal');
    fixture.owner.proposals.set(
      'patch',
      snapshotProposal({ ...proposal, evidenceIds: ['mutated-evidence'] }),
    );
    const target = required(fixture.owner.targets.get('case-panel'), 'target');
    fixture.owner.targets.set(
      'case-panel',
      snapshotTarget({ ...target, closure: { kind: 'mutated', id: 'mutated-target' } }),
    );
    expect(walkthroughAdmittedNarrativeProjection(result.narrative)).toEqual(before);
    expect(result.narrative.events[2]?.check?.checkId).toBe('owner-check');
    expect(result.narrative.events[3]?.proposal?.evidenceIds).toEqual(['evidence']);
    expect(result.narrative.events[4]?.presentationTarget?.closure?.kind).toBe('case');
  });

  it('accounts aliases, different paths and conflicts', () => {
    const alias = newNarrativeFixture();
    const aliasRef = required(alias.owner.narrative.assets[0], 'asset').reference;
    alias.owner.packageAssets = [...alias.owner.packageAssets, aliasRef];
    alias.owner.narrative = {
      ...alias.owner.narrative,
      assets: [
        ...alias.owner.narrative.assets,
        {
          assetId: 'evidence-alias',
          kind: 'evidence-text',
          reference: aliasRef,
          bytes: aliasRef.bytes,
        },
      ],
    };
    let result = admit(alias);
    expect(result.admitted).toBe(true);
    if (result.admitted) {
      expect(result.narrative.textBytes).toBe(
        String(alias.sidecarBytes.byteLength + alias.catalogueBytes.byteLength + 30),
      );
    }

    const different = newNarrativeFixture();
    const secondRef = { ...required(different.owner.narrative.assets[0], 'asset').reference, path: 'training/evidence-2.txt' };
    different.owner.packageAssets = [...different.owner.packageAssets, secondRef];
    different.owner.narrative = {
      ...different.owner.narrative,
      assets: [
        ...different.owner.narrative.assets,
        {
          assetId: 'evidence-second',
          kind: 'evidence-text',
          reference: secondRef,
          bytes: secondRef.bytes,
        },
      ],
    };
    result = admit(different);
    expect(result.admitted).toBe(true);
    if (result.admitted) {
      expect(result.narrative.textBytes).toBe(
        String(different.sidecarBytes.byteLength + different.catalogueBytes.byteLength + 40),
      );
    }

    const conflict = newNarrativeFixture();
    const conflictRef = {
      ...required(conflict.owner.narrative.assets[0], 'asset').reference,
      sha256: 'e'.repeat(64),
    };
    conflict.owner.packageAssets = [...conflict.owner.packageAssets, conflictRef];
    conflict.owner.narrative = {
      ...conflict.owner.narrative,
      assets: [
        ...conflict.owner.narrative.assets,
        {
          assetId: 'evidence-conflict',
          kind: 'evidence-text',
          reference: conflictRef,
          bytes: conflictRef.bytes,
        },
      ],
    };
    result = admit(conflict);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('mismatch');

    const over = newNarrativeFixture();
    const overRef = {
      path: 'training/large.txt',
      sha256: 'f'.repeat(64),
      bytes: String(WALKTHROUGH_NARRATIVE_LIMITS.maxTextAssetBytes + 1),
    };
    over.owner.packageAssets = [...over.owner.packageAssets, overRef];
    over.owner.narrative = {
      ...over.owner.narrative,
      assets: [
        ...over.owner.narrative.assets,
        { assetId: 'large-text', kind: 'evidence-text', reference: overRef, bytes: overRef.bytes },
      ],
    };
    result = admit(over);
    expect(result.admitted).toBe(false);
    expect(result.issues[0]?.code).toBe('too_long');
  });
});
