import { describe, expect, it } from 'vitest';
import type {
  WalkthroughChapter,
  WalkthroughContentPin,
  WalkthroughStep,
} from './walkthrough-contract';
import type { AdmittedTrainingPackage } from './walkthrough-package-contract';
import {
  admitCorpusPackage,
  type AdmittedCorpusPackage,
} from './walkthrough-training-case.spec-helper';
import {
  buildWalkthroughCaseView,
  nativeInputValueProjection,
  resolveWalkthroughCaseSelection,
  typedValueText,
  walkthroughCaseRefusalMessage,
} from './walkthrough-training-case';

const PROJECT = { ownerOpaque: 'case-spec-project' };
const CONTENT_PIN: WalkthroughContentPin = {
  kind: 'git',
  commit: 'a'.repeat(40),
};
const DECLARATION_SHA = 'b'.repeat(64);
const NARRATIVE_SHA = 'c'.repeat(64);

function admit(caseName: string): AdmittedCorpusPackage {
  return admitCorpusPackage(caseName, {
    project: PROJECT,
    contentPin: CONTENT_PIN,
    declarationSha256: DECLARATION_SHA,
    narrativeSha256: NARRATIVE_SHA,
  });
}

function caseStep(
  pkg: AdmittedTrainingPackage,
  caseId: string,
): WalkthroughStep {
  return {
    id: `open-${caseId}`,
    kind: 'standard',
    title: 'Open the Case',
    why: 'Inspect the supplied Case.',
    hint: '',
    modes: ['guided', 'explore'],
    target: {
      kind: 'training-case',
      support: 'supported',
      manifestCaseId: caseId,
      trainingPackage: pkg.reference,
    },
    done: { kind: 'acknowledged', support: 'supported' },
    capture: '',
    needs: '',
    support: 'supported',
  };
}

function chapter(
  id: string,
  pkg: AdmittedTrainingPackage,
  caseId?: string,
): WalkthroughChapter {
  return {
    id,
    formerIds: [],
    title: id,
    why: '',
    requires: 'anonymous',
    requiresReason: '',
    continuesFrom: '',
    steps: caseId === undefined ? [] : [caseStep(pkg, caseId)],
    entryStepId: caseId === undefined ? '' : `open-${caseId}`,
  };
}

const full = admit('full');
const minimal = admit('minimal');

describe('training Case selection', () => {
  it.each([
    { pkg: full.pkg, caseId: 'retry-case', title: 'Retry case' },
    { pkg: minimal.pkg, caseId: 'example-case', title: 'Example Case' },
  ])(
    'binds an arbitrary admitted package Case $caseId instead of a hardcoded fixture',
    ({ pkg, caseId, title }) => {
      const selection = resolveWalkthroughCaseSelection(
        pkg,
        [chapter('cases', pkg, caseId)],
        'cases',
        caseId,
      );
      expect(selection).toEqual({ kind: 'admitted', caseId });
      const view = buildWalkthroughCaseView(pkg, caseId);
      expect(view?.id).toBe(caseId);
      expect(view?.title).toBe(title);
    },
  );

  it('treats an absent query as no Case, without a refusal', () => {
    expect(
      resolveWalkthroughCaseSelection(
        full.pkg,
        [chapter('cases', full.pkg, 'retry-case')],
        'cases',
        null,
      ),
    ).toEqual({ kind: 'none' });
    expect(
      resolveWalkthroughCaseSelection(
        full.pkg,
        [chapter('cases', full.pkg, 'retry-case')],
        'cases',
        '',
      ),
    ).toEqual({ kind: 'none' });
  });

  it('fails a missing, foreign or unbound Case visibly instead of falling back', () => {
    const chapters = [
      chapter('intro', full.pkg),
      chapter('follow', full.pkg, 'retry-case'),
    ];
    expect(
      resolveWalkthroughCaseSelection(full.pkg, chapters, 'follow', 'ghost'),
    ).toEqual({
      kind: 'refused',
      refusal: { kind: 'missing', caseId: 'ghost' },
    });
    expect(
      resolveWalkthroughCaseSelection(full.pkg, chapters, 'intro', 'retry-case'),
    ).toEqual({
      kind: 'refused',
      refusal: { kind: 'foreign', caseId: 'retry-case' },
    });
    expect(
      resolveWalkthroughCaseSelection(
        full.pkg,
        [chapter('unbound', full.pkg)],
        'unbound',
        'retry-case',
      ),
    ).toEqual({
      kind: 'refused',
      refusal: { kind: 'unbound', caseId: 'retry-case' },
    });
    for (const kind of ['missing', 'foreign', 'unbound'] as const) {
      expect(
        walkthroughCaseRefusalMessage({ kind, caseId: 'retry-case' }),
      ).not.toContain('@');
    }
  });
});

