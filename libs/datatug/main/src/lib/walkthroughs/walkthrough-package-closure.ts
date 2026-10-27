/**
 * Package-local source+path identity, budgets, reference closure, defensive
 * snapshot, trusted ports and the deterministic conformance projection.
 *
 * Authority: Core `pkg/walkthrough/training_package_closure.go` at
 * `3c9740899ab7d721ddb569c5173e3d9bba1be8e8`. This module never executes SQL, a
 * Check, a Watch or a challenge, and never returns an executable capability.
 */
import type {
  ChallengeManifest,
  ChallengeOracle,
  ChallengeStructuredAnswer,
  ChallengeValidator,
} from '../challenges/challenge-contract';
import type { TypedValue as SemantictTypedValue } from '@sneat/datatug-semantic';
import { WalkthroughIssueCode } from './walkthrough-error';
import type {
  WalkthroughPackageInventory,
} from './walkthrough-source';
import type {
  WalkthroughAssetReference,
  WalkthroughPackageReference,
} from './walkthrough-contract';
import type {
  WalkthroughNarrativeInventory,
  WalkthroughOwnerBindingKey,
  WalkthroughPackageAssetBinding,
} from './walkthrough-closure';
import {
  EVIDENCE_KINDS,
  PACKAGE_CODEC_KINDS,
  PackageChecker,
  integerAsInt,
  itoa,
  jsonPointerChild,
  jsonPointerIndex,
  type AdmittedTrainingPackage,
  type AdmittedTrainingPackageBinding,
  type TrainingAssetContribution,
  type TrainingPackageAsset,
  type TrainingParameterDefault,
  type TrainingQueryRecord,
} from './walkthrough-package-contract';
import {
  formatRfc3339Nano,
  validFindingFields,
  validHydratedQuery,
  validateNativeCatalog,
  validNativeInputs,
  type HydratedQuery,
  type HydratedQueryParameter,
  type NativeCheck,
  type NativeInputValue,
  type NativeTypedValue,
  type NativeValidator,
} from './walkthrough-package-native';
import { sha256Hex } from './walkthrough-digest';

/** One unique canonical source+path declaration. */
export interface TrainingPathPin {
  readonly path: string;
  text: boolean;
  fixture: boolean;
  textIndex: number;
  fixtureIndex: number;
  readonly sha256: string;
  readonly bytes: string;
  readonly assetIds: string[];
}

/** Logical quota memberships of one physical entry. */
export function pathPinClass(pin: TrainingPathPin): string {
  if (pin.text && pin.fixture) return 'text+binary';
  if (pin.fixture) return 'binary';
  return 'text';
}

/**
 * Core `packagePaths`: rejects self-reference and conflicting pins, and returns
 * the unique canonical source+path set. Aliases sharing one path may use
 * different codecs as long as every alias independently validates.
 */
export function packagePaths(
  checker: PackageChecker,
  assets: readonly TrainingPackageAsset[],
  reference: WalkthroughPackageReference,
): Map<string, TrainingPathPin> {
  const paths = new Map<string, TrainingPathPin>();
  assets.forEach((asset, index) => {
    const path = jsonPointerIndex('/assets', index);
    if (asset.reference.path === reference.path) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'path'),
        'the package index is not one of its own assets',
      );
      return;
    }
    const existing = paths.get(asset.reference.path);
    if (existing === undefined) {
      paths.set(asset.reference.path, {
        path: asset.reference.path,
        text: false,
        fixture: false,
        textIndex: -1,
        fixtureIndex: -1,
        sha256: asset.reference.sha256,
        bytes: asset.reference.bytes,
        assetIds: [asset.id],
      });
    } else {
      if (existing.sha256 !== asset.reference.sha256) {
        checker.report(
          WalkthroughIssueCode.mismatch,
          jsonPointerChild(path, 'sha256'),
          'conflicting pins for the same canonical source+path',
        );
        return;
      }
      if (existing.bytes !== asset.reference.bytes) {
        checker.report(
          WalkthroughIssueCode.mismatch,
          jsonPointerChild(path, 'bytes'),
          'conflicting byte lengths for the same canonical source+path',
        );
        return;
      }
      existing.assetIds.push(asset.id);
    }
    const pin = paths.get(asset.reference.path);
    if (pin === undefined) return;
    if (PACKAGE_CODEC_KINDS.get(asset.kind) === 'binary') {
      pin.fixture = true;
      if (pin.fixtureIndex < 0) pin.fixtureIndex = index;
      return;
    }
    pin.text = true;
    if (pin.textIndex < 0) pin.textIndex = index;
  });
  return paths;
}

/** Preflight every declared text and binary pin before any child byte is used. */
export function packageBudgets(
  checker: PackageChecker,
  assets: readonly TrainingPackageAsset[],
  paths: ReadonlyMap<string, TrainingPathPin>,
): { readonly textBytes: string; readonly binaryBytes: string; readonly contributions: readonly TrainingAssetContribution[] } | undefined {
  const seen = new Set<string>();
  let textTotal = 0;
  let binaryTotal = 0;
  for (const asset of assets) {
    if (seen.has(asset.reference.path)) continue;
    seen.add(asset.reference.path);
    const pin = paths.get(asset.reference.path);
    if (pin === undefined) continue;
    if (pin.text) {
      const bytes = integerAsInt(pin.bytes, 64 << 10);
      if (!bytes.ok) {
        checker.report(
          WalkthroughIssueCode.tooLong,
          jsonPointerChild(jsonPointerIndex('/assets', pin.textIndex), 'bytes'),
          'a text asset may be at most 64 KiB',
        );
      } else {
        textTotal += bytes.value;
      }
    }
    if (pin.fixture) {
      const bytes = integerAsInt(pin.bytes, 10 << 20);
      if (!bytes.ok) {
        checker.report(
          WalkthroughIssueCode.tooLong,
          jsonPointerChild(jsonPointerIndex('/assets', pin.fixtureIndex), 'bytes'),
          'a challenge fixture may be at most 10 MiB',
        );
      } else {
        binaryTotal += bytes.value;
      }
    }
  }
  if (textTotal > 6 << 20) {
    checker.report(
      WalkthroughIssueCode.tooLarge,
      '',
      'package-contributed text exceeds 6 MiB',
    );
  }
  if (binaryTotal > 64 << 20) {
    checker.report(
      WalkthroughIssueCode.tooLarge,
      '',
      'unique binary assets exceed 64 MiB',
    );
  }
  if (checker.issues.length > 0) return undefined;
  const contributions: TrainingAssetContribution[] = [];
  const contributed = new Set<string>();
  for (const asset of assets) {
    if (contributed.has(asset.reference.path)) continue;
    contributed.add(asset.reference.path);
    const pin = paths.get(asset.reference.path);
    if (pin === undefined) continue;
    contributions.push({
      path: pin.path,
      sha256: pin.sha256,
      class: pathPinClass(pin),
      bytes: pin.bytes,
      assetIds: [...pin.assetIds],
    });
  }
  return {
    textBytes: itoa(textTotal),
    binaryBytes: itoa(binaryTotal),
    contributions,
  };
}

