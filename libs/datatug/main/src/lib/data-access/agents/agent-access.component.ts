import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  PendingTasks,
  signal,
  untracked,
  WritableSignal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonTextarea,
} from '@ionic/angular';
import { DataAccessApiService } from '../data-access-api.service';
import {
  AccessAgent,
  AccessGrantList,
  AccessGrantView,
  AccessProject,
} from '../data-access.models';
import { accessScopeLabel } from '../data-access-scope';
import { agentRequestStatus, agentLifetimeLabel } from './agent-request-status';

type AgentAction = 'approve' | 'refuse' | 'revoke' | 'forward';

/**
 * The person's side of Perimeter agent access on one connection: their own
 * agents' requests (approve, decline, forward, end an approval) and their
 * agent registry. Agents on their own account ask their user first; an
 * approval never widens the user, and the agent stays capped at the user's
 * access at every read.
 */
@Component({
  selector: 'sneat-datatug-agent-access',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    IonButton,
    IonCard,
    IonCardContent,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonNote,
    IonTextarea,
  ],
  templateUrl: './agent-access.component.html',
  // Line up with the page's own cards (PageContentComponent's card inset).
  styles: `
    :host {
      display: block;
    }
    ion-card {
      margin-inline: var(--datatug-card-inset, 10px);
    }
  `,
})
export class AgentAccessComponent {
  private readonly api = inject(DataAccessApiService);
  private readonly pending = inject(PendingTasks);

  /** The Space project this page is for. */
  readonly project = input.required<AccessProject>();
  /** The catalog connection ID the page shows. */
  readonly connectionId = input.required<string>();
  /** The protected connection ID grants are scoped to. */
  readonly protectionId = input.required<string>();
  /** Changes whenever the signed-in identity changes or the page refreshes. */
  readonly reloadKey = input.required<string>();
  /**
   * False when only a product credential is signed in: the person's agent
   * routes need a fresh web sign-in (native review).
   */
  readonly canReview = input.required<boolean>();
  /**
   * True where agent access may simply not be offered (an ordinary host):
   * a 503 there hides the cards instead of showing an error on every visit.
   */
  readonly hideWhenUnavailable = input(false);

  protected readonly agents = signal<readonly AccessAgent[] | undefined>(
    undefined,
  );
  protected readonly agentsError = signal('');
  protected readonly requests = signal<AccessGrantList | undefined>(undefined);
  protected readonly requestsError = signal('');
  protected readonly selectedId = signal('');
  protected readonly selected = computed(() =>
    this.requests()?.grants.find((view) => view.grant.id === this.selectedId()),
  );
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  /** The host does not offer agent access; the cards stay hidden. */
  protected readonly unavailable = signal(false);
  protected readonly status = agentRequestStatus;
  protected readonly lifetime = agentLifetimeLabel;
  protected readonly scopeLabel = accessScopeLabel;
  protected readonly name = new FormControl('', { nonNullable: true });
  protected readonly note = new FormControl('', { nonNullable: true });

