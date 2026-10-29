import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, Injector, OnInit, effect, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonSpinner, IonTitle, IonToolbar, ModalController } from '@ionic/angular';
import { firstValueFrom, Subscription } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AgentContextService } from '@sneat/datatug-semantic';
import { projectItemScope } from '../lifecycle/project-item-scope';
import { agentBaseUrl } from '../../services/repo/agent-url';
import { equalProjectRef, IProjectRef } from '../../core/project-context';
import { projectPageHref } from '../../nav/project-page-href';
import { DatatugBoardService } from '../../board/core/datatug-board.service';
import { ProjectContextService } from '../../services/project/project-context.service';

@Component({
  selector: 'sneat-datatug-local-board-create-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonSpinner, IonTitle, IonToolbar],
  template: `<ion-header><ion-toolbar color="light"><ion-title>New board</ion-title><ion-buttons slot="end"><ion-button (click)="cancel()" [disabled]="busy() && !stale()">Close</ion-button></ion-buttons></ion-toolbar></ion-header>
    <ion-content class="ion-padding">
      <ion-item><ion-input label="Board name" labelPlacement="stacked" [maxlength]="120" [(ngModel)]="name" [disabled]="busy()" (keyup.enter)="create()" /></ion-item>
      @if (stale()) { <p role="status">The page or identity changed. Close this dialog and check Boards in the original project; a pending write may have completed.</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <ion-button (click)="create()" [disabled]="busy() || submitted() || !name.trim()">@if (busy()) { <ion-spinner slot="start" /> }{{ busy() ? 'Creating…' : 'Create board' }}</ion-button>
    </ion-content>`,
})
export class LocalBoardCreateDialogComponent implements OnInit {
  projectRef?: IProjectRef;
  modalId = '';
  pendingChanged?: (pending: boolean) => void;
  name = '';
  readonly busy = signal(false);
  // The endpoint allocates a fresh ID on every POST. Never replay an uncertain write.
  readonly submitted = signal(false);
  readonly error = signal('');
  readonly stale = signal(false);
  private readonly boards = inject(DatatugBoardService);
  private readonly context = inject(ProjectContextService);
  private readonly modals = inject(ModalController);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly auth = inject(SneatAuthStateService, {optional: true});
  private readonly scope = projectItemScope(() => this.context.current, () => this.router.url);
  private admittedScope = '';
  private admittedAgent = '';
  private acceptedRef?: IProjectRef;
  private invalidated = false;
  private closing = false;
  private ownSuccessDismissal = false;
  private routeChanged = false;
  private contextChanged = false;

  constructor() {
    effect(() => {
      if (this.admittedScope && (this.admittedScope !== this.scope() || this.admittedAgent !== this.agentIdentity())) this.invalidate();
    });
    this.router.events.pipe(takeUntilDestroyed(this.destroy)).subscribe(event => {
      if (event instanceof NavigationStart) { this.routeChanged = true; this.invalidate(); }
    });
    this.context.current$.pipe(takeUntilDestroyed(this.destroy)).subscribe(ref => {
      if (this.acceptedRef && !equalProjectRef(ref, this.acceptedRef)) { this.contextChanged = true; this.invalidate(); }
    });
    this.destroy.onDestroy(() => this.invalidate());
  }
  ngOnInit(): void {
    this.acceptedRef = this.projectRef && {...this.projectRef};
    this.admittedScope = this.scope();
    this.admittedAgent = this.agentIdentity();
  }
  private agentIdentity(): string {
    const ref = this.acceptedRef;
    return JSON.stringify(ref ? this.injector.get(AgentContextService, null)?.contextFor(agentBaseUrl(ref.storeId)).info() : undefined) ?? '';
  }
  private current(): boolean {
    return !this.destroy.destroyed && !this.invalidated && !!this.modalId &&
      equalProjectRef(this.acceptedRef, this.projectRef) && equalProjectRef(this.acceptedRef, this.context.current) &&
      this.admittedScope === this.scope() && this.admittedAgent === this.agentIdentity();
  }
  private invalidate(): void {
    this.invalidated = true;
    this.stale.set(true);
    this.pendingChanged?.(false);
  }
  @HostListener('document:ionModalWillDismiss', ['$event'])
  protected modalWillDismiss(event: Event): void {
    if (event.target instanceof HTMLElement && event.target.id === this.modalId) {
      this.closing = true;
      this.invalidate();
    }
  }
  async cancel(): Promise<void> {
    if ((this.busy() && !this.stale()) || !this.modalId) return;
    this.closing = true;
    this.invalidate();
    await this.modals.dismiss(undefined, 'cancel', this.modalId);
  }
  async create(): Promise<void> {
    const ref = this.acceptedRef;
    if (!ref || this.busy() || this.submitted() || !this.name.trim() || this.closing) return;
    if (!this.current()) { this.error.set('The project, page or account changed. Close this dialog and check Boards.'); return; }
    // Ionic can destroy the component before dismiss() settles. These fences
    // belong to this operation and remain live through its final navigation decision.
    const lifetime = new Subscription();
    let operationCurrent = true;
    lifetime.add(this.router.events.subscribe(event => { if (event instanceof NavigationStart) operationCurrent = false; }));
    lifetime.add(this.context.current$.subscribe(next => { if (!equalProjectRef(ref, next)) operationCurrent = false; }));
    let actorReady = false, actor = '';
    lifetime.add(this.auth?.authState.subscribe(state => {
      const next = JSON.stringify([state.status, state.user?.uid]);
      if (actorReady && next !== actor) operationCurrent = false;
      actorReady = true; actor = next;
    }));
    this.busy.set(true); this.submitted.set(true); this.pendingChanged?.(true); this.error.set('');
    let confirmed = false;
    try {
      // Unsubscribing or closing a dialog cannot cancel a durable server write.
      const board = await firstValueFrom(this.boards.createNewBoard({projectRef: ref, name: this.name.trim()}));
      if (!operationCurrent || !this.current() || this.closing) return;
      if (!board.id) throw new Error('Missing board identity');
      confirmed = true;
      this.ownSuccessDismissal = true;
      const dismissed = await this.modals.dismiss(board, 'created', this.modalId);
      // Our own willDismiss is expected here; all route/identity fences still apply.
      if (!operationCurrent || !this.ownSuccessDismissal || this.routeChanged || this.contextChanged || !equalProjectRef(ref, this.projectRef) || !equalProjectRef(ref, this.context.current) ||
          this.admittedScope !== this.scope() || this.admittedAgent !== this.agentIdentity()) return;
      if (!dismissed) throw new Error('The created board dialog could not close');
      if (!(await this.router.navigateByUrl(projectPageHref(ref, ['board', board.id]), {replaceUrl: true}))) throw new Error('Board navigation was canceled');
    } catch {
      if (this.current() && !this.closing) this.error.set(confirmed ? 'The board was created. Close this dialog and open Boards to find it.' : 'The create outcome is unknown. Close this dialog and reload Boards to check whether it was created before starting another create.');
    } finally {
      lifetime.unsubscribe();
      if (this.current() && !this.closing) { this.busy.set(false); this.pendingChanged?.(false); }
    }
  }
}