/** Resolve and verify every supplied child before any codec parse. */
export function packageAssetBytes(
  checker: PackageChecker,
  assets: readonly TrainingPackageAsset[],
  paths: ReadonlyMap<string, TrainingPathPin>,
  supplied: readonly { readonly path: string; readonly bytes: Uint8Array }[],
): Map<string, Uint8Array> | undefined {
  const byPath = new Map<string, Uint8Array>();
  for (const asset of supplied) {
    if (byPath.has(asset.path)) {
      checker.report(
        WalkthroughIssueCode.mismatch,
        '/assets',
        `asset ${asset.path} was supplied more than once`,
      );
      return undefined;
    }
    byPath.set(asset.path, asset.bytes);
  }
  for (const asset of assets) {
    const pin = paths.get(asset.reference.path);
    if (pin === undefined || pin.assetIds[0] !== asset.id) continue;
    const data = byPath.get(asset.reference.path);
    if (data === undefined) {
      checker.report(
        'missing_asset',
        '/assets',
        `declared asset ${asset.reference.path} bytes were not supplied`,
      );
      return undefined;
    }
    const reference: WalkthroughAssetReference = {
      path: pin.path,
      sha256: pin.sha256,
      bytes: pin.bytes,
    };
    const issue = verifyBytes(reference, data);
    if (issue !== undefined) {
      checker.report(issue.code, '/assets', issue.message);
      return undefined;
    }
  }
  for (const asset of supplied) {
    if (!paths.has(asset.path)) {
      checker.report(
        WalkthroughIssueCode.mismatch,
        '/assets',
        `supplied asset ${asset.path} is not declared by the package`,
      );
      return undefined;
    }
  }
  return byPath;
}

function verifyBytes(
  reference: WalkthroughAssetReference,
  bytes: Uint8Array,
): { readonly code: WalkthroughIssueCode; readonly message: string } | undefined {
  if (String(bytes.byteLength) !== reference.bytes) {
    return {
      code: WalkthroughIssueCode.byteCountMismatch,
      message: `asset ${reference.path} byte length does not match its pin`,
    };
  }
  if (sha256Hex(bytes) !== reference.sha256) {
    return {
      code: WalkthroughIssueCode.digestMismatch,
      message: `asset ${reference.path} SHA-256 does not match its pin`,
    };
  }
  return undefined;
}

/** The mutable package view the closure walks. */
export interface TrainingPackageClosureView {
  readonly reference: WalkthroughPackageReference;
  readonly binding: AdmittedTrainingPackageBinding;
  readonly schema: string;
  readonly id: string;
  readonly revision: string;
  readonly assets: readonly TrainingPackageAsset[];
  readonly fictionalActors: readonly { readonly id: string; readonly name: string }[];
  readonly sources: readonly { readonly id: string; readonly fixtureAssetId: string }[];
  readonly cases: readonly import('./walkthrough-package-contract').TrainingCase[];
  readonly incidents: readonly import('./walkthrough-package-contract').TrainingIncident[];
  readonly checks: readonly import('./walkthrough-package-contract').TrainingCheckRecord[];
  readonly queries: readonly TrainingQueryRecord[];
  readonly challenges: readonly import('./walkthrough-package-contract').TrainingChallengeRecord[];
  readonly proposals: readonly import('./walkthrough-package-contract').TrainingProposal[];
  readonly presentationTargets: readonly import('./walkthrough-package-contract').TrainingPresentationTarget[];
  readonly textBytes: string;
  readonly binaryBytes: string;
  readonly contributions: readonly TrainingAssetContribution[];
}

/**
 * Core `closeTrainingPackage`: native validation, local reference closure and
 * budget accounting. Nothing is executed.
 */
export function closeTrainingPackage(
  checker: PackageChecker,
  pkg: TrainingPackageClosureView,
  bytesByPath: ReadonlyMap<string, Uint8Array>,
): readonly TrainingQueryRecord[] {
  const assetsById = new Map<string, TrainingPackageAsset>();
  const evidence = new Set<string>();
  const actors = new Set<string>();
  const sources = new Set<string>();
  const cases = new Set<string>();
  const incidents = new Set<string>();
  const checks = new Set<string>();
  const queries = new Set<string>();
  const proposals = new Set<string>();
  const targets = new Set<string>();
  const nativeChecks = new Map<string, NativeCheck>();

  for (const asset of pkg.assets) {
    assetsById.set(asset.id, asset);
    if (EVIDENCE_KINDS.has(asset.kind)) evidence.add(asset.id);
  }
  for (const actor of pkg.fictionalActors) actors.add(actor.id);
  for (const source of pkg.sources) sources.add(source.id);
  for (const incident of pkg.incidents) incidents.add(incident.id);
  for (const check of pkg.checks) checks.add(check.id);
  for (const query of pkg.queries) queries.add(query.id);
  for (const proposal of pkg.proposals) proposals.add(proposal.id);
  for (const target of pkg.presentationTargets) targets.add(target.id);
  for (const trainingCase of pkg.cases) cases.add(trainingCase.id);

  const context = {
    checker,
    assetsById,
    evidence,
    actors,
    sources,
    cases,
    incidents,
    checks,
    queries,
    proposals,
    targets,
    nativeChecks,
    bytesByPath,
  };

  closeSources(context, pkg);
  closeCheckActors(context, pkg);
  closeChecks(context, pkg);
  if (checker.issues.length > 0) return pkg.queries;
  closeCheckDefinitions(context, pkg);
  if (checker.issues.length > 0) return pkg.queries;
  const closedQueries = closeQueries(context, pkg);
  closeUnboundDefinitions(context, pkg);
  closeWatches(context, pkg);
  closeChallenges(context, pkg);
  closeProposals(context, pkg);
  closeCases(context, pkg);
  closeIncidents(context, pkg);
  closePresentationTargets(context, pkg);
  return closedQueries;
}

interface ClosureContext {
  readonly checker: PackageChecker;
  readonly assetsById: ReadonlyMap<string, TrainingPackageAsset>;
  readonly evidence: ReadonlySet<string>;
  readonly actors: ReadonlySet<string>;
  readonly sources: ReadonlySet<string>;
  readonly cases: ReadonlySet<string>;
  readonly incidents: ReadonlySet<string>;
  readonly checks: ReadonlySet<string>;
  readonly queries: ReadonlySet<string>;
  readonly proposals: ReadonlySet<string>;
  readonly targets: ReadonlySet<string>;
  readonly nativeChecks: Map<string, NativeCheck>;
  readonly bytesByPath: ReadonlyMap<string, Uint8Array>;
}

