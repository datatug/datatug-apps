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
import {
  Observable,
  catchError,
  firstValueFrom,
  map,
  of,
  switchMap,
  take,
} from 'rxjs';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { IProjectRef } from '../core/project-context';
import { IProjectBrief } from '../models/interfaces';
import { QueriesService } from '../queries/queries.service';
import { DatatugUserService } from '../services/base/datatug-user-service';
import { ProjectService } from '../services/project/project.service';

/** A personal DataTug cloud project: Firestore, no Space. Only these can be deleted or archived here. */
const isPersonalCloud = (ref: IProjectRef | undefined): ref is IProjectRef =>
  ref?.storeId === 'firestore' &&
  ref.spaceID === undefined &&
  ref.projectApi === undefined;

/** A Space-backed DataTug cloud project: `/space/{spaceID}/store/firestore/project/{projectID}`. */
const isSpaceCloud = (
  ref: IProjectRef | undefined,
): ref is IProjectRef & { readonly spaceID: string } =>
  ref?.storeId === 'firestore' && !!ref.spaceID;

/** The key of a Space project's brief in the user's index (backend `models4datatug.SpaceProjectBriefKey`). */
const spaceProjectBriefKey = (spaceID: string, projectID: string): string =>
  `${spaceID}:${projectID}`;

const errorCode = (error: unknown): string | undefined =>
  error instanceof HttpErrorResponse
    ? (error.error as { error?: { code?: string } } | null)?.error?.code
    : undefined;

const isNotEmptyRefusal = (error: unknown): boolean =>
  error instanceof HttpErrorResponse &&
  error.status === 409 &&
  errorCode(error) === 'project_not_empty';

/**
 * The project's ⋯ menu for a personal cloud project: Archive (or Unarchive) always, Delete only while the project
 * holds nothing. The server re-checks emptiness; a project that gained content in the meantime is offered Archive.
 *
 * For a Space-backed cloud project the menu shows only to the project's owner (the role on the user's brief):
 * Archive (or Unarchive) and Delete, always. Delete asks for the exact project title; retained history never blocks.
 */
