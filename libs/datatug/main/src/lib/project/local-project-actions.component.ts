import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { EMPTY, map, of, switchMap } from 'rxjs';
import { addIcons } from 'ionicons';
import { ellipsisVertical } from 'ionicons/icons';
import { agentBaseUrl } from '../services/repo/agent-url';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActionSheetController,
  IonBadge,
  IonButton,
  IonIcon,
} from '@ionic/angular';
import { IProjectRef } from '../core/project-context';
import { ProjectMenuAction } from './project-menu-action';
import {
  LocalProjectApiService,
  localProjectStoreId,
} from '../services/project/local-project-api.service';

@Component({
  selector: 'sneat-datatug-local-project-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonBadge, IonButton, IonIcon],
  template: `@if (available()) {
      @if (archived()) {
        <ion-badge color="medium">Archived</ion-badge>
      }
      @if (!badgeOnly()) {
        <ion-button
          aria-label="Local project actions"
          [disabled]="busy()"
          (click)="open()"
          ><ion-icon name="ellipsis-vertical" slot="icon-only"
        /></ion-button>
      }
    }
    @if (error()) {
      <span role="alert">{{ error() }}</span>
    }`,
  styles: ':host { display: inline-flex; align-items: center; gap: 4px; }',
})
export class LocalProjectActionsComponent {
  readonly projectRef = input<IProjectRef>();
  readonly projectTitle = input('');
  /** Only the Archived badge, for a page header whose ⋯ menu is the project header menu. */
  readonly badgeOnly = input(false);
  readonly extraActions = input<readonly ProjectMenuAction[]>([]);
  readonly archived = signal(false);
  readonly available = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly injector = inject(Injector);
  private readonly destroy = inject(DestroyRef);
  private readonly sheets = inject(ActionSheetController);
  private readonly agent = inject(AgentContextService, { optional: true });
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  private readonly account = toSignal(this.auth?.authState ?? of(undefined));
  private readonly scope = computed(() => {
    const ref = this.local();
    return JSON.stringify([
      ref,
      this.account()?.user?.uid,
      ref
        ? this.agent?.contextFor(agentBaseUrl(ref.storeId)).securityContextId()
        : undefined,
    ]);
  });
  private readonly local = computed(() => {
    const ref = this.projectRef();
    return ref &&
      !ref.spaceID &&
      (ref.projectApi === undefined || ref.projectApi === 'local') &&
      localProjectStoreId(ref.storeId)
      ? ref
      : undefined;
  });
  private generation = 0;
  private readonly acceptedScope = signal<string | undefined>(undefined);
  private readonly operation = signal<
    | {
        readonly id: string;
        readonly archived: boolean;
        readonly scope: string;
      }
    | undefined
  >(undefined);
  constructor() {
    addIcons({ ellipsisVertical });
    effect(() => {
      const ref = this.local();
      const scope = this.scope();
      const generation = ++this.generation;
      untracked(() => {
        this.available.set(false);
        this.busy.set(false);
        this.error.set('');
        this.operation.set(undefined);
        if (!ref) return;
        this.injector
          .get(LocalProjectApiService)
          .registry(ref.storeId)
          .pipe(takeUntilDestroyed(this.destroy))
          .subscribe({
            next: (registry) => {
              if (generation !== this.generation || scope !== this.scope())
                return;
              this.acceptedScope.set(scope);
              const project = registry.projects.find(
                (p) => p.id === ref.projectId,
              );
              this.available.set(!!project && registry.canArchive);
              this.archived.set(project?.archived === true);
            },
            error: () => {
              if (generation === this.generation && scope === this.scope())
                this.available.set(false);
            },
          });
      });
    });
  }
  async open(): Promise<void> {
    const ref = this.local(),
      generation = this.generation,
      scope = this.scope();
    if (
      !ref ||
      scope !== this.acceptedScope() ||
      !this.available() ||
      this.busy()
    )
      return;
    const archived = !this.archived();
    const sheet = await this.sheets.create({
      header: this.projectTitle() || ref.projectId,
      subHeader:
        'Archive hides this project from active lists. References, access and execution are preserved. Restore returns it to active lists.',
      buttons: [
        ...this.extraActions(),
        {
          text: archived ? 'Archive project' : 'Restore project',
          handler: () => {
            if (generation === this.generation && scope === this.scope())
              this.change(archived);
          },
        },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    if (generation === this.generation && scope === this.scope())
      await sheet.present();
  }
  private change(archived: boolean): void {
    const ref = this.local(),
      generation = this.generation,
      scope = this.scope();
    if (
      !ref ||
      scope !== this.acceptedScope() ||
      !this.available() ||
      this.busy()
    )
      return;
    let operation = this.operation();
    if (
      !operation ||
      operation.archived !== archived ||
      operation.scope !== scope
    ) {
      operation = { id: crypto.randomUUID(), archived, scope };
      this.operation.set(operation);
    }
    this.busy.set(true);
    this.error.set('');
    this.injector
      .get(LocalProjectApiService)
      .archive(ref.storeId, ref.projectId, archived, operation.id)
      .pipe(
        // A replay acknowledges its historical command. Current registry state
        // decides the badge if another tab has since restored the project.
        switchMap(() =>
          generation === this.generation && scope === this.scope()
            ? this.injector.get(LocalProjectApiService).registry(ref.storeId)
            : EMPTY,
        ),
        map((registry) => {
          const project = registry.projects.find(
            (item) => item.id === ref.projectId,
          );
          if (!project)
            throw new Error('Current project state is unavailable.');
          return { project, canArchive: registry.canArchive };
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: ({ project, canArchive }) => {
          if (generation === this.generation && scope === this.scope()) {
            this.available.set(canArchive);
            this.archived.set(project.archived === true);
            this.busy.set(false);
            this.operation.set(undefined);
          }
        },
        error: () => {
          if (generation === this.generation && scope === this.scope()) {
            this.busy.set(false);
            this.error.set(
              'The archive result was not confirmed. Reopen the action to retry the same request.',
            );
          }
        },
      });
  }
}