/** An unused source still has to resolve a challenge fixture. */
function closeSources(context: ClosureContext, pkg: TrainingPackageClosureView): void {
  pkg.sources.forEach((source, index) => {
    const asset = context.assetsById.get(source.fixtureAssetId);
    if (
      asset === undefined ||
      asset.kind !== 'challenge-fixture' ||
      !asset.binary
    ) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(
          jsonPointerIndex('/sources', index),
          'fixtureAssetId',
        ),
        'fixtureAssetId must resolve a challenge-fixture asset',
      );
    }
  });
}

function closeCheckActors(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.assets.forEach((asset, index) => {
    if (asset.kind !== 'check-definition' || asset.check === undefined) return;
    if (!context.actors.has(asset.check.updatedBy)) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerIndex('/assets', index),
        'updatedBy must be a declared fictional actor',
      );
    }
  });
}

function closeChecks(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.checks.forEach((record, index) => {
    const path = jsonPointerIndex('/checks', index);
    const asset = context.assetsById.get(record.definitionAssetId);
    if (
      asset === undefined ||
      asset.kind !== 'check-definition' ||
      asset.check === undefined
    ) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'definitionAssetId'),
        'definitionAssetId must resolve a check-definition asset',
      );
      return;
    }
    if (asset.check.id !== record.id) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'id'),
        'the loaded native Check id must equal the inventory id',
      );
      return;
    }
    context.nativeChecks.set(record.id, asset.check);
  });
  if (context.checker.issues.length > 0) return;
  pkg.checks.forEach((record, index) => {
    const check = context.nativeChecks.get(record.id);
    if (check === undefined) return;
    for (const step of check.steps) {
      if (step.kind === 'query' && !context.queries.has(step.queryId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerIndex('/checks', index),
          'a Check query step must resolve a declared package query',
        );
      }
    }
  });
  if (context.checker.issues.length > 0) return;
  const verdict = validateNativeCatalog(context.nativeChecks);
  if (verdict !== 'ok') {
    context.checker.report(
      verdict === 'not_found'
        ? WalkthroughIssueCode.invalidReference
        : WalkthroughIssueCode.invalidValue,
      '/checks',
      'native catalog graph validation refused the package Checks',
    );
  }
}

/**
 * Core `closeCheckDefinitions`: every check-definition asset no `checks[]`
 * record binds is still a native Check the package admits, so it satisfies the
 * same semantics and package-local closure. An unused definition's native id is
 * not an inventory identity: a duplicate is validated under a private graph
 * alias that is never stored, projected or granted inventory authority.
 */
function closeCheckDefinitions(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  const bound = new Set(pkg.checks.map((record) => record.definitionAssetId));
  pkg.assets.forEach((asset, index) => {
    if (
      asset.kind !== 'check-definition' ||
      asset.check === undefined ||
      bound.has(asset.id)
    ) {
      return;
    }
    const check = asset.check;
    const path = jsonPointerIndex('/assets', index);
    let unresolved = false;
    for (const step of check.steps) {
      if (step.kind === 'query') {
        if (!context.queries.has(step.queryId)) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            path,
            'a Check query step must resolve a declared package query',
          );
          unresolved = true;
        }
      } else if (step.kind === 'check') {
        if (!context.checks.has(step.checkId)) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            path,
            'a Check dependency must resolve a declared package Check',
          );
          unresolved = true;
        }
      }
    }
    if (unresolved) return;
    const graph = new Map(context.nativeChecks);
    let unused = check;
    if (graph.has(check.id)) {
      unused = { ...check, id: unusedCheckGraphId(graph) };
    }
    graph.set(unused.id, unused);
    const verdict = validateNativeCatalog(graph);
    if (verdict !== 'ok') {
      context.checker.report(
        verdict === 'not_found'
          ? WalkthroughIssueCode.invalidReference
          : WalkthroughIssueCode.invalidValue,
        path,
        'native catalog graph validation refused an unused Check definition',
      );
    }
  });
}

function unusedCheckGraphId(graph: ReadonlyMap<string, NativeCheck>): string {
  for (let suffix = 0; ; suffix += 1) {
    const candidate =
      suffix === 0 ? 'package-unused-check' : `package-unused-check-${suffix}`;
    if (!graph.has(candidate)) return candidate;
  }
}

/**
 * Core `closeUnboundDefinitions`: a query-metadata asset is only meaningful as
 * the metadata of one declared query, and a manifest's fixture suite can only
 * be proved through a declared challenge's fixture bindings.
 */
function closeUnboundDefinitions(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  const metadataBound = new Set(pkg.queries.map((record) => record.metadataAssetId));
  const manifestBound = new Set(pkg.challenges.map((record) => record.manifestAssetId));
  pkg.assets.forEach((asset, index) => {
    const path = jsonPointerIndex('/assets', index);
    if (asset.kind === 'query-metadata') {
      if (asset.metadata !== undefined && !metadataBound.has(asset.id)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          path,
          'a query-metadata asset must be bound by a declared query record',
        );
      }
    } else if (asset.kind === 'challenge-manifest') {
      if (asset.manifest !== undefined && !manifestBound.has(asset.id)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          path,
          'a challenge-manifest asset must be bound by a declared challenge record',
        );
      }
    }
  });
}

/** Hydration: the separately pinned metadata and body become one native query. */
function hydrateQuery(
  metadata: { readonly id: string; readonly title: string; readonly connectionId: string; readonly parameters: readonly import('./walkthrough-package-contract').TrainingParameter[] },
  body: string,
): HydratedQuery {
  const parameters: HydratedQueryParameter[] = metadata.parameters.map(
    (parameter) => ({
      id: parameter.id,
      type: parameter.type,
      title: parameter.title ?? '',
      isRequired: parameter.isRequired === true,
      ...(parameter.defaultValue === undefined
        ? {}
        : { defaultValue: hydratedDefault(parameter.defaultValue) }),
    }),
  );
  return {
    id: metadata.id,
    title: metadata.title,
    text: body,
    connectionId: metadata.connectionId,
    parameters,
  };
}

function hydratedDefault(
  value: TrainingParameterDefault,
): NonNullable<HydratedQueryParameter['defaultValue']> {
  switch (value.kind) {
    case 'string':
      return { kind: 'string', text: value.text };
    case 'boolean':
      return { kind: 'boolean', value: value.bool };
    case 'integer':
      return { kind: 'integer', lexeme: value.number };
    default:
      return { kind: 'number', value: value.float };
  }
}

