import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  Injector,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonIcon,
  IonItemDivider,
  IonLabel,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  chevronDownOutline,
  chevronUpOutline,
  closeOutline,
} from 'ionicons/icons';
import { Subscription } from 'rxjs';
import {
  IProjectRef,
  isSharedProjectRef,
} from '../../../../core/project-context';
import { projectPageHref } from '../../../../nav/project-page-href';
import { QueriesUiService } from '../../../../queries/queries-ui.service';
import { ProjectQueryApiService } from '../../../../services/project/project-query-api.service';
import { currentUiLanguage } from '../../../home/intro-video';
import { VideoThumbComponent } from '../../../home/video-thumb/video-thumb.component';
import { ProjectIntroPanelStateService } from './project-intro-panel-state.service';
import {
  PROJECT_INTRO_VIDEOS,
  configuredIntroVideoSet,
  introVideoFromSet,
} from './project-intro-videos';

addIcons({ chevronDownOutline, chevronUpOutline, closeOutline });

/** The CLI docs the CLI stage links to (the same page the rest of the app links). */
export const DATATUG_CLI_DOCS_URL = 'https://datatug.io/apps/cli/';

interface IntroStage {
  readonly id: string;
  readonly label: string;
  readonly link?: UrlTree;
  readonly href?: string;
  readonly action?: () => void;
}

/**
 * The Overview's "What you can do and where to start" panel for a DataTug Cloud Space project (journey REQ
 * video-panel, video-panel-state, video-panel-config). One card, an `ion-item-divider color="light"` header and no
 * card inside it. Expanded it shows the film (click-to-load `VideoThumbComponent`: a local poster, nothing from
 * YouTube before the click, `youtube-nocookie.com` after) and the list of stages 2–8, each linking to where it
 * starts; collapsed it is the header bar alone; hidden it is absent. Off entirely, with no request, when no
 * Overview film is configured, and for GitHub and agent-served projects.
 */
@Component({
  selector: 'sneat-datatug-project-intro-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonIcon,
    IonItemDivider,
    IonLabel,
    VideoThumbComponent,
  ],
  styles: `
    .intro-body {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 16px;
      align-items: start;
    }
    @media (min-width: 768px) {
      .intro-body {
        grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      }
    }
    .film {
      position: relative;
      width: 100%;
    }
    .stages {
      margin: 0;
      padding-left: 1.4em;
      line-height: 1.9;
    }
    .stages a {
      cursor: pointer;
    }
    .cli-follow-up {
      margin: 8px 0 0;
    }
  `,
  template: `
    @if (visible()) {
      <ion-card class="project-intro-panel" data-testid="project-intro-panel">
        <ion-item-divider color="light">
          <ion-label>What you can do and where to start</ion-label>
          @if (expanded()) {
            <ion-button
              slot="end"
              fill="clear"
              size="small"
              aria-label="Collapse the getting started panel"
              data-testid="project-intro-collapse"
              (click)="panel.set('collapsed')"
              ><ion-icon name="chevron-up-outline" aria-hidden="true"
            /></ion-button>
          } @else {
            <ion-button
              slot="end"
              fill="clear"
              size="small"
              aria-label="Expand the getting started panel"
              data-testid="project-intro-expand"
              (click)="panel.set('expanded')"
              ><ion-icon name="chevron-down-outline" aria-hidden="true"
            /></ion-button>
          }
          <ion-button
            slot="end"
            fill="clear"
            size="small"
            aria-label="Hide the getting started panel"
            data-testid="project-intro-hide"
            (click)="panel.set('hidden')"
            ><ion-icon name="close-outline" aria-hidden="true"
          /></ion-button>
        </ion-item-divider>
        @if (expanded() && film(); as video) {
          <ion-card-content class="intro-body">
            <div
              class="film"
              [style.aspect-ratio]="
                video.posterWidth + ' / ' + video.posterHeight
              "
            >
              <sneat-datatug-video-thumb [video]="video" />
            </div>
            <ol class="stages" start="2" data-testid="project-intro-stages">
              @for (stage of stages(); track stage.id) {
                <li [attr.data-stage]="stage.id">
                  @if (stage.link) {
                    <a [routerLink]="stage.link">{{ stage.label }}</a>
                  } @else if (stage.href) {
                    <a [href]="stage.href" target="_blank" rel="noopener">{{
                      stage.label
                    }}</a>
                  } @else if (stage.action) {
                    <a
                      role="button"
                      tabindex="0"
                      (click)="stage.action()"
                      (keydown.enter)="stage.action()"
                      >{{ stage.label }}</a
                    >
                  } @else {
                    {{ stage.label }}
                  }
                </li>
              }
            </ol>
            @if (cliFollowUp(); as next) {
              <p
                class="cli-follow-up"
                data-testid="project-intro-cli-follow-up"
              >
                Next: use the web UI with the CLI server
                <a
                  [href]="'https://youtu.be/' + next.id"
                  target="_blank"
                  rel="noopener"
                  >{{ next.title }}</a
                >
              </p>
            }
          </ion-card-content>
        }
      </ion-card>
    }
  `,
})
export class ProjectIntroPanelComponent {
  private readonly config = inject(PROJECT_INTRO_VIDEOS);
  protected readonly panel = inject(ProjectIntroPanelStateService);
  private readonly router = inject(Router);
  /** Resolved on the New query click only: the Overview never builds the query UI for a panel it may not show. */
  private readonly injector = inject(Injector);
  private readonly projectQueries = inject(ProjectQueryApiService);

