import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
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
import { projectPageHref } from '../nav/project-page-href';
import { IProjectBrief } from '../models/interfaces';
import { QueriesService } from '../queries/queries.service';
import { DatatugUserService } from '../services/base/datatug-user-service';
import { ProjectService } from '../services/project/project.service';
import {
  formatGithubProjectApiKey,
  readGithubProjectId,
} from '@datatug/project-address';

import { ProjectMenuAction } from './project-menu-action';

const isGithub = (ref: IProjectRef | undefined): boolean =>
  !!ref && ['github', 'github.com'].includes(ref.storeId);

/** A personal DataTug cloud project: Firestore, no Space. */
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
 * The project's ⋯ menu for a personal cloud project: Archive (or Restore) always, Delete only while the project
 * holds nothing. The server re-checks emptiness; a project that gained content in the meantime is offered Archive.
 *
 * For a Space-backed cloud project the menu shows only to the project's owner (the role on the user's brief):
 * Archive (or Restore) only. Deleting a Space project is postponed: the Space it lives in cannot be deleted until
 * every sneat.app module that may hold data in it can clean that data up.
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
    @if (showActions() && !badgeOnly()) {
      <ion-button
        [attr.aria-label]="menuLink() ? 'Project menu' : 'Project actions'"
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
  /**
   * A bounded navigation mode for the project overview header: the ⋯ button opens the Project menu (where this
   * component's lifecycle menu still lives) instead of opening the lifecycle sheet in place. It is offered for any
   * supported cloud/GitHub project reference, not only to a project owner, and never converts a local reference into
   * a cloud mutation.
   */
  readonly menuLink = input(false);
  /** Only the Archived badge, for a page header whose ⋯ menu is the project header menu. */
  readonly badgeOnly = input(false);
  readonly extraActions = input<readonly ProjectMenuAction[]>([]);

  private readonly projects = inject(ProjectService);
  // Resolved only for a cloud project (personal or Space): constructing these touches Firestore.
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly actionSheets = inject(ActionSheetController);
  private readonly alerts = inject(AlertController);
  private readonly toasts = inject(ToastController);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);

  protected readonly personal = computed(() =>
    isPersonalCloud(this.projectRef()),
  );
  protected readonly space = computed(() => isSpaceCloud(this.projectRef()));
  protected readonly busy = signal(false);

  /** Cloud and GitHub menus use the authenticated user's registered project brief. */
  private readonly user = toSignal(
    toObservable(
      computed(
        () => this.personal() || this.space() || isGithub(this.projectRef()),
      ),
    ).pipe(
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
    let key = isSpaceCloud(ref)
      ? spaceProjectBriefKey(ref.spaceID, ref.projectId)
      : ref.projectId;
    if (isGithub(ref)) {
      const address = readGithubProjectId(ref.projectId);
      if (!address.ok) return undefined;
      key = formatGithubProjectApiKey({
        repo: address.id.repo,
        org: address.id.org,
        folder: address.id.folder,
      });
    }
    return this.user()?.record?.datatug?.stores?.[
      isGithub(ref) ? 'github.com' : ref.storeId
    ]?.projects?.[key];
  });

  /** From the user's own project list, so it flips as soon as the API updates the brief. */
  readonly archived = computed(() => !!this.brief()?.archived);

  private readonly actionScope = computed(() =>
    JSON.stringify([
      this.projectRef(),
      this.user()?.status,
      this.user()?.user?.uid,
      this.brief()?.role,
      this.archived(),
    ]),
  );

  private captureScope(): () => boolean {
    const scope = this.actionScope();
    return () => !this.destroy.destroyed && scope === this.actionScope();
  }

  /** Only the owner of a Space project may archive it; a member, or a user with no brief, sees no menu. */
  protected readonly spaceOwner = computed(
    () => this.space() && this.brief()?.role === 'owner',
  );

  private readonly menuSupported = computed(() => {
    const ref = this.projectRef();
    return (
      !!ref && (isPersonalCloud(ref) || isSpaceCloud(ref) || isGithub(ref))
    );
  });

  readonly showActions = computed(() =>
    this.menuLink()
      ? this.menuSupported()
      : this.personal() ||
        this.spaceOwner() ||
        (isGithub(this.projectRef()) && !!this.brief()),
  );

  /** The Space menu's header: the page's title, or the brief's snapshot from create or join time while the page has none. */
  private readonly menuTitle = computed(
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
    void this.toast('Only the project owner can archive this project.');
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
    effect(() => {
      this.actionScope();
      this.busy.set(false);
    });
  }

  protected async openActions(): Promise<void> {
    if (this.menuLink()) {
      const ref = this.projectRef();
      if (!ref || !this.menuSupported()) return;
      void this.router.navigateByUrl(projectPageHref(ref, 'settings'));
      return;
    }
    const current = this.captureScope();
    if (isGithub(this.projectRef()) && this.brief()) {
      if (this.busy()) return;
      const archived = this.archived();
      const sheet = await this.actionSheets.create({
        header: this.projectTitle() || 'Project',
        subHeader:
          'Archive hides this project from your active DataTug list. The GitHub repository, references, access and execution stay unchanged. Restore returns it to your active list.',
        buttons: [
          ...this.extraActions(),
          {
            text: archived ? 'Restore project' : 'Archive project',
            handler: () => {
              if (current() && this.showActions())
                void this.setArchived(!archived, current);
            },
          },
          { text: 'Cancel', role: 'cancel' },
        ],
      });
      if (current()) await sheet.present();
      return;
    }
    if (this.spaceOwner()) {
      await this.openSpaceActions();
      return;
    }
    const ref = this.projectRef();
    if (!current() || !isPersonalCloud(ref) || this.busy()) return;
    this.busy.set(true);
    const empty =
      this.environmentCount() === 0 && (await this.projectIsEmpty(ref));
    if (!current()) return;
    this.busy.set(false);
    const archived = this.archived();
    const sheet = await this.actionSheets.create({
      header: this.projectTitle() || 'Project',
      buttons: [
        ...this.extraActions(),
        {
          text: archived ? 'Restore project' : 'Archive project',
          handler: () => {
            if (current()) void this.setArchived(!archived, current);
          },
        },
        ...(empty
          ? [
              {
                text: 'Delete project',
                role: 'destructive',
                handler: () => {
                  if (current()) void this.confirmDelete(current);
                },
              },
            ]
          : []),
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    if (current()) await sheet.present();
  }

  async confirmDelete(current = this.captureScope()): Promise<void> {
    if (!current()) return;
    const alert = await this.alerts.create({
      header: `Delete "${this.projectTitle() || 'this project'}"?`,
      message: 'It will be removed permanently. This cannot be undone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Delete',
          role: 'destructive',
          handler: () => {
            if (current()) void this.delete(current);
          },
        },
      ],
    });
    if (current()) await alert.present();
  }

  async delete(current = this.captureScope()): Promise<void> {
    const ref = this.projectRef();
    if (!current() || !isPersonalCloud(ref) || this.busy()) return;
    this.busy.set(true);
    this.projects.deleteCloudProject(ref.projectId).subscribe({
      next: () => {
        if (!current()) return;
        this.busy.set(false);
        void this.toast('Project deleted.');
        void this.router.navigateByUrl('/', { replaceUrl: true });
      },
      error: (error: unknown) => {
        if (!current()) return;
        this.busy.set(false);
        if (isNotEmptyRefusal(error)) {
          void this.offerArchiveInstead(current);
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
    const current = this.captureScope();
    if (this.busy()) return;
    const archived = this.archived();
    const sheet = await this.actionSheets.create({
      header: this.menuTitle() || 'Project',
      subHeader: archived
        ? undefined
        : "Archive hides it from every member's lists. Members keep access, and you can restore it.",
      buttons: [
        ...this.extraActions(),
        {
          text: archived ? 'Restore project' : 'Archive project',
          handler: () => {
            if (current()) void this.setArchived(!archived, current);
          },
        },
        { text: 'Cancel', role: 'cancel' },
      ],
    });
    if (current()) await sheet.present();
  }

  async setArchived(
    archived: boolean,
    current = this.captureScope(),
  ): Promise<void> {
    const ref = this.projectRef();
    if (!current() || this.busy()) return;
    let request: Observable<void>;
    const space = isSpaceCloud(ref);
    if (isSpaceCloud(ref)) {
      if (!this.spaceOwner()) return;
      request = this.projects.setSpaceProjectArchived(
        ref.spaceID,
        ref.projectId,
        archived,
      );
    } else if (ref && isGithub(ref) && this.brief()) {
      request = this.projects.setGithubProjectArchived(ref, archived);
    } else if (isPersonalCloud(ref)) {
      request = this.projects.setCloudProjectArchived(ref.projectId, archived);
    } else {
      return;
    }
    this.busy.set(true);
    request.subscribe({
      next: () => {
        if (!current()) return;
        this.busy.set(false);
        void this.toast(
          archived
            ? 'Project archived. It is listed under Archived in your projects.'
            : 'Project restored.',
        );
      },
      error: (error: unknown) => {
        if (!current()) return;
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

  private async offerArchiveInstead(current: () => boolean): Promise<void> {
    if (!current()) return;
    const alert = await this.alerts.create({
      header: 'This project is not empty',
      message:
        'It has saved content, so it cannot be deleted. Archive it instead to set it aside and keep everything.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        {
          text: 'Archive',
          handler: () => {
            if (current()) void this.setArchived(true, current);
          },
        },
      ],
    });
    if (current()) await alert.present();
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
