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

  protected readonly agents = signal<readonly AccessAgent[] | undefined>(
    undefined,
  );
  protected readonly requests = signal<AccessGrantList | undefined>(undefined);
  protected readonly selectedId = signal('');
  protected readonly selected = computed(() =>
    this.requests()?.grants.find((view) => view.grant.id === this.selectedId()),
  );
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** The host does not offer agent access; the cards stay hidden. */
  protected readonly unavailable = signal(false);
  protected readonly status = agentRequestStatus;
  protected readonly lifetime = agentLifetimeLabel;
  protected readonly scopeLabel = accessScopeLabel;
  protected readonly name = new FormControl('', { nonNullable: true });
  protected readonly note = new FormControl('', { nonNullable: true });

  private controller = new AbortController();
  private readonly key = computed(() =>
    JSON.stringify([
      this.project(),
      this.connectionId(),
      this.protectionId(),
      this.reloadKey(),
      this.canReview(),
    ]),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller.abort());
    effect(() => {
      const key = this.key();
      untracked(() => void this.pending.run(() => this.load(key)));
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

  private async load(key: string): Promise<void> {
    this.controller.abort();
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.agents.set(undefined);
    this.requests.set(undefined);
    this.error.set('');
    this.unavailable.set(false);
    if (!this.canReview()) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    try {
      const [agents, requests] = await Promise.all([
        this.api.agents(this.project(), this.connectionId(), signal),
        this.api.agentRequests(
          this.project(),
          this.connectionId(),
          this.protectionId(),
          signal,
        ),
      ]);
      if (signal.aborted || key !== this.key()) return;
      this.agents.set(agents.agents);
      this.requests.set(requests);
    } catch (error) {
      if (signal.aborted || key !== this.key()) return;
      // A host that does not offer agent access answers 404 or 503: show
      // nothing rather than an error on every visit.
      const status = (error as { status?: number } | null)?.status;
      if (status === 404 || status === 503) this.unavailable.set(true);
      else this.error.set(agentAccessError(error));
    } finally {
      if (!signal.aborted && key === this.key()) this.loading.set(false);
    }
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
      this.error.set('Use a note on one line, up to 256 UTF-8 bytes.');
      return;
    }
    await this.run(async (signal) => {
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
      this.error.set('Name the agent on one line, up to 64 UTF-8 bytes.');
      return;
    }
    await this.run(async (signal) => {
      await this.api.registerAgent(this.project(), name, signal);
      this.name.setValue('');
    });
  }

  protected async disable(agent: AccessAgent): Promise<void> {
    if (this.busy() || agent.state !== 'active') return;
    await this.run((signal) =>
      this.api
        .disableAgent(this.project(), agent, signal)
        .then(() => undefined),
    );
  }

  private run(change: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const done = this.change(change);
    this.pending.run(() => done);
    return done;
  }

  private async change(
    change: (signal: AbortSignal) => Promise<void>,
  ): Promise<void> {
    const key = this.key();
    const signal = this.controller.signal;
    this.busy.set(true);
    this.error.set('');
    try {
      await change(signal);
      if (!signal.aborted && key === this.key()) {
        this.note.setValue('');
        await this.load(key);
      }
    } catch (error) {
      if (!signal.aborted && key === this.key())
        this.error.set(agentAccessError(error));
    } finally {
      if (key === this.key()) this.busy.set(false);
    }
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