  /** Bumped on every identity, scope or Refresh change; stale work drops out. */
  private generation = 0;
  private controller = new AbortController();
  private readonly key = computed(() =>
    JSON.stringify([
      this.project(),
      this.connectionId(),
      this.protectionId(),
      this.reloadKey(),
      this.canReview(),
      this.hideWhenUnavailable(),
    ]),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller.abort());
    effect(() => {
      this.key();
      untracked(() => {
        // A new identity or scope starts clean: no old rows, no stuck action.
        this.generation++;
        this.controller.abort();
        this.controller = new AbortController();
        this.agents.set(undefined);
        this.agentsError.set('');
        this.requests.set(undefined);
        this.requestsError.set('');
        this.selectedId.set('');
        this.busy.set(false);
        this.unavailable.set(false);
        this.track(this.load(['agents', 'requests']));
      });
    });
  }

  protected agentName(view: AccessGrantView): string {
    const id = view.grant.subject.id;
    return this.agents()?.find((agent) => agent.id === id)?.name ?? id;
  }

  /** A request still waiting, or an approval still running. */
  protected open(view: AccessGrantView): boolean {
    return (
      view.effectiveState === 'requested' || view.effectiveState === 'approved'
    );
  }

  /** "you" when the agent's user decided, otherwise the decider's ID. */
  protected decidedBy(view: AccessGrantView): string {
    const by = view.grant.decision?.by,
      user = view.grant.agentUser;
    return by &&
      user &&
      by.realm === user.realm &&
      by.kind === user.kind &&
      by.id === user.id
      ? 'you'
      : (by?.id ?? '');
  }

  protected select(view: AccessGrantView): void {
    this.selectedId.set(
      this.selectedId() === view.grant.id ? '' : view.grant.id,
    );
    this.note.setValue('');
  }

  /** Loads each card on its own: one failing never blanks the other. */
  private async load(parts: readonly ('agents' | 'requests')[]): Promise<void> {
    const generation = this.generation;
    const signal = this.controller.signal;
    const current = () => !signal.aborted && generation === this.generation;
    if (!this.canReview()) return;
    this.loading.set(true);
    const hidden = (error: unknown) => {
      const status = (error as { status?: number } | null)?.status;
      return status === 404 || (status === 503 && this.hideWhenUnavailable());
    };
    const loadAgents = async () => {
      try {
        const list = await this.api.agents(
          this.project(),
          this.connectionId(),
          signal,
        );
        if (!current()) return;
        this.agents.set(list.agents);
        this.agentsError.set('');
      } catch (error) {
        if (!current()) return;
        if (hidden(error)) this.unavailable.set(true);
        else this.agentsError.set(agentAccessError(error));
      }
    };
    const loadRequests = async () => {
      try {
        const list = await this.api.agentRequests(
          this.project(),
          this.connectionId(),
          this.protectionId(),
          signal,
        );
        if (!current()) return;
        this.requests.set(list);
        this.requestsError.set('');
      } catch (error) {
        if (!current()) return;
        if (hidden(error)) this.unavailable.set(true);
        else this.requestsError.set(agentAccessError(error));
      }
    };
    await Promise.all([
      parts.includes('agents') ? loadAgents() : undefined,
      parts.includes('requests') ? loadRequests() : undefined,
    ]);
    if (current()) this.loading.set(false);
  }

  protected async act(
    view: AccessGrantView,
    action: AgentAction,
  ): Promise<void> {
    const allowed =
      action === 'approve'
        ? view.canApprove
        : action === 'refuse'
          ? view.canRefuse
          : action === 'forward'
            ? view.canForward
            : view.canRevoke;
    if (this.busy() || !allowed) return;
    const note = this.note.getRawValue().trim();
    if (!validNote(note)) {
      this.requestsError.set('Use a note on one line, up to 256 UTF-8 bytes.');
      return;
    }
    await this.run(this.requestsError, ['requests'], async (signal) => {
      if (action === 'forward')
        await this.api.forward(this.project(), view, note, signal);
      else
        await this.api.decideForAgent(
          this.project(),
          view,
          action,
          note,
          signal,
        );
      this.note.setValue('');
    });
  }

  protected async register(): Promise<void> {
    const name = this.name.getRawValue().trim();
    if (this.busy()) return;
    if (
      !name ||
      /\p{Cc}/u.test(name) ||
      new TextEncoder().encode(name).length > 64
    ) {
      this.agentsError.set('Name the agent on one line, up to 64 UTF-8 bytes.');
      return;
    }
    await this.run(this.agentsError, ['agents'], async (signal) => {
      await this.api.registerAgent(this.project(), name, signal);
      this.name.setValue('');
    });
  }

  protected async disable(agent: AccessAgent): Promise<void> {
    if (this.busy() || agent.state !== 'active') return;
    await this.run(this.agentsError, ['agents'], (signal) =>
      this.api
        .disableAgent(this.project(), agent, signal)
        .then(() => undefined),
    );
  }

  private track(work: Promise<void>): Promise<void> {
    this.pending.run(() => work);
    return work;
  }

  /** One change at a time; then reloads only the card it changed. */
  private run(
    error: WritableSignal<string>,
    reload: readonly ('agents' | 'requests')[],
    change: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    const generation = this.generation;
    const signal = this.controller.signal;
    const current = () => !signal.aborted && generation === this.generation;
    this.busy.set(true);
    error.set('');
    return this.track(
      (async () => {
        try {
          await change(signal);
          if (current()) await this.load(reload);
        } catch (failure) {
          if (current()) error.set(agentAccessError(failure));
        } finally {
          // A newer generation reset busy itself; never leave it stuck.
          if (generation === this.generation) this.busy.set(false);
        }
      })(),
    );
  }
}

function validNote(note: string): boolean {
  return !/\p{Cc}/u.test(note) && new TextEncoder().encode(note).length <= 256;
}

export function agentAccessError(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401) return 'Sign in again, then refresh.';
  if (status === 403)
    return 'You cannot do this here. Agent access needs a fresh web sign-in, and your access may have changed; refresh to check.';
  if (status === 409)
    return 'This request changed. Refresh before deciding again.';
  if (status === 503)
    return 'Agent access is not available for this connection yet.';
  return 'Could not complete this agent access action. Refresh and try again.';
}
