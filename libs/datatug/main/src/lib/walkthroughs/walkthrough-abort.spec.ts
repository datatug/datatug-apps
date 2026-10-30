import { Observable, of, throwError } from 'rxjs';
import {
  firstValueFromOwned,
  WalkthroughConsumerAbortedError,
} from './walkthrough-abort';

describe('firstValueFromOwned', () => {
  it('resolves one value, unsubscribes and removes its abort listener', async () => {
    const teardown = vi.fn();
    const add = vi.spyOn(AbortSignal.prototype, 'addEventListener');
    const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    const controller = new AbortController();

    await expect(
      firstValueFromOwned(
        new Observable<number>((subscriber) => {
          subscriber.next(7);
          return teardown;
        }),
        controller.signal,
      ),
    ).resolves.toBe(7);
    expect(teardown).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('rejects promptly on abort, unsubscribes once and ignores a late answer', async () => {
    let next: (value: number) => void = () => undefined;
    let error: (reason: unknown) => void = () => undefined;
    const teardown = vi.fn();
    const controller = new AbortController();
    const promise = firstValueFromOwned(
      new Observable<number>((subscriber) => {
        next = (value) => subscriber.next(value);
        error = (reason) => subscriber.error(reason);
        return teardown;
      }),
      controller.signal,
    );

    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(
      WalkthroughConsumerAbortedError,
    );
    expect(teardown).toHaveBeenCalledTimes(1);
    next(9);
    error(new Error('late owner error'));
    controller.abort();
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('rejects before subscribing when the signal is already aborted', async () => {
    const source = vi.fn();
    const controller = new AbortController();
    controller.abort();
    await expect(
      firstValueFromOwned(new Observable(() => source()), controller.signal),
    ).rejects.toBeInstanceOf(WalkthroughConsumerAbortedError);
    expect(source).not.toHaveBeenCalled();
  });

  it('keeps ordinary values and errors unchanged without a signal', async () => {
    await expect(firstValueFromOwned(of('value'))).resolves.toBe('value');
    await expect(
      firstValueFromOwned(throwError(() => new Error('owner refused'))),
    ).rejects.toThrow('owner refused');
  });
});