function closeQueries(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): readonly TrainingQueryRecord[] {
  return pkg.queries.map((record, index) => {
    const path = jsonPointerIndex('/queries', index);
    const metadataAsset = context.assetsById.get(record.metadataAssetId);
    if (
      metadataAsset === undefined ||
      metadataAsset.kind !== 'query-metadata' ||
      metadataAsset.metadata === undefined
    ) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'metadataAssetId'),
        'metadataAssetId must resolve a query-metadata asset',
      );
      return record;
    }
    const bodyAsset = context.assetsById.get(record.bodyAssetId);
    if (
      bodyAsset === undefined ||
      bodyAsset.kind !== 'query-body-sql' ||
      bodyAsset.text === ''
    ) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'bodyAssetId'),
        'bodyAssetId must resolve a nonempty query-body-sql asset',
      );
      return record;
    }
    if (!context.sources.has(record.sourceId)) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'sourceId'),
        'sourceId must resolve a declared fixture source',
      );
      return record;
    }
    if (metadataAsset.metadata.id !== record.id) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'metadataAssetId'),
        'the metadata id must equal the inventory query id',
      );
      return record;
    }
    if (metadataAsset.metadata.connectionId !== record.sourceId) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'sourceId'),
        'the metadata connectionId must equal the query sourceId',
      );
      return record;
    }
    const hydrated = hydrateQuery(metadataAsset.metadata, bodyAsset.text);
    if (!validHydratedQuery(hydrated)) {
      context.checker.report(
        WalkthroughIssueCode.invalidValue,
        path,
        'native QueryDef validation refused the hydrated query',
      );
    }
    return { ...record, hydrated };
  });
}

function closeWatches(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.assets.forEach((asset, index) => {
    if (asset.kind !== 'watch-recommendation' || asset.watch === undefined) {
      return;
    }
    const path = jsonPointerIndex('/assets', index);
    const check = context.nativeChecks.get(asset.watch.checkId);
    if (check === undefined) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'checkId'),
        'checkId must resolve a declared package Check',
      );
      return;
    }
    if (asset.watch.checkVersion !== check.version) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'checkVersion'),
        'checkVersion must equal the native Check version',
      );
      return;
    }
    if (!validNativeInputs(check.inputs, asset.watch.inputs)) {
      context.checker.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'inputs'),
        'native input validation refused the Watch recommendation inputs',
      );
    }
  });
}

function closeChallenges(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.challenges.forEach((record, index) => {
    const path = jsonPointerIndex('/challenges', index);
    const asset = context.assetsById.get(record.manifestAssetId);
    if (
      asset === undefined ||
      asset.kind !== 'challenge-manifest' ||
      asset.manifest === undefined
    ) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'manifestAssetId'),
        'manifestAssetId must resolve a challenge-manifest asset',
      );
      return;
    }
    const manifest = asset.manifest;
    if (manifest.challengeId !== record.id) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'id'),
        'the manifest challengeId must equal the inventory id',
      );
      return;
    }
    if (record.revision !== String(manifest.revision)) {
      context.checker.report(
        WalkthroughIssueCode.mismatch,
        jsonPointerChild(path, 'revision'),
        'the manifest revision must equal the inventory revision',
      );
      return;
    }
    closeManifestQueries(context, path, manifest);
    // Core skips the remaining challenge closure while any issue is pending, so
    // a sibling refusal suppresses fixture verification for this record too.
    if (context.checker.issues.length > 0) return;
    const fixtures = new Map<string, Uint8Array>();
    record.fixtures.forEach((binding, fixtureIndex) => {
      const fixturePath = jsonPointerIndex(
        jsonPointerChild(path, 'fixtures'),
        fixtureIndex,
      );
      const fixtureAsset = context.assetsById.get(binding.assetId);
      if (fixtureAsset === undefined || !fixtureAsset.binary) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(fixturePath, 'assetId'),
          'a challenge fixture must resolve a challenge-fixture asset',
        );
        return;
      }
      const data = context.bytesByPath.get(fixtureAsset.reference.path);
      fixtures.set(binding.fixtureId, data ?? new Uint8Array());
    });
    if (context.checker.issues.length > 0) return;
    const verdict = openManifestFixtures(manifest, fixtures);
    if (verdict !== undefined) {
      context.checker.report(verdict, path, 'native challenge validation refused the manifest');
    }
  });
}

/**
 * A manifest's own saved-query references: a check-definition part names the
 * package queries a learner may select, and the reference answer selects one of
 * those same ids (native validation already requires that).
 */
function closeManifestQueries(
  context: ClosureContext,
  path: string,
  manifest: ChallengeManifest,
): void {
  manifest.parts.forEach((part, partIndex) => {
    if (part.checkDefinition === undefined) return;
    const partPath = jsonPointerIndex(jsonPointerChild(path, 'parts'), partIndex);
    part.checkDefinition.queryIds.forEach((queryId, queryIndex) => {
      if (!context.queries.has(queryId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerIndex(
            jsonPointerChild(jsonPointerChild(partPath, 'checkDefinition'), 'queryIds'),
            queryIndex,
          ),
          'a manifest saved-query reference must resolve a declared package query',
        );
      }
    });
  });
}

/**
 * Core `challenge.Open` fixture verification, without retaining bytes: unknown
 * supplied ids, missing pinned ids, byte-length and SHA-256 equality.
 */
export function openManifestFixtures(
  manifest: ChallengeManifest,
  fixtures: ReadonlyMap<string, Uint8Array>,
): WalkthroughIssueCode | undefined {
  const pinned = new Map(
    manifest.fixtureSuite.fixtures.map((fixture) => [fixture.id, fixture]),
  );
  for (const id of fixtures.keys()) {
    if (!pinned.has(id)) return WalkthroughIssueCode.invalidReference;
  }
  for (const fixture of manifest.fixtureSuite.fixtures) {
    const data = fixtures.get(fixture.id);
    if (data === undefined) return WalkthroughIssueCode.invalidReference;
    if (data.byteLength !== fixture.bytes) {
      return WalkthroughIssueCode.mismatch;
    }
    if (sha256Hex(data) !== fixture.sha256) {
      return WalkthroughIssueCode.mismatch;
    }
  }
  return undefined;
}

function closeProposals(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.proposals.forEach((proposal, index) => {
    const path = jsonPointerIndex('/proposals', index);
    switch (proposal.kind) {
      case 'query':
        if (!context.queries.has(proposal.definitionId)) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(path, 'definitionId'),
            'a query proposal must resolve a declared package query',
          );
        }
        break;
      case 'check':
        if (!context.checks.has(proposal.definitionId)) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(path, 'definitionId'),
            'a check proposal must resolve a declared package Check',
          );
        }
        break;
      case 'watch': {
        const asset = context.assetsById.get(proposal.definitionId);
        if (
          asset === undefined ||
          asset.kind !== 'watch-recommendation' ||
          asset.watch === undefined
        ) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(path, 'definitionId'),
            'a watch proposal must resolve a watch-recommendation asset',
          );
        }
        break;
      }
      default:
        break;
    }
    for (const evidenceId of proposal.evidenceIds) {
      if (!context.evidence.has(evidenceId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(path, 'evidenceIds'),
          'every proposal evidence id must resolve a package evidence asset',
        );
      }
    }
  });
}

