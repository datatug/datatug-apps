import { serveChallengeWorker } from './challenge-runtime.worker';

/**
 * The dedicated module worker entry. The server itself (`serveChallengeWorker`)
 * stays side-effect free and importable by specs; only this entry starts
 * listening, and the main thread constructs it through `new Worker(new URL(...))`.
 */
serveChallengeWorker();
