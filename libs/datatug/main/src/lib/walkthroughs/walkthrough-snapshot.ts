/**
 * Internal deep snapshots of contract-owned admission inputs.
 *
 * A parsed declaration, registry entry or envelope draft stays caller-owned and
 * mutable at runtime. Admission uses these helpers so an admitted output never
 * aliases caller structures. The opaque project identity value is deliberately
 * not copied: snapshotting it remains the trusted owner adapter's
 * responsibility.
 */
import type {
  WalkthroughAssetReference,
  WalkthroughChapter,
  WalkthroughCheckpointMapping,
  WalkthroughCondition,
  WalkthroughContentPin,
  WalkthroughExit,
  WalkthroughNamedValue,
  WalkthroughPackageReference,
  WalkthroughScalar,
  WalkthroughStep,
  WalkthroughTarget,
  WalkthroughTrainingDeclaration,
  WalkthroughValue,
} from './walkthrough-contract';

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Structural view of the opaque owner identity; the value itself stays owner-owned. */
export interface SnapshotProjectIdentity {
  readonly ownerOpaque: unknown;
}

/** Copies the opaque identity wrapper only. */
export function snapshotProjectIdentity(
  source: SnapshotProjectIdentity,
): SnapshotProjectIdentity {
  return { ownerOpaque: source.ownerOpaque };
}

export function snapshotAssetReference(
  source: WalkthroughAssetReference,
): WalkthroughAssetReference {
  return { path: source.path, sha256: source.sha256, bytes: source.bytes };
}

export function snapshotPackageReference(
  source: WalkthroughPackageReference,
): WalkthroughPackageReference {
  return {
    id: source.id,
    revision: source.revision,
    path: source.path,
    sha256: source.sha256,
    bytes: source.bytes,
  };
}

export function snapshotContentPin(
  source: WalkthroughContentPin,
): WalkthroughContentPin {
  return source.kind === 'git'
    ? { kind: 'git', commit: source.commit }
    : { kind: 'digest', sha256: source.sha256 };
}

export function snapshotTrainingDeclaration(
  source: WalkthroughTrainingDeclaration,
): WalkthroughTrainingDeclaration {
  return {
    schema: source.schema,
    id: source.id,
    version: source.version,
    title: source.title,
    summary: source.summary,
    trainingPackage: snapshotPackageReference(source.trainingPackage),
    narrative: snapshotAssetReference(source.narrative),
    chapters: source.chapters.map(snapshotChapter),
    finish: snapshotExit(source.finish),
    revision: source.revision,
  };
}

function snapshotChapter(source: WalkthroughChapter): WalkthroughChapter {
  const snapshot: Mutable<WalkthroughChapter> = {
    ...source,
    formerIds: [...source.formerIds],
    steps: source.steps.map(snapshotStep),
  };
  if (source.readiness !== undefined) {
    snapshot.readiness = snapshotCondition(source.readiness);
  }
  return snapshot;
}

function snapshotStep(source: WalkthroughStep): WalkthroughStep {
  return {
    ...source,
    modes: [...source.modes],
    target: snapshotTarget(source.target),
    done: snapshotCondition(source.done),
  };
}

function snapshotTarget(source: WalkthroughTarget): WalkthroughTarget {
  const snapshot: Mutable<WalkthroughTarget> = { ...source };
  if (source.key !== undefined) {
    snapshot.key = source.key.map(snapshotNamedValue);
  }
  if (source.parameters !== undefined) {
    snapshot.parameters = source.parameters.map(snapshotNamedValue);
  }
  if (source.filter !== undefined) {
    snapshot.filter = source.filter.map(snapshotNamedValue);
  }
  if (source.incident !== undefined) {
    snapshot.incident = snapshotValue(source.incident);
  }
  if (source.trainingPackage !== undefined) {
    snapshot.trainingPackage = snapshotPackageReference(source.trainingPackage);
  }
  return snapshot;
}

function snapshotCondition(source: WalkthroughCondition): WalkthroughCondition {
  const snapshot: Mutable<WalkthroughCondition> = { ...source };
  if (source.equals !== undefined) {
    snapshot.equals = snapshotScalar(source.equals);
  }
  if (source.checkpoints !== undefined) {
    snapshot.checkpoints = source.checkpoints.map(snapshotCheckpoint);
  }
  return snapshot;
}

function snapshotCheckpoint(
  source: WalkthroughCheckpointMapping,
): WalkthroughCheckpointMapping {
  return { id: source.id, completion: source.completion };
}

function snapshotExit(source: WalkthroughExit): WalkthroughExit {
  switch (source.kind) {
    case 'index':
      return { kind: 'index' };
    case 'chapter':
      return { kind: 'chapter', chapter: source.chapter };
    case 'walkthrough':
      return { kind: 'walkthrough', walkthrough: source.walkthrough };
    case 'target':
      return { kind: 'target', target: snapshotTarget(source.target) };
  }
}

function snapshotNamedValue(
  source: WalkthroughNamedValue,
): WalkthroughNamedValue {
  return { name: source.name, value: snapshotValue(source.value) };
}

function snapshotValue(source: WalkthroughValue): WalkthroughValue {
  return source.kind === 'captured'
    ? {
        kind: 'captured',
        capture: source.capture,
        default: snapshotScalar(source.default),
      }
    : { kind: 'literal', value: snapshotScalar(source.value) };
}

function snapshotScalar(source: WalkthroughScalar): WalkthroughScalar {
  switch (source.kind) {
    case 'null':
      return { kind: 'null' };
    case 'boolean':
      return { kind: 'boolean', value: source.value };
    case 'number':
      return { kind: 'number', lexeme: source.lexeme };
    case 'string':
      return { kind: 'string', value: source.value };
  }
}
