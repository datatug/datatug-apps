/**
 * Read-only presentation of one admitted training Case.
 *
 * This module is pure: it reads the already admitted typed training package,
 * never a fixture buffer, a Work record or a native service. A requested Case is
 * untrusted navigation selection only; it must be declared by the admitted
 * package and bound by a declared step, and nothing here awards credit, executes
 * SQL, runs a Check or writes progress.
 */
import type {
  AdmittedTrainingPackage,
  NativeInputValue,
  NativeTypedValue,
  TrainingPackageAsset,
} from './walkthrough-package-contract';
import { goFloat } from './walkthrough-package-native';
import type { WalkthroughChapter } from './walkthrough-contract';
import { equalPackageReference } from './walkthrough-source';

export type WalkthroughCaseSelectionRefusalKind =
  | 'missing'
  | 'foreign'
  | 'unbound';

/** Why an untrusted `?case=` value was not opened. */
export interface WalkthroughCaseSelectionRefusal {
  readonly kind: WalkthroughCaseSelectionRefusalKind;
  readonly caseId: string;
}

export type WalkthroughCaseSelection =
  | { readonly kind: 'none' }
  | { readonly kind: 'admitted'; readonly caseId: string }
  | {
      readonly kind: 'refused';
      readonly refusal: WalkthroughCaseSelectionRefusal;
    };

export interface WalkthroughCaseContextValue {
  readonly name: string;
  readonly text: string;
  readonly type: string;
}

export interface WalkthroughCaseIncident {
  readonly id: string;
  readonly available: boolean;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly evidenceIds: readonly string[];
}

export interface WalkthroughCaseFinding {
  readonly id: string;
  readonly text: string;
  readonly status: string;
  readonly evidenceRefs: readonly string[];
}

export interface WalkthroughCaseTimelineEntry {
  readonly id: string;
  readonly at: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly type: string;
  readonly typeLabel: string;
  readonly refKind: string;
  readonly refId: string;
  readonly refLabel: string;
}

export interface WalkthroughCaseRecordColumn {
  readonly name: string;
  readonly type: string;
}

export interface WalkthroughCaseCell {
  readonly text: string;
  readonly type: string;
  readonly isNull: boolean;
}

export interface WalkthroughCaseLogEntry {
  readonly id: string;
  readonly at: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly kind: string;
  readonly message: string;
}

/**
 * One linked evidence asset, already projected by the real admitted codec. The
 * non-selected collections stay empty so a template never has to narrow a union.
 * `unavailable` is an honest absence: the view never reads an unrelated asset to
 * fill the gap and never fabricates a match.
 */
export interface WalkthroughCaseEvidence {
  readonly id: string;
  readonly kind: 'text' | 'records' | 'log' | 'unavailable';
  readonly label: string;
  readonly text: string;
  readonly columns: readonly WalkthroughCaseRecordColumn[];
  readonly rows: readonly (readonly WalkthroughCaseCell[])[];
  readonly log: readonly WalkthroughCaseLogEntry[];
  readonly unavailableReason: string;
}

export interface WalkthroughCaseView {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  readonly context: readonly WalkthroughCaseContextValue[];
  readonly incidents: readonly WalkthroughCaseIncident[];
  readonly findings: readonly WalkthroughCaseFinding[];
  readonly timeline: readonly WalkthroughCaseTimelineEntry[];
  readonly evidence: readonly WalkthroughCaseEvidence[];
  readonly hasLinkedContent: boolean;
}

/**
 * Binds an exact `?case=` value to the current declaration and admitted package.
 *
 * - `missing`: the admitted package declares no such Case.
 * - `foreign`: a different chapter of this walkthrough binds it.
 * - `unbound`: the package declares it but no declared step binds it.
 */