function closeCases(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.cases.forEach((trainingCase, index) => {
    const path = jsonPointerIndex('/cases', index);
    for (const incidentId of trainingCase.incidentIds) {
      if (!context.incidents.has(incidentId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(path, 'incidentIds'),
          'every incident id must resolve a package incident',
        );
      }
    }
    for (const evidenceId of trainingCase.evidenceIds) {
      if (!context.evidence.has(evidenceId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(path, 'evidenceIds'),
          'every evidence id must resolve a package evidence asset',
        );
      }
    }
    const localFindings = new Set<string>();
    trainingCase.findings.forEach((finding, findingIndex) => {
      const findingPath = jsonPointerIndex(
        jsonPointerChild(path, 'findings'),
        findingIndex,
      );
      localFindings.add(finding.id);
      if (
        !validFindingFields({
          id: finding.id,
          text: finding.text,
          status: finding.status,
          evidenceRefs: finding.evidenceRefs,
        })
      ) {
        context.checker.report(
          WalkthroughIssueCode.invalidValue,
          findingPath,
          'native Finding field validation refused the record',
        );
      }
      for (const evidenceId of finding.evidenceRefs) {
        if (!context.evidence.has(evidenceId)) {
          context.checker.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(findingPath, 'evidenceRefs'),
            'every Finding evidence reference must resolve a package evidence asset',
          );
        }
      }
    });
    trainingCase.timeline.forEach((entry, entryIndex) => {
      const entryPath = jsonPointerIndex(
        jsonPointerChild(path, 'timeline'),
        entryIndex,
      );
      if (!context.actors.has(entry.actorId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(entryPath, 'actorId'),
          'actorId must resolve a declared fictional actor',
        );
      }
      switch (entry.ref.kind) {
        case 'finding':
          if (!localFindings.has(entry.ref.id)) {
            context.checker.report(
              WalkthroughIssueCode.invalidReference,
              jsonPointerChild(jsonPointerChild(entryPath, 'ref'), 'id'),
              'a finding timeline reference must resolve a Case-local finding',
            );
          }
          break;
        case 'evidence':
          if (!context.evidence.has(entry.ref.id)) {
            context.checker.report(
              WalkthroughIssueCode.invalidReference,
              jsonPointerChild(jsonPointerChild(entryPath, 'ref'), 'id'),
              'an evidence timeline reference must resolve a package evidence asset',
            );
          }
          break;
        case 'check':
          if (!context.checks.has(entry.ref.id)) {
            context.checker.report(
              WalkthroughIssueCode.invalidReference,
              jsonPointerChild(jsonPointerChild(entryPath, 'ref'), 'id'),
              'a check timeline reference must resolve a package Check',
            );
          }
          break;
        default:
          break;
      }
    });
  });
}

function closeIncidents(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.incidents.forEach((incident, index) => {
    const path = jsonPointerIndex('/incidents', index);
    for (const evidenceId of incident.evidenceIds) {
      if (!context.evidence.has(evidenceId)) {
        context.checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(path, 'evidenceIds'),
          'every incident evidence id must resolve a package evidence asset',
        );
      }
    }
  });
}

function closePresentationTargets(
  context: ClosureContext,
  pkg: TrainingPackageClosureView,
): void {
  pkg.presentationTargets.forEach((target, index) => {
    const path = jsonPointerIndex('/presentationTargets', index);
    let resolved = false;
    switch (target.kind) {
      case 'case':
        resolved = context.cases.has(target.refId);
        break;
      case 'incident':
        resolved = context.incidents.has(target.refId);
        break;
      case 'evidence':
        resolved = context.evidence.has(target.refId);
        break;
      case 'check':
        resolved = context.checks.has(target.refId);
        break;
      case 'proposal':
        resolved = context.proposals.has(target.refId);
        break;
      default:
        break;
    }
    if (!resolved) {
      context.checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(path, 'refId'),
        'refId must resolve the inventory of the declared kind',
      );
    }
  });
}

/* ------------------------------------------------------------------------- */
/* Trusted ports                                                             */
/* ------------------------------------------------------------------------- */

/**
 * This snapshot in the accepted package-inventory port shape. It is an
 * intentionally reduced identity projection, not a live authority witness.
 */
export function trustedPackageInventory(
  pkg: AdmittedTrainingPackage,
): WalkthroughPackageInventory {
  return {
    ref: { ...pkg.reference },
    assets: pkg.assets.map((asset) => ({ ...asset.reference })),
    cases: pkg.cases.map((trainingCase) => trainingCase.id),
  };
}

/**
 * This snapshot in the accepted narrative-inventory owner shape, so a later
 * orchestration adapter can consume it directly. It carries no fabricated owner
 * verdict: the live narrative owner context must still admit every Check,
 * proposal and presentation target.
 */
export function trustedNarrativeInventory(
  pkg: AdmittedTrainingPackage,
): WalkthroughNarrativeInventory {
  const binding: WalkthroughOwnerBindingKey = {
    project: pkg.binding.project,
    contentPin: { ...pkg.binding.contentPin },
    declarationSha256: pkg.binding.declarationSha256,
    package: { ...pkg.reference },
  };
  const assets: WalkthroughPackageAssetBinding[] = pkg.assets.map((asset) => ({
    assetId: asset.id,
    kind: asset.kind,
    reference: { ...asset.reference },
    bytes: asset.reference.bytes,
  }));
  return {
    binding,
    assets,
    cases: pkg.cases.map((item) => item.id),
    incidents: pkg.incidents.map((item) => item.id),
    checks: pkg.checks.map((item) => item.id),
    queries: pkg.queries.map((item) => item.id),
    proposals: pkg.proposals.map((item) => item.id),
    presentationTargets: pkg.presentationTargets.map((item) => item.id),
  };
}

/* ------------------------------------------------------------------------- */
/* Deterministic conformance projection                                      */
/* ------------------------------------------------------------------------- */

type Projected = Record<string, unknown>;

/**
 * The complete deterministic, language-neutral conformance view used by the
 * independent corpus. It exposes every admitted codec/native field, pin and
 * closure result but never opaque project identity or executable state.
 * Optional native fields follow the owner DTO's omitempty normalization.
 * Callers receive a fresh mutable tree; this is not a tamper-proof capability.
 */
