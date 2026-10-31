import { AsyncLocalStorage, createHook } from 'node:async_hooks';

type Packet = Record<string, unknown>;
type Handler = (event: MessageEvent) => void;
interface Owner {
  onmessage?: Handler;
  deliver: (packet: Packet) => void;
  pending?: Set<number>;
  idle?: Set<() => void>;
  trackPage?: boolean;
}
interface OwnedWorker {
  onmessage?: Handler;
  postMessage(data: unknown): void;
  addEventListener(type: string, listener: Handler): void;
  removeEventListener(type: string, listener: Handler): void;
  terminate(): void;
  whenClosed(): Promise<void>;
}
const ownership = new AsyncLocalStorage<Owner>();
const resources = new Map<number, Owner>();
const trackedOwners = new Set<Owner>();
const settled = (id: number) => {
  const owner = resources.get(id);
  if (!owner) return;
  resources.delete(id);
  owner.pending?.delete(id);
  for (const wake of owner.idle ?? []) wake();
  owner.idle?.clear();
};
// Close already awaits run/source/association activeRun. Track the separate
// page admission's detached promises, which are outside that production latch.
const descendants = createHook({
  init(id, type) {
    const owner = ownership.getStore();
    if (type !== 'PROMISE' || !owner?.pending || !owner.trackPage) return;
    resources.set(id, owner);
    owner.pending.add(id);
  },
  promiseResolve: settled,
  destroy: settled,
});
function track(owner: Owner): void {
  owner.pending = new Set(); owner.idle = new Set();
  if (trackedOwners.size === 0) descendants.enable();
  trackedOwners.add(owner);
}
async function drainDescendants(owner: Owner): Promise<void> {
  while (owner.pending?.size) {
    // The drain's own promise must not become one of the descendants it waits on.
    await ownership.exit(() => new Promise<void>((resolve) => owner.idle?.add(resolve)));
  }
  trackedOwners.delete(owner);
  owner.pending = undefined; owner.idle = undefined;
  if (trackedOwners.size === 0) descendants.disable();
}

// One stable facade: asynchronous work retains its original receiver even if
// another fixture subsequently installs this facade as global self.
export const ownedWorkerSelf = {
  get onmessage(): Handler | undefined { return ownership.getStore()?.onmessage; },
  set onmessage(handler: Handler | undefined) {
    const owner = ownership.getStore();
    if (!owner) throw new Error('Worker handler has no fixture owner');
    owner.onmessage = handler;
  },
  postMessage(packet: Packet): void {
    const owner = ownership.getStore();
    if (!owner) throw new Error('Worker message has no fixture owner');
    owner.deliver(packet);
  },
};

export async function ownedWorkerHarness(load: () => Promise<unknown>, posted: Packet[]): Promise<{
  Worker: new () => OwnedWorker;
  drain(): Promise<void>;
  latest(): OwnedWorker;
}> {
  const registration: Owner = { deliver: () => { throw new Error('Worker posted before construction'); } };
  await ownership.run(registration, load);
  const registeredHandler = registration.onmessage;
  if (!registeredHandler) throw new Error('Worker did not register its message handler');
  const handler: Handler = registeredHandler;
  const workers = new Set<InProcessWorker>();
  class InProcessWorker {
    onmessage?: Handler;
    private readonly listeners = new Set<Handler>();
    private terminated = false;
    private closeRequested = false;
    private closed = false;
    private resolveClosed!: () => void;
    private readonly closing = new Promise<void>((resolve) => { this.resolveClosed = resolve; });
    private readonly cleanupErrors: Error[] = [];
    private readonly owner: Owner = { deliver: (packet) => {
      posted.push(packet);
      if (packet['type'] === 'cleanup-error') this.cleanupErrors.push(new Error('Actual worker cleanup failed'));
      if (packet['type'] === 'closed') { this.closed = true; this.resolveClosed(); }
      if (this.terminated) return;
      const event = { data: structuredClone(packet) } as MessageEvent;
      // Finish an admitted dispatch even if its first handler terminates the
      // worker. In particular, the service's close listener must see this ack.
      const onmessage = this.onmessage, listeners = [...this.listeners];
      ownership.exit(() => {
        onmessage?.(event);
        for (const listener of listeners) listener(event);
      });
    } };
    constructor() { track(this.owner); workers.add(this); }
    postMessage(data: unknown): void {
      if (this.terminated) return;
      if ((data as Packet)?.['type'] === 'close') this.closeRequested = true;
      ownership.run({ ...this.owner, trackPage: (data as Packet)?.['type'] === 'page' },
        () => handler({ data: structuredClone(data) } as MessageEvent));
    }
    addEventListener(_type: string, listener: Handler): void { if (!this.terminated) this.listeners.add(listener); }
    removeEventListener(_type: string, listener: Handler): void { this.listeners.delete(listener); }
    terminate(): void {
      // Suppress delivery immediately, but still drain the actual worker's
      // close acknowledgement before another fixture can reset shared state.
      this.terminated = true;
      this.onmessage = undefined;
      this.listeners.clear();
      this.requestClose();
    }
    private requestClose(): void {
      if (this.closeRequested || this.closed) return;
      this.closeRequested = true;
      ownership.run(this.owner, () => handler({ data: { type: 'close' } } as MessageEvent));
    }
    whenClosed(): Promise<void> { return this.closing; }
    async drain(): Promise<void> {
      this.requestClose();
      await this.closing;
      this.terminate();
      await drainDescendants(this.owner);
      if (this.cleanupErrors.length) throw new AggregateError(this.cleanupErrors, 'Owned worker cleanup failed');
    }
  }
  return {
    Worker: InProcessWorker,
    latest(): OwnedWorker {
      const worker = [...workers].at(-1);
      if (!worker) throw new Error('No owned worker exists');
      return worker;
    },
    async drain(): Promise<void> {
      const results = await Promise.allSettled([...workers].map((worker) => worker.drain()));
      const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
      if (errors.length) throw new AggregateError(errors, 'Worker fixture drain failed');
    },
  };
}
