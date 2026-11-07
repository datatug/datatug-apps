import {
  ChangeDetectionStrategy,
  Component,
  computed,
  Injector,
  inject,
  input,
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
import {
  IProjectRef,
  isSharedProjectRef,
} from '../../../../core/project-context';
import { projectPageHref } from '../../../../nav/project-page-href';
import { QueriesUiService } from '../../../../queries/queries-ui.service';
import { CliPointerComponent } from '../../../../components/cli-pointer/cli-pointer.component';
import { currentUiLanguage } from '../../../home/intro-video';
import { VideoThumbComponent } from '../../../home/video-thumb/video-thumb.component';
import { ProjectIntroPanelStateService } from './project-intro-panel-state.service';
import {
  PROJECT_INTRO_VIDEOS,
  configuredIntroVideoSet,
  introVideoFromSet,
} from './project-intro-videos';

addIcons({ chevronDownOutline, chevronUpOutline, closeOutline });

interface IntroStage {
  readonly id: string;
  readonly label: string;
  readonly link?: UrlTree;
  readonly action?: () => void;
  /** The stage is the shared CLI pointer (journey REQ cli-pointer), not a link. */
  readonly cliPointer?: true;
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
    CliPointerComponent,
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
                  @if (stage.cliPointer) {
                    <sneat-datatug-cli-pointer />
                  } @else if (stage.link) {
                    <a [routerLink]="stage.link">{{ stage.label }}</a>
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

  readonly projectRef = input<IProjectRef | undefined>();
  /**
   * The project's first database, for the "Browse its tables" stage, from the page that already reads the catalog;
   * the Databases tab until it is known. The panel makes no catalog read of its own.
   */
  readonly firstConnectionId = input<string | undefined>();
  /** The page has not read the project's databases yet: stay collapsed, so a project in use does not flash the film. */
  readonly databasesPending = input(false);

  private readonly overviewSet = configuredIntroVideoSet(this.config.overview);
  private readonly language = currentUiLanguage();

  protected readonly film = computed(() =>
    this.overviewSet
      ? introVideoFromSet(this.overviewSet, this.language)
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
  /** A project with a database is past getting started: the panel starts as its bar, unless the person chose otherwise. */
  protected readonly expanded = computed(
    () =>
      this.panel.state() === 'expanded' &&
      (this.panel.chosen() ||
        (!this.databasesPending() && !this.firstConnectionId())),
  );

  protected readonly stages = computed((): readonly IntroStage[] => {
    const ref = this.projectRef();
    if (!ref) return [];
    // A page the project address does not support resolves to '/': such a stage shows as text, not a dead link.
    const page = (path: string | string[]) => {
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
        link: (connection && page(['browser-db', connection])) || databasesTab,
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
        cliPointer: true,
      },
      {
        id: 'share',
        label: 'Share the project with a friend',
        link: page('share'),
      },
    ];
  });
}