export function resolveWalkthroughCaseSelection(
  pkg: AdmittedTrainingPackage,
  chapters: readonly WalkthroughChapter[],
  chapterId: string,
  rawCaseId: string | null,
): WalkthroughCaseSelection {
  if (rawCaseId === null || rawCaseId === '') return { kind: 'none' };
  const declared = pkg.cases.some((item) => item.id === rawCaseId);
  if (!declared) {
    return {
      kind: 'refused',
      refusal: { kind: 'missing', caseId: rawCaseId },
    };
  }
  const chapter = chapters.find((item) => item.id === chapterId);
  if (chapter !== undefined && chapterBindsCase(chapter, pkg, rawCaseId)) {
    return { kind: 'admitted', caseId: rawCaseId };
  }
  const boundElsewhere = chapters.some(
    (item) =>
      item.id !== chapterId && chapterBindsCase(item, pkg, rawCaseId),
  );
  return {
    kind: 'refused',
    refusal: { kind: boundElsewhere ? 'foreign' : 'unbound', caseId: rawCaseId },
  };
}

/** Plain visitor words for one refused selection; never an admission code. */
export function walkthroughCaseRefusalMessage(
  refusal: WalkthroughCaseSelectionRefusal,
): string {
  switch (refusal.kind) {
    case 'missing':
      return 'This Case is not declared by the training package pinned to this chapter, so it was not opened.';
    case 'foreign':
      return 'This Case belongs to a different chapter of this walkthrough, so it was not opened here.';
    case 'unbound':
      return 'This Case is declared by the training package but no step in this walkthrough binds it, so it was not opened.';
  }
}

/**
 * Projects one admitted Case into the chapter view. Only Case-, Incident-,
 * Finding- and Case-timeline-linked evidence is resolved; query bodies, Check
 * definitions, challenge manifests and fixture binaries are never enumerated as
 * evidence merely because the package carries them.
 */
export function buildWalkthroughCaseView(
  pkg: AdmittedTrainingPackage,
  caseId: string,
): WalkthroughCaseView | undefined {
  const trainingCase = pkg.cases.find((item) => item.id === caseId);
  if (trainingCase === undefined) return undefined;
  const actors = new Map(
    pkg.fictionalActors.map((actor) => [actor.id, actor.name]),
  );
  const actorName = (actorId: string): string =>
    actors.get(actorId) ?? `Fictional actor ${actorId}`;
  const incidentById = new Map(
    pkg.incidents.map((incident) => [incident.id, incident]),
  );
  const incidents = trainingCase.incidentIds.map((id) => {
    const incident = incidentById.get(id);
    return incident === undefined
      ? {
          id,
          available: false,
          title: '',
          description: '',
          status: '',
          evidenceIds: [],
        }
      : {
          id,
          available: true,
          title: incident.title,
          description: incident.description,
          status: incident.status,
          evidenceIds: [...incident.evidenceIds],
        };
  });
  const findings = trainingCase.findings.map((finding) => ({
    id: finding.id,
    text: finding.text,
    status: finding.status,
    evidenceRefs: [...finding.evidenceRefs],
  }));
  const timeline = trainingCase.timeline.map((entry) => ({
    id: entry.id,
    at: entry.at,
    actorId: entry.actorId,
    actorName: actorName(entry.actorId),
    type: entry.type,
    typeLabel: timelineTypeLabel(entry.type),
    refKind: entry.ref.kind,
    refId: entry.ref.id,
    refLabel: timelineRefLabel(entry.ref.kind),
  }));
  const evidenceIds: string[] = [];
  const link = (id: string): void => {
    if (!evidenceIds.includes(id)) evidenceIds.push(id);
  };
  for (const id of trainingCase.evidenceIds) link(id);
  for (const incident of incidents) {
    for (const id of incident.evidenceIds) link(id);
  }
  for (const finding of findings) {
    for (const id of finding.evidenceRefs) link(id);
  }
  for (const entry of trainingCase.timeline) {
    if (entry.ref.kind === 'evidence') link(entry.ref.id);
  }
  const evidence = evidenceIds.map((id) =>
    evidenceFor(pkg.assets, id, actorName),
  );
  const context = [...trainingCase.context.entries()].map(([name, value]) => ({
    name,
    ...nativeInputValueProjection(value),
  }));
  return {
    id: trainingCase.id,
    title: trainingCase.title,
    status: trainingCase.status,
    context,
    incidents,
    findings,
    timeline,
    evidence,
    hasLinkedContent:
      context.length > 0 ||
      incidents.length > 0 ||
      findings.length > 0 ||
      timeline.length > 0 ||
      evidence.length > 0,
  };
}