export function projectTrainingPackage(
  pkg: AdmittedTrainingPackage,
): Projected {
  const assetsById = new Map(pkg.assets.map((asset) => [asset.id, asset]));
  const assets = pkg.assets.map((asset) => ({
    id: asset.id,
    kind: asset.kind,
    mediaType: asset.mediaType,
    path: asset.reference.path,
    sha256: asset.reference.sha256,
    bytes: asset.reference.bytes,
  }));
  const codecs = pkg.assets.map(projectAssetCodec);
  const contributions = pkg.contributions.map((contribution) => ({
    path: contribution.path,
    sha256: contribution.sha256,
    class: contribution.class,
    bytes: contribution.bytes,
    assetIds: [...contribution.assetIds],
  }));
  return {
    schema: pkg.schema,
    id: pkg.id,
    revision: pkg.revision,
    package: {
      id: pkg.reference.id,
      revision: pkg.reference.revision,
      path: pkg.reference.path,
      sha256: pkg.reference.sha256,
      bytes: pkg.reference.bytes,
    },
    binding: {
      contentPin: projectContentPin(pkg.binding.contentPin),
      declarationSha256: pkg.binding.declarationSha256,
      narrativeSha256: pkg.binding.narrativeSha256,
      packageSha256: pkg.binding.packageSha256,
      scenarioId: pkg.binding.scenarioId,
      scenarioRevision: pkg.binding.scenarioRevision,
    },
    assets,
    codecs,
    fictionalActors: pkg.fictionalActors.map((actor) => ({
      id: actor.id,
      name: actor.name,
    })),
    sources: pkg.sources.map((source) => ({
      id: source.id,
      fixtureAssetId: source.fixtureAssetId,
    })),
    cases: projectCases(pkg.cases),
    incidents: projectIncidents(pkg.incidents),
    checks: pkg.checks.map((record) => ({
      id: record.id,
      definitionAssetId: record.definitionAssetId,
    })),
    queries: projectQueryRecords(pkg.queries),
    challenges: projectChallengeRecords(pkg.challenges, assetsById),
    proposals: pkg.proposals.map((proposal) => ({
      id: proposal.id,
      kind: proposal.kind,
      definitionId: proposal.definitionId,
      evidenceIds: [...proposal.evidenceIds],
      rationale: proposal.rationale,
    })),
    presentationTargets: pkg.presentationTargets.map((target) => ({
      id: target.id,
      kind: target.kind,
      refId: target.refId,
    })),
    textBytes: pkg.textBytes,
    binaryBytes: pkg.binaryBytes,
    contributions,
  };
}

function projectContentPin(pin: AdmittedTrainingPackage['binding']['contentPin']): Projected {
  if (pin.kind === 'git') return { kind: 'git', commit: pin.commit };
  return { kind: 'digest', sha256: pin.sha256 };
}

function projectAssetCodec(asset: TrainingPackageAsset): Projected {
  const projected: Projected = { assetId: asset.id, kind: asset.kind };
  switch (asset.kind) {
    case 'evidence-text':
    case 'query-body-sql':
      projected['text'] = asset.text;
      break;
    case 'evidence-records':
      projected['records'] = projectRecords(asset.records);
      break;
    case 'evidence-log':
      projected['log'] = (asset.log ?? []).map((entry) => ({
        id: entry.id,
        at: entry.at,
        actorId: entry.actorId,
        kind: entry.kind,
        message: entry.message,
      }));
      break;
    case 'query-metadata':
      projected['metadata'] = projectMetadata(asset.metadata);
      break;
    case 'check-definition':
      projected['check'] = projectNativeCheck(asset.check);
      break;
    case 'challenge-manifest':
      projected['manifest'] = projectManifest(asset.manifest);
      break;
    case 'watch-recommendation':
      projected['watch'] = projectWatch(asset.watch);
      break;
    case 'challenge-fixture':
      projected['binary'] = true;
      break;
    default:
      break;
  }
  return projected;
}

function projectRecords(
  records: import('./walkthrough-package-contract').TrainingRecords | undefined,
): Projected | null {
  if (records === undefined) return null;
  return {
    columns: records.columns.map((column) => ({
      name: column.name,
      type: column.type,
    })),
    rows: records.rows.map((row) => row.map(projectTypedValue)),
  };
}

function projectMetadata(
  metadata: import('./walkthrough-package-contract').TrainingQueryMetadata | undefined,
): Projected | null {
  if (metadata === undefined) return null;
  return {
    id: metadata.id,
    title: metadata.title,
    type: metadata.type,
    connectionId: metadata.connectionId,
    parameters: metadata.parameters.map(projectParameter),
  };
}

function projectParameter(
  parameter: import('./walkthrough-package-contract').TrainingParameter,
): Projected {
  const projected: Projected = { id: parameter.id, type: parameter.type };
  if (parameter.title !== undefined) projected['title'] = parameter.title;
  if (parameter.isRequired !== undefined) {
    projected['isRequired'] = parameter.isRequired;
  }
  if (parameter.defaultValue !== undefined) {
    const value = parameter.defaultValue;
    const defaultValue: Projected = { type: value.kind };
    switch (value.kind) {
      case 'string':
        defaultValue['value'] = value.text;
        break;
      case 'boolean':
        defaultValue['value'] = value.bool;
        break;
      case 'integer':
        defaultValue['value'] = value.number;
        break;
      case 'number':
        defaultValue['value'] = value.float;
        break;
      default:
        break;
    }
    projected['defaultValue'] = defaultValue;
  }
  return projected;
}

function projectNativeCheck(check: NativeCheck | undefined): Projected | null {
  if (check === undefined) return null;
  const projected: Projected = {
    id: check.id,
    title: check.title,
    version: check.version,
    inputs: check.inputs.map((input) => {
      const entry: Projected = {
        name: input.name,
        type: input.type,
        cardinality: input.cardinality,
      };
      if (input.required) entry['required'] = true;
      return entry;
    }),
    steps: check.steps.map(projectNativeStep),
    updatedAt: formatRfc3339Nano(check.updatedAt),
    updatedBy: check.updatedBy,
  };
  if (check.description !== '') projected['description'] = check.description;
  if (check.createdAt !== '') projected['createdAt'] = check.createdAt;
  return projected;
}

function projectNativeStep(
  step: import('./walkthrough-package-native').NativeStep,
): Projected {
  const projected: Projected = { id: step.id, kind: step.kind };
  if (step.queryId !== '') projected['queryId'] = step.queryId;
  if (step.checkId !== '') projected['checkId'] = step.checkId;
  if (step.onUnavailable !== '') projected['onUnavailable'] = step.onUnavailable;
  if (step.bindings.length > 0) {
    projected['bindings'] = step.bindings.map(projectBinding);
  }
  if (step.validators.length > 0) {
    projected['validators'] = step.validators.map(projectValidator);
  }
  return projected;
}

