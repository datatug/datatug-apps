import type { QueryDockSnapshot } from '@datatug/querydock';
import type { PublicationReceipt } from '@datatug/querydock/public-reader';
export type { PublicationReceipt } from '@datatug/querydock/public-reader';
export interface PublicationSession {
  readonly uid: string;
  /** Changes on every Firebase identity transition, including A -> B -> A. */
  epoch(): number;
  currentUid(): string | null;
  token(): Promise<string>;
}
export interface SaveAttempt {
  readonly key: string;
  readonly uid: string;
  readonly digest: string;
  readonly path: string;
  readonly body: string;
}
export interface PendingDeletion {
  readonly uid: string;
  readonly id: string;
}
export interface PublicationMetadata {
  readonly receipts: Readonly<Record<string, PublicationReceipt>>;
  readonly attempts: readonly SaveAttempt[];
  readonly deletions: readonly PendingDeletion[];
  /** Completed IDs recovered from older uncertain creates; never replace the active binding. */
  readonly publications?: readonly {
    readonly uid: string;
    readonly receipt: PublicationReceipt;
  }[];
  readonly source?: PublicationReceipt;
  readonly forkedFrom?: { readonly id: string; readonly revision: number };
}
export interface PublicationMetadataRepository {
  load(): Promise<Readonly<Record<string, PublicationMetadata>>>;
  put(
    localId: string,
    value: PublicationMetadata,
    expected?: PublicationMetadata,
  ): Promise<void>;
  close(): void;
}
export interface PublicationContext {
  readonly localId: string;
  readonly snapshot: QueryDockSnapshot;
  readonly valid: boolean;
  readonly bufferKey?: string;
}
export const emptyMetadata = (): PublicationMetadata => ({
  receipts: {},
  attempts: [],
  deletions: [],
});
