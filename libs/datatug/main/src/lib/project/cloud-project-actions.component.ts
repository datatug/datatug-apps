import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  IonBadge,
  IonButton,
  IonIcon,
  ToastController,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { ellipsisVertical } from 'ionicons/icons';
import { catchError, firstValueFrom, map, of, switchMap, take } from 'rxjs';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { IProjectRef } from '../core/project-context';
import { QueriesService } from '../queries/queries.service';
import { DatatugUserService } from '../services/base/datatug-user-service';
import { ProjectService } from '../services/project/project.service';

/** A personal DataTug cloud project: Firestore, no Space. Only these can be deleted or archived here. */
const isPersonalCloud = (ref: IProjectRef | undefined): ref is IProjectRef =>
  ref?.storeId === 'firestore' &&
  ref.spaceID === undefined &&
  ref.projectApi === undefined;

const isNotEmptyRefusal = (error: unknown): boolean =>
  error instanceof HttpErrorResponse &&
  error.status === 409 &&
  (error.error as { error?: { code?: string } } | null)?.error?.code ===
    'project_not_empty';

/**
 * The project's ⋯ menu for a personal cloud project: Archive (or Unarchive) always, Delete only while the project
 * holds nothing. The server re-checks emptiness; a project that gained content in the meantime is offered Archive.
 */
@Component({
  selector: 'sneat-datatug-cloud-project-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonBadge, IonButton, IonIcon],
  template: `
    @if (personal()) {
      @if (archived()) {
        <ion-badge color="medium" data-testid="project-archived-badge"
          >Archived</ion-badge
        >
      }
      <ion-button
        aria-label="Project actions"
        data-testid="project-actions"
        [disabled]="busy()"
        (click)="openActions()"
        ><ion-icon slot="icon-only" name="ellipsis-vertical"
      /></ion-button>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
  `,
})
export class CloudProjectActionsComponent {
  readonly projectRef = input<IProjectRef>();
  readonly projectTitle = input('');
  /** The environments the page loaded; undefined while loading. Delete needs a loaded, empty list. */
  readonly environmentCount = input<number | undefined>(undefined);

  private readonly projects = inject(ProjectService);
  // Resolved only for a personal cloud project: constructing these touches Firestore.
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly actionSheets = inject(ActionSheetController);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);

  protected readonly personal = computed(() =>
    isPersonalCloud(this.projectRef()),
  );
  protected readonly busy = signal(false);

  /** Only a personal cloud project reads the user's project list; other projects never touch it. */
  private readonly user = toSignal(
    toObservable(this.personal).pipe(
      switchMap((personal) =>
        personal
          ? this.injector.get(DatatugUserService).datatugUserState
          : of(undefined),
      ),
    ),
  );

  /** From the user's own project list, so it flips as soon as the API updates the brief. */
  readonly archived = computed(() => {
    const ref = this.projectRef();
    return !!(
      ref &&
      this.user()?.record?.datatug?.stores?.[ref.storeId]?.projects?.[
        ref.projectId
      ]?.archived
    );
  });

  /**
   * Whether the root query folder is empty, the client's half of the server's check (`delete_project`): an emptied
   * queries/~ document counts as empty there too. Environments come from the page; the server checks the rest
   * (boards, entities, other folders) and answers 409 if any exist. Read when the menu opens.
   */
  private projectIsEmpty(ref: IProjectRef): Promise<boolean> {
    return firstValueFrom(
      this.injector
        .get(QueriesService)
        .getQueriesFolder(ref, '~', 'shared')
        .pipe(
          take(1),
          map((folder) => !folder?.items?.length && !folder?.folders?.length),
          catchError(() => of(false)),
        ),
    );
  }

  constructor() {
    addIcons({ ellipsisVertical });
  }

  protected async openActions(): Promise<void> {
    const ref = this.projectRef();
    if (!isPersonalCloud(ref) || this.busy()) return;
    this.busy.set(true);
    const empty =
      this.environmentCount() === 0 && (await this.projectIsEmpty(ref));
    this.busy.set(false);
    const archived = this.archived();
    const sheet = await this.actionSheets.create({
      header: this.projectTitle() || 'Project',
      buttons: [
        {
          text: archived ? 'Unarchive project' : 'Archive project',
          handler: () => void this.setArchived(!archived),
        },
        ...(empty
          ? [
              {
                text: 'Delete project',
                role: 'destructive',
                handler: () => void this.confirmDelete(),
              },
            ]
          : []),
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  async confirmDelete(): Promise<void> {
    const alert = await this.alerts.create({
      header: `Delete "${this.projectTitle() || 'this project'}"?`,
      message: 'It will be removed permanently. This cannot be undone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => void this.delete(),
        },
      ],
    });
    await alert.present();
  }

  async delete(): Promise<void> {
    const ref = this.projectRef();
    if (!isPersonalCloud(ref) || this.busy()) return;
    this.busy.set(true);
    this.projects.deleteCloudProject(ref.projectId).subscribe({
      next: () => {
        this.busy.set(false);
        void this.toast('Project deleted.');
        void this.router.navigateByUrl('/', { replaceUrl: true });
      },
      error: (error: unknown) => {
        this.busy.set(false);
        if (isNotEmptyRefusal(error)) {
          void this.offerArchiveInstead();
          return;
        }
        if (error instanceof HttpErrorResponse && error.status === 404) {
          // Already gone (deleted in another tab, or no longer shared with this user).
          void this.toast('This project no longer exists.');
          void this.router.navigateByUrl('/', { replaceUrl: true });
          return;
        }
        this.errorLogger.logError(error, 'Failed to delete the project');
      },
    });
  }

  async setArchived(archived: boolean): Promise<void> {
    const ref = this.projectRef();
    if (!isPersonalCloud(ref) || this.busy()) return;
    this.busy.set(true);
    this.projects.setCloudProjectArchived(ref.projectId, archived).subscribe({
      next: () => {
        this.busy.set(false);
        void this.toast(
          archived
            ? 'Project archived. It is listed under Archived in your projects.'
            : 'Project restored.',
        );
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.errorLogger.logError(
          error,
          archived
            ? 'Failed to archive the project'
            : 'Failed to restore the project',
        );
      },
    });
  }

  private async offerArchiveInstead(): Promise<void> {
    const alert = await this.alerts.create({
      header: 'This project is not empty',
      message:
        'It has saved content, so it cannot be deleted. Archive it instead to set it aside and keep everything.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Archive', handler: () => void this.setArchived(true) },
      ],
    });
    await alert.present();
  }

  private async toast(message: string): Promise<void> {
    try {
      const toast = await this.toasts.create({
        message,
        duration: 6000,
        position: 'top',
        buttons: [{ text: 'Close', role: 'cancel' }],
      });
      await toast.present();
    } catch {
      // A toast that cannot show changes nothing about the outcome.
    }
  }
}