function projectBinding(
  binding: import('./walkthrough-package-native').NativeBinding,
): Projected {
  const projected: Projected = { input: binding.input };
  if (binding.fromInput !== '') projected['fromInput'] = binding.fromInput;
  if (binding.part !== '') projected['part'] = binding.part;
  if (binding.fromColumn !== '') projected['fromColumn'] = binding.fromColumn;
  return projected;
}

function projectValidator(validator: NativeValidator): Projected {
  const projected: Projected = { id: validator.id };
  const fields: readonly (readonly [string, string])[] = [
    ['validatorId', validator.validatorId],
    ['scope', validator.scope],
    ['kind', validator.kind],
    ['severity', validator.severity],
    ['field', validator.field],
    ['otherField', validator.otherField],
    ['checkId', validator.checkId],
    ['onUnavailable', validator.onUnavailable],
  ];
  for (const [name, value] of fields) {
    if (value !== '') projected[name] = value;
  }
  if (validator.expected !== undefined) {
    projected['expected'] = projectTypedValue(validator.expected);
  }
  if (validator.bindings.length > 0) {
    projected['bindings'] = validator.bindings.map(projectBinding);
  }
  return projected;
}

function projectManifest(manifest: ChallengeManifest | undefined): Projected | null {
  if (manifest === undefined) return null;
  return {
    schemaVersion: manifest.schemaVersion,
    gradingVersion: manifest.gradingVersion,
    challengeId: manifest.challengeId,
    revision: manifest.revision,
    title: manifest.title,
    objective: manifest.objective,
    difficulty: manifest.difficulty,
    dialect: manifest.dialect,
    allowedOperation: manifest.allowedOperation,
    timing: manifest.timing,
    engine: {
      package: manifest.engine.package,
      version: manifest.engine.version,
      sqliteVersion: manifest.engine.sqliteVersion,
    },
    fixtureSuite: {
      id: manifest.fixtureSuite.id,
      fixtures: manifest.fixtureSuite.fixtures.map((fixture) => ({
        id: fixture.id,
        label: fixture.label,
        sha256: fixture.sha256,
        bytes: fixture.bytes,
        runs: fixture.runs,
      })),
    },
    visibleSchema: {
      tables: manifest.visibleSchema.tables.map((table) => ({
        name: table.name,
        columns: table.columns.map((column) => {
          const projected: Projected = {
            name: column.name,
            type: column.type,
          };
          if (column.primaryKey === true) projected['primaryKey'] = true;
          if (column.notNull === true) projected['notNull'] = true;
          if (column.collation !== undefined && column.collation !== '') {
            projected['collation'] = column.collation;
          }
          return projected;
        }),
      })),
    },
    parts: manifest.parts.map(projectManifestPart),
    hints: manifest.hints.map((hint) => ({ id: hint.id, text: hint.text })),
    referenceSolutions: manifest.referenceSolutions.map(projectReferenceSolution),
  };
}

function projectManifestPart(
  part: ChallengeManifest['parts'][number],
): Projected {
  const projected: Projected = {
    id: part.id,
    title: part.title,
    required: part.required,
    answerKind: part.answerKind,
  };
  if (part.sql !== undefined) {
    projected['sql'] = {
      cases: part.sql.cases.map((item) => ({
        fixture: item.fixture,
        oracle: projectOracle(item.oracle),
      })),
    };
  }
  if (part.structured !== undefined) {
    projected['structured'] = projectStructuredPart(part.structured);
  }
  if (part.checkDefinition !== undefined) {
    projected['checkDefinition'] = {
      queryIds: [...part.checkDefinition.queryIds],
      expectation: projectChallengeValidator(part.checkDefinition.expectation),
      cases: part.checkDefinition.cases.map((item) => ({
        fixture: item.fixture,
        expectedOutcome: item.expectedOutcome,
      })),
    };
  }
  return projected;
}

function projectOracle(oracle: ChallengeOracle): Projected {
  if (oracle.kind === 'result') {
    const projected: Projected = {
      kind: 'result',
      columns: oracle.columns.map((column) => ({
        name: column.name,
        type: column.type,
      })),
      rows: oracle.rows.map((row) => row.map(projectChallengeTypedValue)),
      ordering: oracle.ordering,
    };
    if (oracle.requireColumnNames === true) {
      projected['requireColumnNames'] = true;
    }
    if (oracle.numericTolerance !== undefined && oracle.numericTolerance !== '') {
      projected['numericTolerance'] = oracle.numericTolerance;
    }
    return projected;
  }
  const projected: Projected = {
    kind: 'final-state',
    tables: oracle.tables.map((table) => ({
      name: table.name,
      columns: table.columns.map((column) => ({
        name: column.name,
        type: column.type,
      })),
      rows: table.rows.map((row) => row.map(projectChallengeTypedValue)),
    })),
  };
  if (oracle.invariants !== undefined && oracle.invariants.length > 0) {
    projected['invariants'] = oracle.invariants.map((invariant) => ({
      id: invariant.id,
      kind: invariant.kind,
      table: invariant.table,
      groupBy: [...invariant.groupBy],
      column: invariant.column,
      description: invariant.description,
    }));
  }
  return projected;
}

function projectStructuredPart(
  part: NonNullable<ChallengeManifest['parts'][number]['structured']>,
): Projected {
  return {
    fields: part.fields.map((field) => {
      const projected: Projected = {
        id: field.id,
        label: field.label,
        cardinality: field.cardinality,
        required: field.required,
        options: field.options.map((option) => ({
          id: option.id,
          label: option.label,
        })),
      };
      if (field.minSelections !== undefined && field.minSelections !== 0) {
        projected['minSelections'] = field.minSelections;
      }
      if (field.maxSelections !== undefined && field.maxSelections !== 0) {
        projected['maxSelections'] = field.maxSelections;
      }
      return projected;
    }),
    expected: { selections: projectSelections(part.expected) },
  };
}

function projectSelections(answer: ChallengeStructuredAnswer): Projected {
  const projected: Projected = {};
  for (const name of Object.keys(answer.selections).sort()) {
    projected[name] = [...(answer.selections[name] ?? [])];
  }
  return projected;
}

function projectChallengeValidator(validator: ChallengeValidator): Projected {
  const projected: Projected = { id: validator.id };
  const fields: readonly (readonly [string, string | undefined])[] = [
    ['validatorId', validator.validatorId],
    ['scope', validator.scope],
    ['kind', validator.kind],
    ['severity', validator.severity],
    ['field', validator.field],
    ['otherField', validator.otherField],
    ['checkId', validator.checkId],
    ['onUnavailable', validator.onUnavailable],
  ];
  for (const [name, value] of fields) {
    if (value !== undefined && value !== '') projected[name] = value;
  }
  if (validator.expected !== undefined) {
    projected['expected'] = projectChallengeTypedValue(validator.expected);
  }
  if (validator.bindings !== undefined && validator.bindings.length > 0) {
    projected['bindings'] = validator.bindings.map((binding) => {
      const entry: Projected = { input: binding.input };
      if (binding.fromInput !== undefined && binding.fromInput !== '') {
        entry['fromInput'] = binding.fromInput;
      }
      if (binding.part !== undefined && binding.part !== '') {
        entry['part'] = binding.part;
      }
      if (binding.fromColumn !== undefined && binding.fromColumn !== '') {
        entry['fromColumn'] = binding.fromColumn;
      }
      return entry;
    });
  }
  return projected;
}