describe('training Case projection', () => {
  it('shows the Case, Incident, supplied findings and timeline with actor names', () => {
    const view = buildWalkthroughCaseView(full.pkg, 'retry-case');
    expect(view).toBeDefined();
    if (view === undefined) return;
    expect(view.title).toBe('Retry case');
    expect(view.status).toBe('active');
    expect(view.context).toEqual([
      { name: 'status', text: 'pending', type: 'string' },
    ]);
    expect(view.incidents).toEqual([
      {
        id: 'retry-incident',
        available: true,
        title: 'Retry storm',
        description: 'Fictional retry storm.',
        status: 'investigating',
        evidenceIds: ['ops-log'],
      },
    ]);
    expect(view.findings).toEqual([
      {
        id: 'first-finding',
        text: 'Retries cluster by status.',
        status: 'hypothesis',
        evidenceRefs: ['orders-records', 'ops-log'],
      },
      {
        id: 'second-finding',
        text: 'Retry loop confirmed.',
        status: 'confirmed',
        evidenceRefs: [],
      },
    ]);
    expect(view.timeline.map((entry) => entry.actorName)).toEqual([
      'Guide',
      'Fictional analyst 😀',
      'Guide',
    ]);
    expect(view.timeline.map((entry) => entry.typeLabel)).toEqual([
      'Evidence revealed',
      'Finding recorded',
      'Check observed',
    ]);
    expect(view.timeline.map((entry) => entry.refLabel)).toEqual([
      'Evidence',
      'Finding',
      'Check',
    ]);
    expect(view.hasLinkedContent).toBe(true);
  });

  it('shows only Case-, Incident-, Finding- and timeline-linked evidence', () => {
    const view = buildWalkthroughCaseView(full.pkg, 'retry-case');
    expect(view).toBeDefined();
    if (view === undefined) return;
    expect(full.pkg.assets.map((asset) => asset.id)).toContain('retry-body');
    expect(full.pkg.assets.map((asset) => asset.id)).toContain(
      'retry-manifest',
    );
    expect(full.pkg.assets.map((asset) => asset.id)).toContain('retry-fixture');
    expect(view.evidence.map((evidence) => evidence.id)).toEqual([
      'narrative-text',
      'orders-records',
      'ops-log',
    ]);
    expect(view.evidence.map((evidence) => evidence.kind)).toEqual([
      'text',
      'records',
      'log',
    ]);
  });

  it('preserves exact integer lexemes, NULL, boolean meaning and timestamp labels', () => {
    const records = buildWalkthroughCaseView(full.pkg, 'retry-case')?.evidence.find(
      (evidence) => evidence.id === 'orders-records',
    );
    expect(records?.columns).toEqual([
      { name: 'order_id', type: 'integer' },
      { name: 'status', type: 'string' },
      { name: 'seen_at', type: 'datetime' },
      { name: 'note', type: 'null' },
    ]);
    expect(records?.rows).toEqual([
      [
        { text: '11045', type: 'integer', isNull: false },
        { text: 'pending', type: 'string', isNull: false },
        {
          text: '2026-01-02T03:04:05Z',
          type: 'datetime',
          isNull: false,
        },
        { text: 'NULL', type: 'null', isNull: true },
      ],
    ]);
    expect(typedValueText({ type: 'integer', str: '9007199254740993', num: 0, bool: false })).toBe(
      '9007199254740993',
    );
    expect(typedValueText({ type: 'boolean', str: '', num: 0, bool: true })).toBe(
      'true',
    );
    expect(typedValueText({ type: 'boolean', str: '', num: 0, bool: false })).toBe(
      'false',
    );
    expect(typedValueText({ type: 'null', str: '', num: 0, bool: false })).toBe(
      'NULL',
    );

    const log = buildWalkthroughCaseView(full.pkg, 'retry-case')?.evidence.find(
      (evidence) => evidence.id === 'ops-log',
    );
    expect(log?.log.map((entry) => entry.at)).toEqual([
      '2026-01-02T03:04:05Z',
      '2026-01-02T03:05:05Z',
    ]);
    expect(log?.log.map((entry) => entry.actorName)).toEqual([
      'Guide',
      'Fictional analyst 😀',
    ]);
  });

  it('renders missing and non-evidence links as unavailable, never as a fabricated match', () => {
    const corrupted: AdmittedTrainingPackage = {
      ...full.pkg,
      cases: full.pkg.cases.map((item) =>
        item.id === 'retry-case'
          ? {
              ...item,
              evidenceIds: [
                ...item.evidenceIds,
                'ghost-evidence',
                // A real package asset, but not an evidence kind: it must never
                // become readable evidence through a link.
                'retry-body',
              ],
            }
          : item,
      ),
    };
    const view = buildWalkthroughCaseView(corrupted, 'retry-case');
    expect(view).toBeDefined();
    if (view === undefined) return;
    const ghost = view.evidence.find(
      (evidence) => evidence.id === 'ghost-evidence',
    );
    expect(ghost).toMatchObject({
      kind: 'unavailable',
      label: 'Linked evidence unavailable',
    });
    expect(ghost?.text).toBe('');
    expect(ghost?.unavailableReason).toContain('not supplied');

    const sqlBody = view.evidence.find(
      (evidence) => evidence.id === 'retry-body',
    );
    expect(sqlBody).toMatchObject({
      kind: 'unavailable',
      label: 'Linked evidence unavailable',
    });
    expect(sqlBody?.text).toBe('');
    expect(sqlBody?.unavailableReason).toContain(
      'not readable training evidence',
    );
  });

  it('projects a typed input set and range without losing the declared type', () => {
    expect(
      nativeInputValueProjection({
        set: [
          { type: 'integer', str: '1', num: 1, bool: false },
          { type: 'integer', str: '2', num: 2, bool: false },
        ],
      }),
    ).toEqual({ text: '1, 2', type: 'integer set' });
    expect(
      nativeInputValueProjection({
        range: {
          type: 'range',
          start: { type: 'date', str: '2026-01-01', num: 0, bool: false },
          end: { type: 'date', str: '2026-01-31', num: 0, bool: false },
        },
      }),
    ).toEqual({ text: '2026-01-01 … 2026-01-31', type: 'date range' });
  });
});