@Component({
  selector: 'sneat-datatug-cloud-project-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonBadge, IonButton, IonIcon],
  template: `
    @if (archived()) {
      <ion-badge color="medium" data-testid="project-archived-badge"
        >Archived</ion-badge
      >
    }
    @if (showActions()) {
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
  // Resolved only for a cloud project (personal or Space): constructing these touches Firestore.
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly actionSheets = inject(ActionSheetController);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);

  protected readonly personal = computed(() =>
    isPersonalCloud(this.projectRef()),
  );
  protected readonly space = computed(() => isSpaceCloud(this.projectRef()));
  protected readonly busy = signal(false);

  /** Only a cloud project (personal or Space) reads the user's project list; other projects never touch it. */
  private readonly user = toSignal(
    toObservable(computed(() => this.personal() || this.space())).pipe(
      switchMap((cloud) =>
        cloud
          ? this.injector.get(DatatugUserService).datatugUserState
          : of(undefined),
      ),
    ),
  );

  /** The user's own brief of this project: keyed by project id, or by `spaceID:projectID` for a Space project. */
  private readonly brief = computed((): IProjectBrief | undefined => {
    const ref = this.projectRef();
    if (!ref) return undefined;
    const key = isSpaceCloud(ref)
      ? spaceProjectBriefKey(ref.spaceID, ref.projectId)
      : ref.projectId;
    return this.user()?.record?.datatug?.stores?.[ref.storeId]?.projects?.[key];
  });

  /** From the user's own project list, so it flips as soon as the API updates the brief. */
  readonly archived = computed(() => !!this.brief()?.archived);

  /** Only the owner of a Space project may archive or delete it; a member, or a user with no brief, sees no menu. */
  protected readonly spaceOwner = computed(
    () => this.space() && this.brief()?.role === 'owner',
  );

  protected readonly showActions = computed(
    () => this.personal() || this.spaceOwner(),
  );

  /**
   * The title Delete asks the owner to type: the page's, read from the project record the server compares with.
   * The brief's is a snapshot from create or join time, used only while the page has none.
   */
  private readonly confirmTitle = computed(
    () => this.projectTitle() || this.brief()?.title || '',
  );

  /** A 403 `not_owner` from a Space project endpoint: the brief's role was stale. Says so instead of logging. */
  private notOwnerRefusal(error: unknown): boolean {
    if (
      !(error instanceof HttpErrorResponse) ||
      error.status !== 403 ||
      errorCode(error) !== 'not_owner'
    ) {
      return false;
    }
    void this.toast(
      'Only the project owner can archive or delete this project.',
    );
    return true;
  }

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
    if (this.spaceOwner()) {
      await this.openSpaceActions();
      return;
    }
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

  private async openSpaceActions(): Promise<void> {
    if (this.busy()) return;
    const archived = this.archived();
    const sheet = await this.actionSheets.create({
      header: this.confirmTitle() || 'Project',
      subHeader: archived
        ? undefined
        : "Archive hides it from every member's lists. Members keep access, and you can restore it.",
      buttons: [
        {
          text: archived ? 'Unarchive project' : 'Archive project',
          handler: () => void this.setArchived(!archived),
        },
        {
          text: 'Delete project',
          role: 'destructive',
          handler: () => void this.confirmSpaceDelete(),
        },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    await sheet.present();
  }

  /** Delete of a Space project: the owner types the exact title; the Delete button refuses anything else. */
  async confirmSpaceDelete(): Promise<void> {
    const title = this.confirmTitle();
    const alert = await this.alerts.create({
      header: `Delete "${title}"?`,
      message:
        'This removes the project and all its data for every member. It cannot be undone. Type the project title to confirm.',
      inputs: [
        {
          name: 'title',
          type: 'text',
          placeholder: title,
          attributes: { 'data-testid': 'delete-project-confirm-title' },
        },
      ],
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: (data?: { title?: string }) => {
            const typed = data?.title ?? '';
            if (!title || typed !== title) {
              void this.toast(
                `Type the project title exactly ("${title}") to delete it.`,
              );
              return false; // Keeps the alert open: nothing is deleted.
            }
            void this.deleteSpace(typed);
            return true;
          },
        },
      ],
    });
    await alert.present();
  }

  async deleteSpace(confirmTitle: string): Promise<void> {
    const ref = this.projectRef();
    if (!isSpaceCloud(ref) || !this.spaceOwner() || this.busy()) return;
    this.busy.set(true);
    this.projects
      .deleteSpaceProject(ref.spaceID, ref.projectId, confirmTitle)
      .subscribe({
        next: () => {
          this.busy.set(false);
          void this.toast('Project deleted.');
          void this.router.navigateByUrl('/', { replaceUrl: true });
        },
        error: (error: unknown) => {
          this.busy.set(false);
          if (
            error instanceof HttpErrorResponse &&
            error.status === 400 &&
            errorCode(error) === 'confirm_title_mismatch'
          ) {
            void this.toast(
              'The title did not match the project title. Nothing was deleted.',
            );
            return;
          }
          if (error instanceof HttpErrorResponse && error.status === 404) {
            void this.toast('This project no longer exists.');
            void this.router.navigateByUrl('/', { replaceUrl: true });
            return;
          }
          if (this.notOwnerRefusal(error)) return;
          this.errorLogger.logError(error, 'Failed to delete the project');
        },
      });
  }

  async setArchived(archived: boolean): Promise<void> {
    const ref = this.projectRef();
    if (this.busy()) return;
    let request: Observable<void>;
    const space = isSpaceCloud(ref);
    if (isSpaceCloud(ref)) {
      if (!this.spaceOwner()) return;
      request = this.projects.setSpaceProjectArchived(
        ref.spaceID,
        ref.projectId,
        archived,
      );
    } else if (isPersonalCloud(ref)) {
      request = this.projects.setCloudProjectArchived(ref.projectId, archived);
    } else {
      return;
    }
    this.busy.set(true);
    request.subscribe({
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
        if (space && this.notOwnerRefusal(error)) return;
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