function projectReferenceSolution(
  solution: ChallengeManifest['referenceSolutions'][number],
): Projected {
  const answer: Projected = {};
  if (solution.answer.sql !== undefined && solution.answer.sql !== '') {
    answer['sql'] = solution.answer.sql;
  }
  if (solution.answer.structured !== undefined) {
    answer['structured'] = {
      selections: projectSelections(solution.answer.structured),
    };
  }
  if (solution.answer.checkDefinition !== undefined) {
    answer['checkDefinition'] = {
      queryId: solution.answer.checkDefinition.queryId,
      expectation: projectChallengeValidator(
        solution.answer.checkDefinition.expectation,
      ),
    };
  }
  return { partId: solution.partId, answer };
}

function projectWatch(
  watch: import('./walkthrough-package-contract').TrainingWatchRecommendation | undefined,
): Projected | null {
  if (watch === undefined) return null;
  const inputs: Projected = {};
  for (const name of [...watch.inputs.keys()].sort()) {
    const value = watch.inputs.get(name);
    if (value !== undefined) inputs[name] = projectInputValue(value);
  }
  return {
    title: watch.title,
    checkId: watch.checkId,
    checkVersion: watch.checkVersion,
    inputs,
    intervalSeconds: watch.intervalSeconds,
    trigger: watch.trigger,
    initialObservation: watch.initialObservation,
    mode: watch.mode,
    cooldownSeconds: watch.cooldownSeconds,
    recovery: watch.recovery,
  };
}

/** One native TypedValue as the owner's `{type, value}` wire projection. */
export function projectTypedValue(value: NativeTypedValue): Projected {
  const projected: Projected = { type: value.type };
  switch (value.type) {
    case 'number':
      projected['value'] = value.num;
      break;
    case 'boolean':
      projected['value'] = value.bool;
      break;
    case 'null':
      projected['value'] = null;
      break;
    default:
      projected['value'] = value.str;
      break;
  }
  return projected;
}

function projectChallengeTypedValue(value: SemantictTypedValue): Projected {
  return { type: value.type, value: value.value };
}

function projectInputValue(value: NativeInputValue): Projected {
  if (value.scalar !== undefined) {
    return { scalar: projectTypedValue(value.scalar) };
  }
  if (value.set !== undefined) {
    return { set: value.set.map(projectTypedValue) };
  }
  const start = value.range?.start;
  const end = value.range?.end;
  return {
    range: {
      start: projectTypedValue(start ?? { type: 'string', str: '', num: 0, bool: false }),
      end: projectTypedValue(end ?? { type: 'string', str: '', num: 0, bool: false }),
    },
  };
}

function projectCases(
  cases: readonly import('./walkthrough-package-contract').TrainingCase[],
): Projected[] {
  return cases.map((trainingCase) => {
    const context: Projected = {};
    for (const name of [...trainingCase.context.keys()].sort()) {
      const value = trainingCase.context.get(name);
      if (value !== undefined) context[name] = projectInputValue(value);
    }
    return {
      id: trainingCase.id,
      title: trainingCase.title,
      status: trainingCase.status,
      context,
      incidentIds: [...trainingCase.incidentIds],
      evidenceIds: [...trainingCase.evidenceIds],
      findings: trainingCase.findings.map((finding) => {
        const entry: Projected = {
          id: finding.id,
          text: finding.text,
          status: finding.status,
        };
        if (finding.hasEvidenceRefs) {
          entry['evidenceRefs'] = [...finding.evidenceRefs];
        }
        return entry;
      }),
      timeline: trainingCase.timeline.map((entry) => ({
        id: entry.id,
        at: entry.at,
        actorId: entry.actorId,
        type: entry.type,
        ref: { kind: entry.ref.kind, id: entry.ref.id },
      })),
    };
  });
}

function projectIncidents(
  incidents: readonly import('./walkthrough-package-contract').TrainingIncident[],
): Projected[] {
  return incidents.map((incident) => ({
    id: incident.id,
    title: incident.title,
    description: incident.description,
    status: incident.status,
    evidenceIds: [...incident.evidenceIds],
  }));
}

function projectQueryRecords(
  records: readonly TrainingQueryRecord[],
): Projected[] {
  return records.map((record) => {
    const query = record.hydrated;
    const parameters = (query?.parameters ?? []).map((parameter) => {
      const entry: Projected = { id: parameter.id, type: parameter.type };
      if (parameter.title !== '') entry['title'] = parameter.title;
      if (parameter.isRequired) entry['isRequired'] = true;
      if (parameter.defaultValue !== undefined) {
        entry['defaultValue'] = plainDefault(parameter.defaultValue);
      }
      return entry;
    });
    return {
      id: record.id,
      metadataAssetId: record.metadataAssetId,
      bodyAssetId: record.bodyAssetId,
      sourceId: record.sourceId,
      hydrated: {
        id: query?.id ?? '',
        type: 'SQL',
        text: query?.text ?? '',
        connectionId: query?.connectionId ?? '',
        parameters,
      },
    };
  });
}

function plainDefault(
  value: NonNullable<HydratedQueryParameter['defaultValue']>,
): unknown {
  switch (value.kind) {
    case 'string':
      return value.text;
    case 'boolean':
      return value.value;
    case 'integer':
      return value.lexeme;
    default:
      return value.value;
  }
}

function projectChallengeRecords(
  records: readonly import('./walkthrough-package-contract').TrainingChallengeRecord[],
  assets: ReadonlyMap<string, TrainingPackageAsset>,
): Projected[] {
  return records.map((record) => ({
    id: record.id,
    revision: record.revision,
    manifestAssetId: record.manifestAssetId,
    fixtures: record.fixtures.map((fixture) => {
      const asset = assets.get(fixture.assetId);
      const entry: Projected = {
        fixtureId: fixture.fixtureId,
        assetId: fixture.assetId,
      };
      if (asset !== undefined) {
        entry['path'] = asset.reference.path;
        entry['sha256'] = asset.reference.sha256;
        entry['bytes'] = asset.reference.bytes;
      }
      return entry;
    }),
  }));
}

/** Re-exported for the admission orchestrator. */