  readonly projectRef = input<IProjectRef | undefined>();

  private readonly overviewSet = configuredIntroVideoSet(this.config.overview);
  private readonly followUpSet = configuredIntroVideoSet(
    this.config.cliFollowUp,
  );
  private readonly language = currentUiLanguage();

  protected readonly film = computed(() =>
    this.overviewSet
      ? introVideoFromSet(this.overviewSet, this.language)
      : undefined,
  );
  protected readonly cliFollowUp = computed(() =>
    this.followUpSet
      ? introVideoFromSet(this.followUpSet, this.language)
      : undefined,
  );
  /** GitHub and agent-served projects never show it: its stage links do not apply to them. */
  private readonly applies = computed(() => {
    const ref = this.projectRef();
    return !!ref && isSharedProjectRef(ref) && !!this.film();
  });
  protected readonly visible = computed(
    () => this.applies() && this.panel.state() !== 'hidden',
  );
  protected readonly expanded = computed(
    () => this.panel.state() === 'expanded',
  );
  /** The project's first database, for the "Browse its tables" stage; the Databases tab until it is known. */
  private readonly firstConnectionId = signal<string | undefined>(undefined);
  private catalogRead?: Subscription;

  protected readonly stages = computed((): readonly IntroStage[] => {
    const ref = this.projectRef();
    if (!ref) return [];
    // A page the project address does not support yet resolves to '/': such a stage shows as text, not a dead link.
    // (`chat` and `browser-db/…` for Space projects arrive with REQ space-project-routes-and-overview.)
    const page = (path: string) => {
      const href = projectPageHref(ref, path);
      return href === '/' ? undefined : this.router.parseUrl(href);
    };
    const databasesTab = this.router.parseUrl(
      `${projectPageHref(ref, 'overview')}#tab=databases`,
    );
    const connection = this.firstConnectionId();
    return [
      {
        id: 'add-database',
        label: 'Add a database',
        link: databasesTab,
      },
      {
        id: 'browse',
        label: 'Browse its tables and rows',
        link: (connection && page(`browser-db/${connection}`)) || databasesTab,
      },
      {
        id: 'new-query',
        label: 'Create your first query',
        action: () =>
          void this.injector.get(QueriesUiService).openNewQuery(ref),
      },
      { id: 'boards', label: 'Put it on a dashboard', link: page('boards') },
      { id: 'chat', label: 'Ask chat about the data', link: page('chat') },
      {
        id: 'cli',
        label:
          'Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the DataTug CLI',
        href: DATATUG_CLI_DOCS_URL,
      },
      {
        id: 'share',
        label: 'Share the project with a friend',
        link: page('share'),
      },
    ];
  });

  constructor() {
    effect(() => {
      const ref = this.projectRef();
      const read = this.applies() && this.expanded();
      untracked(() => this.readFirstConnection(read ? ref : undefined));
    });
  }

  private readFirstConnection(ref: IProjectRef | undefined): void {
    this.catalogRead?.unsubscribe();
    this.catalogRead = undefined;
    if (!ref) return;
    this.catalogRead = this.projectQueries
      .connectionCatalog<{ connections?: readonly { id?: unknown }[] }>(ref)
      .subscribe({
        next: (catalog) => {
          const id = catalog?.connections?.find(
            (entry) =>
              typeof entry?.id === 'string' &&
              /^[A-Za-z0-9_-]+$/.test(entry.id),
          )?.id as string | undefined;
          this.firstConnectionId.set(id);
        },
        error: () => this.firstConnectionId.set(undefined),
      });
  }
}
