import { WalkthroughIssueCode } from './walkthrough-error';
import { walkthroughDeclarationPath } from './walkthrough-contract';
import { parseWalkthroughDeclaration } from './walkthrough-declaration';
import {
  readWalkthroughDeclarationBytes,
  sha256Bytes,
} from './walkthrough-parity.spec-helper';

function minimalBytes(): Uint8Array {
  return readWalkthroughDeclarationBytes('declarations/v1-minimal.json');
}

describe('walkthrough /1 declaration contract', () => {
  it('admits a minimal declaration and applies documented defaults', () => {
    const bytes = minimalBytes();
    const result = parseWalkthroughDeclaration('tour', bytes);
    expect(result.accepted).toBe(true);
    expect(result.newerClient).toBe(false);
    expect(result.digest).toBe(sha256Bytes(bytes));
    const definition = result.definition;
    expect(definition).toBeDefined();
    expect(definition?.id).toBe('tour');
    expect(definition?.version).toBe('1');
    expect(definition?.summary).toBe('');
    expect(definition?.finish).toEqual({ kind: 'index' });
    expect(definition?.chapters[0]?.requires).toBe('anonymous');
    expect(definition?.chapters[0]?.formerIds).toEqual([]);
    expect(definition?.chapters[0]?.entryStepId).toBe('one');
    expect(definition?.chapters[0]?.steps[0]?.modes).toEqual([
      'guided',
      'explore',
    ]);
    expect(definition?.chapters[0]?.steps[0]?.support).toBe('supported');
    expect(definition?.revision).toBe(result.digest);
  });

  it('uses the exact input bytes as the revision, not a reserialization', () => {
    const pretty = minimalBytes();
    const compact = readWalkthroughDeclarationBytes(
      'declarations/v1-minimal-compact.json',
    );
    expect(pretty).not.toEqual(compact);
    const prettyResult = parseWalkthroughDeclaration('tour', pretty);
    const compactResult = parseWalkthroughDeclaration('tour', compact);
    expect(prettyResult.accepted).toBe(true);
    expect(compactResult.accepted).toBe(true);
    expect(prettyResult.digest).not.toBe(compactResult.digest);
    expect(prettyResult.digest).toBe(sha256Bytes(pretty));
    expect(compactResult.digest).toBe(sha256Bytes(compact));
  });

  it('does not let caller mutation change an admitted snapshot', () => {
    const original = minimalBytes();
    const input = new Uint8Array(original);
    const admitted = parseWalkthroughDeclaration('tour', input);
    expect(admitted.accepted).toBe(true);
    const definition = admitted.definition;
    expect(definition).toBeDefined();
    if (definition === undefined) throw new Error('definition is missing');
    const title = definition.title;
    const digest = admitted.digest;

    input.fill(0x78);
    expect(definition.title).toBe(title);
    expect(admitted.digest).toBe(digest);
    expect(definition.revision).toBe(digest);

    const other = parseWalkthroughDeclaration('tour', original);
    const mutable = definition as unknown as {
      title: string;
      chapters: { steps: { modes: string[] }[] }[];
    };
    mutable.title = 'changed';
    const mutableStep = mutable.chapters[0]?.steps[0];
    if (mutableStep !== undefined) mutableStep.modes[0] = 'changed';
    expect(other.definition?.title).toBe('Walkthrough tour');
    expect(other.definition?.chapters[0]?.steps[0]?.modes[0]).toBe('guided');
  });

  it('reports a newer schema major without parsing the body', () => {
    for (const fixture of [
      'declarations/v1-schema-2-newer.json',
      'declarations/v1-schema-10-newer.json',
      'declarations/v1-schema-11-newer.json',
      'declarations/v1-schema-99-newer.json',
      'declarations/v1-schema-100-newer.json',
      'declarations/v1-schema-large-major-newer.json',
      'declarations/v1-schema-0-newer.json',
    ]) {
      const result = parseWalkthroughDeclaration(
        'tour',
        readWalkthroughDeclarationBytes(fixture),
      );
      expect(result.accepted, fixture).toBe(false);
      expect(result.newerClient, fixture).toBe(true);
      expect(result.definition, fixture).toBeUndefined();
      expect(result.issues, fixture).toEqual([]);
    }
  });

  it('keeps an unknown target kind step-local and preserves the entry', () => {
    const result = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes(
        'declarations/v1-unknown-target-entry.json',
      ),
    );
    expect(result.accepted).toBe(true);
    const chapter = result.definition?.chapters[0];
    expect(chapter?.entryStepId).toBe('future-entry');
    expect(chapter?.steps[0]?.support).toBe('needs-newer');
    expect(chapter?.steps[0]?.target).toEqual({
      kind: 'future-target',
      support: 'needs-newer',
    });
    expect(chapter?.steps[1]?.support).toBe('supported');
  });

  it('keeps an unknown condition capture but exposes no producer', () => {
    const result = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes(
        'declarations/v1-unknown-condition-capture.json',
      ),
    );
    expect(result.accepted).toBe(true);
    const steps = result.definition?.chapters[0]?.steps;
    expect(steps?.[0]?.support).toBe('needs-newer');
    expect(steps?.[0]?.done).toEqual({
      kind: 'future-condition',
      support: 'needs-newer',
    });
    expect(steps?.[0]?.capture).toBe('future-value');
    expect(steps?.[1]?.support).toBe('supported');
    expect(steps?.[1]?.target.parameters?.[0]?.value).toEqual({
      kind: 'captured',
      capture: 'future-value',
      default: { kind: 'string', value: 'fallback' },
    });
  });

  it('refuses known none as an entry with no admitted definition', () => {
    const result = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes('declarations/v1-known-none-entry.json'),
    );
    expect(result.accepted).toBe(false);
    expect(result.definition).toBeUndefined();
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: WalkthroughIssueCode.invalidEntryTarget,
        path: '/chapters/0/steps/0/target',
      }),
    ]);
  });

  it('refuses a capture on a known query-run condition', () => {
    const result = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes(
        'declarations/v1-capture-on-query-run.json',
      ),
    );
    expect(result.accepted).toBe(false);
    expect(result.definition).toBeUndefined();
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: WalkthroughIssueCode.captureNotAllowed,
        path: '/chapters/0/steps/0/capture',
      }),
    ]);
  });

  it('refuses an escaped duplicate key and malformed UTF-8', () => {
    const duplicate = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes(
        'declarations/v1-duplicate-key-escaped.json',
      ),
    );
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.definition).toBeUndefined();
    expect(duplicate.issues[0]?.code).toBe(WalkthroughIssueCode.duplicateKey);

    const malformed = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes('declarations/v1-malformed-utf8.json'),
    );
    expect(malformed.accepted).toBe(false);
    expect(malformed.definition).toBeUndefined();
    expect(malformed.issues).toEqual([
      expect.objectContaining({ code: WalkthroughIssueCode.invalidUtf8 }),
    ]);
  });

  it('keeps a deeply nested opaque unknown target step-local', () => {
    const depth = 5000;
    const body =
      '{"schema":"datatug-walkthrough/1","id":"tour","version":1,"title":"T",' +
      '"chapters":[{"id":"start","title":"S","why":"W","steps":[{"id":"one",' +
      '"title":"O","why":"W","target":{"kind":"future-deep-target","opaque":' +
      '['.repeat(depth) +
      '0' +
      ']'.repeat(depth) +
      '},"done":{"kind":"acknowledged"}}]}]}';
    const bytes = new TextEncoder().encode(body);
    expect(bytes.byteLength).toBeLessThan(64 * 1024);
    const result = parseWalkthroughDeclaration('tour', bytes);
    expect(result.accepted).toBe(true);
    expect(result.definition?.chapters[0]?.entryStepId).toBe('one');
    expect(result.definition?.chapters[0]?.steps[0]?.support).toBe(
      'needs-newer',
    );
    expect(result.definition?.chapters[0]?.steps[0]?.target).toEqual({
      kind: 'future-deep-target',
      support: 'needs-newer',
    });
  });

  it('normalizes escaped surrogates in values and identity keys', () => {
    const result = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes('declarations/v1-escaped-surrogates.json'),
    );
    expect(result.accepted).toBe(true);
    expect(result.definition?.title).toBe(
      'Pair \u{1F600} lone \uFFFD literal \uFFFD end',
    );
    expect(
      result.definition?.chapters[0]?.steps[0]?.target.table,
    ).toBe('Caf\uFFFD Orders');
    expect(
      result.definition?.chapters[0]?.steps[1]?.target.parameters?.[0]?.value,
    ).toEqual({
      kind: 'literal',
      value: { kind: 'string', value: 'Pair \u{1F600} literal \uFFFD' },
    });

    const identity = parseWalkthroughDeclaration(
      'tour',
      readWalkthroughDeclarationBytes(
        'declarations/v1-escaped-surrogate-identity.json',
      ),
    );
    expect(identity.accepted).toBe(false);
    expect(identity.issues).toEqual([
      expect.objectContaining({
        code: WalkthroughIssueCode.invalidValue,
        path: '/id',
      }),
    ]);
  });

  it('returns the exact declaration path', () => {
    expect(walkthroughDeclarationPath('tour')).toBe(
      'walkthroughs/tour/walkthrough.json',
    );
  });
});