/** The exact display spelling of one native typed scalar. */
export function typedValueText(value: NativeTypedValue): string {
  switch (value.type) {
    case 'null':
      return 'NULL';
    case 'boolean':
      return value.bool ? 'true' : 'false';
    case 'number':
      return goFloat(value.num);
    default:
      return value.str;
  }
}

/** The display spelling and declared type of one native input value. */
export function nativeInputValueProjection(value: NativeInputValue): {
  readonly text: string;
  readonly type: string;
} {
  if (value.scalar !== undefined) {
    return { text: typedValueText(value.scalar), type: value.scalar.type };
  }
  if (value.set !== undefined) {
    const type = value.set[0]?.type ?? 'unknown';
    return {
      text: value.set.map((item) => typedValueText(item)).join(', '),
      type: `${type} set`,
    };
  }
  if (value.range !== undefined) {
    return {
      text: `${typedValueText(value.range.start)} … ${typedValueText(
        value.range.end,
      )}`,
      type: `${value.range.start.type} range`,
    };
  }
  return { text: 'Unavailable', type: 'unknown' };
}

function chapterBindsCase(
  chapter: WalkthroughChapter,
  pkg: AdmittedTrainingPackage,
  caseId: string,
): boolean {
  return chapter.steps.some(
    (step) =>
      step.target.kind === 'training-case' &&
      step.target.manifestCaseId === caseId &&
      step.target.trainingPackage !== undefined &&
      equalPackageReference(step.target.trainingPackage, pkg.reference),
  );
}

function evidenceFor(
  assets: readonly TrainingPackageAsset[],
  id: string,
  actorName: (actorId: string) => string,
): WalkthroughCaseEvidence {
  const asset = assets.find((item) => item.id === id);
  if (asset === undefined) {
    return unavailableEvidence(
      id,
      'This linked evidence is not supplied by the admitted training package.',
    );
  }
  switch (asset.kind) {
    case 'evidence-text':
      return {
        ...emptyEvidence(id, 'text', 'Supplied fictional text evidence'),
        text: asset.text,
      };
    case 'evidence-records': {
      if (asset.records === undefined) {
        return unavailableEvidence(
          id,
          'This linked recordset could not be read as training evidence.',
        );
      }
      return {
        ...emptyEvidence(id, 'records', 'Supplied fictional recordset'),
        columns: asset.records.columns.map((column) => ({
          name: column.name,
          type: column.type,
        })),
        rows: asset.records.rows.map((row) =>
          row.map((cell) => ({
            text: typedValueText(cell),
            type: cell.type,
            isNull: cell.type === 'null',
          })),
        ),
      };
    }
    case 'evidence-log': {
      if (asset.log === undefined) {
        return unavailableEvidence(
          id,
          'This linked log could not be read as training evidence.',
        );
      }
      return {
        ...emptyEvidence(id, 'log', 'Supplied fictional log'),
        log: asset.log.map((entry) => ({
          id: entry.id,
          at: entry.at,
          actorId: entry.actorId,
          actorName: actorName(entry.actorId),
          kind: entry.kind,
          message: entry.message,
        })),
      };
    }
    default:
      return unavailableEvidence(
        id,
        'This linked item is not readable training evidence.',
      );
  }
}

function emptyEvidence(
  id: string,
  kind: WalkthroughCaseEvidence['kind'],
  label: string,
): WalkthroughCaseEvidence {
  return {
    id,
    kind,
    label,
    text: '',
    columns: [],
    rows: [],
    log: [],
    unavailableReason: '',
  };
}

function unavailableEvidence(
  id: string,
  reason: string,
): WalkthroughCaseEvidence {
  return {
    ...emptyEvidence(id, 'unavailable', 'Linked evidence unavailable'),
    unavailableReason: reason,
  };
}

function timelineTypeLabel(type: string): string {
  switch (type) {
    case 'evidence-revealed':
      return 'Evidence revealed';
    case 'finding-recorded':
      return 'Finding recorded';
    case 'check-observed':
      return 'Check observed';
    default:
      return type;
  }
}

function timelineRefLabel(kind: string): string {
  switch (kind) {
    case 'evidence':
      return 'Evidence';
    case 'finding':
      return 'Finding';
    case 'check':
      return 'Check';
    default:
      return 'Reference';
  }
}
