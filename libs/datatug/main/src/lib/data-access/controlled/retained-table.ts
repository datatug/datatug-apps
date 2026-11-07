import { decodeCurrentTableAuthority } from './table-authority';
import {
  decodeTableEnvelope,
  TableEnvelopeBinding,
  tableCommand,
  UnadmittedTableEnvelope,
} from './table-envelope';
import { TableJson, wireString } from './table-wire-json';

export interface TableTransport {
  readonly ceiling: number;
  current(): boolean;
  request(
    endpoint: 'table/read' | 'resolve' | 'agent/table/read' | 'agent/resolve',
    body: string,
    signal: AbortSignal,
    nonce?: string,
  ): Promise<Uint8Array>;
}
/** One owned read, original clock/credential/visit context. No permission evaluation or automatic replay. */
export class RetainedTable {
  private pending?: AbortController;
  private candidate?: UnadmittedTableEnvelope;
  private deadline = 0;
  private confirmation?: object;
  private binding?: TableEnvelopeBinding;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly transport: TableTransport,
    private readonly purge: () => void,
    private readonly now = () => performance.now(),
  ) {}
  clear(): void {
    this.pending?.abort();
    this.pending = undefined;
    this.candidate = undefined;
    this.binding = undefined;
    this.confirmation = undefined;
    clearTimeout(this.timer);
    this.deadline = 0;
    this.purge();
  }
  private active(owner: AbortController): void {
    if (
      this.pending !== owner ||
      owner.signal.aborted ||
      !this.transport.current() ||
      this.deadline <= this.now()
    ) {
      if (this.pending === owner) this.clear();
      throw new Error('Table preview expired or changed.');
    }
  }
  private clamp(deadline: number, owner: AbortController): void {
    if (!Number.isFinite(deadline)) {
      if (this.pending === owner) this.clear();
      throw new Error('Invalid table lifetime.');
    }
    this.deadline = Math.min(this.deadline, deadline);
    this.active(owner);
    clearTimeout(this.timer);
    // Arm before any subsequent authority I/O; a hung resolve cannot keep visible bytes alive.
    this.timer = setTimeout(
      () => {
        if (this.pending === owner) this.clear();
      },
      Math.max(0, this.deadline - this.now()),
    );
  }
  async read(
    binding: TableEnvelopeBinding,
    reveal: (payload: TableJson) => void,
  ): Promise<void> {
    binding = structuredClone(binding);
    this.clear();
    const owner = new AbortController();
    this.pending = owner;
    this.binding = structuredClone(binding);
    const start = this.now();
    this.deadline = this.transport.ceiling;
    this.clamp(this.deadline, owner);
    try {
      const endpoint =
        binding.subject.kind === 'agent' ? 'agent/table/read' : 'table/read';
      const bytes = await this.transport.request(
        endpoint,
        tableCommand(binding),
        owner.signal,
        binding.nonce,
      );
      let candidate: UnadmittedTableEnvelope;
      try {
        candidate = await decodeTableEnvelope(bytes, binding);
      } finally {
        bytes.fill(0);
      }
      this.active(owner);
      this.clamp(start + candidate.ttlMs, owner);
      this.candidate = candidate;
      await this.reveal(reveal, owner);
    } catch (error) {
      if (this.pending === owner) this.clear();
      throw error;
    }
  }
  /** Every later DataTug-owned reveal/copy/export must go through this fresh resolve, never cached metadata. */
  async reveal(
    reveal: (payload: TableJson) => void,
    expectedOwner = this.pending,
  ): Promise<void> {
    const owner = expectedOwner,
      candidate = this.candidate,
      binding = this.binding;
    if (!owner || !candidate || !binding)
      throw new Error('Read this table again.');
    const confirmation = {};
    this.confirmation = confirmation;
    try {
      this.active(owner);
      this.purge();
      const start = this.now();
      const bytes = await this.transport.request(
        binding.subject.kind === 'agent' ? 'agent/resolve' : 'resolve',
        JSON.stringify(binding.connection),
        owner.signal,
      );
      let authority;
      try {
        authority = await decodeCurrentTableAuthority(bytes, binding);
      } finally {
        bytes.fill(0);
      }
      this.active(owner);
      if (this.confirmation !== confirmation)
        throw new Error('Table confirmation was replaced.');
      this.clamp(start + authority.ttlMs, owner);
      if (authority.digest !== wireString(candidate.lease['grantSetDigest']))
        throw new Error('Table authority changed.');
      reveal(candidate.payload);
      this.active(owner);
    } catch (error) {
      if (this.pending === owner && this.confirmation === confirmation)
        this.clear();
      throw error;
    }
  }
}
