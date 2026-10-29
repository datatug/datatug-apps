import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  admitTrainingPackage,
  type AdmittedTrainingPackage,
} from './walkthrough-package';
import { sha256Hex } from './walkthrough-digest';
import type {
  WalkthroughContentPin,
  WalkthroughPackageReference,
} from './walkthrough-contract';
import type { WalkthroughProjectIdentity } from './walkthrough-source';

/**
 * One coherent package from the immutable accepted Core package corpus, read
 * unchanged from disk and admitted by the real package stage. Specs use this
 * instead of hand-authored snapshot JSON so the Cases, Incidents and typed
 * evidence projections are the actual owner-codec output.
 */
export interface AdmittedCorpusPackage {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly reference: WalkthroughPackageReference;
  readonly pkg: AdmittedTrainingPackage;
}

const CORPUS_ROOT =
  'src/lib/walkthroughs/fixtures/core-3c97408/package-corpus-v1/cases';

function corpusDirectory(caseName: string): string {
  const relative = `${CORPUS_ROOT}/${caseName}`;
  const candidates = [
    join(process.cwd(), relative),
    join(process.cwd(), 'libs/datatug/main', relative),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(`the accepted package corpus is not on disk at ${relative}`);
  }
  return found;
}

export function corpusPackageFiles(
  caseName: string,
): Map<string, Uint8Array> {
  const directory = corpusDirectory(caseName);
  const files = new Map<string, Uint8Array>();
  for (const name of readdirSync(join(directory, 'training'))) {
    files.set(
      `training/${name}`,
      new Uint8Array(readFileSync(join(directory, 'training', name))),
    );
  }
  return files;
}

export function corpusPackageReference(
  files: ReadonlyMap<string, Uint8Array>,
): WalkthroughPackageReference {
  const index = files.get('training/package.json');
  if (index === undefined) {
    throw new Error('the accepted package index is missing');
  }
  const root = JSON.parse(new TextDecoder().decode(index)) as {
    id?: unknown;
    revision?: unknown;
  };
  return {
    id: String(root.id ?? ''),
    revision: String(root.revision ?? ''),
    path: 'training/package.json',
    sha256: sha256Hex(index),
    bytes: String(index.byteLength),
  };
}

export function admitCorpusPackage(
  caseName: string,
  options: {
    readonly project: WalkthroughProjectIdentity;
    readonly contentPin: WalkthroughContentPin;
    readonly declarationSha256: string;
    readonly narrativeSha256: string;
  },
): AdmittedCorpusPackage {
  const files = corpusPackageFiles(caseName);
  const index = files.get('training/package.json');
  if (index === undefined) {
    throw new Error('the accepted package index is missing');
  }
  const reference = corpusPackageReference(files);
  const result = admitTrainingPackage({
    reference,
    indexBytes: index,
    assets: [...files.entries()]
      .filter(([path]) => path !== reference.path)
      .map(([path, bytes]) => ({ path, bytes })),
    binding: {
      project: options.project,
      contentPin: options.contentPin,
      declarationSha256: options.declarationSha256,
      narrativeSha256: options.narrativeSha256,
      packageSha256: reference.sha256,
      scenarioId: reference.id,
      scenarioRevision: reference.revision,
    },
  });
  if (!result.admitted || result.package === undefined) {
    throw new Error(
      `fixture package refused: ${JSON.stringify(
        result.issues.map((issue) => `${issue.code}@${issue.path}`),
      )}`,
    );
  }
  return { files, reference, pkg: result.package };
}
