/**
 * One consumer's owned wait on a real owner observable.
 *
 * A walkthrough read/readiness consumer may stop waiting when its own route,
 * identity or authority is replaced. `firstValueFrom` cannot: it keeps the
 * subscription alive and resolves a late value. This helper binds the wait to
 * the consumer's `AbortSignal`: the signal listener is removed and the
 * subscription is unsubscribed on the first value, error, completion, abort
 * or repeated disposal, and a late value can never settle the promise.
 *
 * It is deliberately implemented here, not by cancelling a shared owner
 * request: another consumer of the same source may still need the answer.
 */
import {
  EmptyError,
  firstValueFrom,
  type Observable,
  type Subscription,
} from 'rxjs';

/** The consumer stopped waiting; this is not an owner/transport failure. */
export class WalkthroughConsumerAbortedError extends Error {
  public constructor() {
    super('The walkthrough consumer was cancelled.');
    this.name = 'WalkthroughConsumerAbortedError';
  }
}

/**
 * `firstValueFrom(source)` bound to this consumer's signal. Without a signal
 * this is exactly `firstValueFrom`; with one, abort rejects promptly, removes
 * the listener and unsubscribes, and a later owner answer is ignored.
 */
export function firstValueFromOwned<T>(
  source: Observable<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal === undefined) return firstValueFrom(source);
  if (signal.aborted) {
    return Promise.reject(new WalkthroughConsumerAbortedError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    // A holder (not a `let` captured before assignment) so a synchronous
    // emission and a repeated abort can both reach the same subscription.
    const held: { subscription?: Subscription } = {};
    const cleanup = (): void => {
      signal.removeEventListener('abort', onAbort);
    };
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      held.subscription?.unsubscribe();
      action();
    };
    const onAbort = (): void => {
      settle(() => reject(new WalkthroughConsumerAbortedError()));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    held.subscription = source.subscribe({
      next: (value) => settle(() => resolve(value)),
      error: (error: unknown) => settle(() => reject(error)),
      complete: () => settle(() => reject(new EmptyError())),
    });
    // A synchronous emission may have settled before the subscription was
    // assigned; never leave that subscription open.
    if (settled) held.subscription.unsubscribe();
  });
}
