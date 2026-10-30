import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { IonButton, IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { checkmarkOutline, copyOutline } from 'ionicons/icons';
import { currentUiLanguage } from '../../pages/home/intro-video';
import {
  PROJECT_INTRO_VIDEOS,
  configuredIntroVideoSet,
  introVideoFromSet,
  type IntroVideoSet,
} from '../../pages/signed-in/project/intro-panel/project-intro-videos';

addIcons({ checkmarkOutline, copyOutline });

/**
 * The follow-up film on the web UI with the CLI server; the pointer shows its link only when one is set. By default it
 * is the app's configured `PROJECT_INTRO_VIDEOS.cliFollowUp` film in the UI language (journey REQ video-panel-config).
 */
export interface CliPointerVideo {
  readonly youtubeId: string;
  readonly title: string;
}

export const CLI_DOCS_URL = 'https://datatug.io/apps/cli/';

/** The three commands of first-cloud-project-journey REQ cli-pointer, each with a copy button. */
export const CLI_POINTER_COMMANDS = [
  'brew install --cask datatug/tap/datatug',
  'datatug scan … --dsn-env <VAR>',
  'datatug serve --project ./p',
] as const;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

function configuredFollowUpVideo(
  configured: IntroVideoSet | undefined,
): CliPointerVideo | undefined {
  const set = configuredIntroVideoSet(configured);
  if (!set) return undefined;
  const film = introVideoFromSet(set, currentUiLanguage());
  return { youtubeId: film.id, title: film.title };
}

/**
 * Points to the DataTug CLI for local and private databases (journey REQ cli-pointer). One shared component for the
 * Overview video panel and the Add database sheet. It makes no network request: the follow-up film loads only when
 * clicked, and only from youtube-nocookie.com.
 */
@Component({
  selector: 'sneat-datatug-cli-pointer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonIcon],
  template: `
    <section class="cli-pointer" data-testid="cli-pointer">
      <p class="cli-pointer-lead">
        <a
          [href]="docsUrl"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="cli-pointer-docs"
          >Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the
          DataTug CLI</a
        >
      </p>
      <p class="cli-pointer-note">
        It scans your local and private databases and runs read-only queries.
      </p>
      <ul class="cli-pointer-commands">
        @for (command of commands; track command) {
          <li>
            <code>{{ command }}</code>
            <ion-button
              fill="clear"
              size="small"
              [attr.aria-label]="'Copy ' + command"
              [attr.data-testid]="'cli-pointer-copy-' + $index"
              (click)="copy(command)"
            >
              <ion-icon
                slot="icon-only"
                [name]="
                  copied() === command ? 'checkmark-outline' : 'copy-outline'
                "
                aria-hidden="true"
              />
            </ion-button>
          </li>
        }
      </ul>
      @if (copyFailed()) {
        <p
          class="cli-pointer-copy-failed"
          role="status"
          data-testid="cli-pointer-copy-failed"
        >
          Couldn't copy. Select the command and copy it yourself.
        </p>
      }
      @if (video(); as film) {
        @if (playing()) {
          <div class="cli-pointer-player" data-testid="cli-pointer-player">
            <iframe
              [src]="playerUrl()"
              [title]="film.title"
              width="560"
              height="315"
              allow="autoplay; encrypted-media; picture-in-picture"
              allowfullscreen
            ></iframe>
            <ion-button fill="clear" size="small" (click)="playing.set(false)"
              >Close video</ion-button
            >
          </div>
        } @else {
          <p>
            <button
              type="button"
              class="cli-pointer-follow-up"
              data-testid="cli-pointer-follow-up"
              (click)="playing.set(true)"
            >
              Next: use the web UI with the CLI server
            </button>
          </p>
        }
      }
    </section>
  `,
  styles: `
    .cli-pointer {
      padding: 0 16px;
    }
    .cli-pointer-lead {
      font-weight: 500;
    }
    .cli-pointer-note {
      color: var(--dt-text-muted);
      margin-top: 0;
    }
    .cli-pointer-commands {
      list-style: none;
      padding: 0;
      margin: 0;
    }
    .cli-pointer-commands li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .cli-pointer-commands code {
      overflow-wrap: anywhere;
    }
    .cli-pointer-follow-up {
      padding: 0;
      border: 0;
      background: none;
      color: var(--ion-color-primary);
      font: inherit;
      text-decoration: underline;
      cursor: pointer;
    }
    .cli-pointer-copy-failed {
      color: var(--ion-color-danger);
    }
    .cli-pointer-player iframe {
      width: 100%;
      max-width: 560px;
      aspect-ratio: 16 / 9;
      height: auto;
      border: 0;
    }
  `,
})
export class CliPointerComponent {
  private readonly sanitizer = inject(DomSanitizer);
  /** The app's configured follow-up film in the UI language (EN, or RU when configured), if any. */
  private readonly configuredFollowUp = configuredFollowUpVideo(
    inject(PROJECT_INTRO_VIDEOS, { optional: true })?.cliFollowUp,
  );
  /** Overrides the configured follow-up film; its link is absent when neither is set, or the id is invalid. */
  readonly followUpVideo = input<CliPointerVideo | undefined>(undefined);
  protected readonly docsUrl = CLI_DOCS_URL;
  protected readonly commands = CLI_POINTER_COMMANDS;
  protected readonly copied = signal<string | undefined>(undefined);
  protected readonly copyFailed = signal(false);
  protected readonly playing = signal(false);
  protected readonly video = computed(() => {
    const film = this.followUpVideo() ?? this.configuredFollowUp;
    return film && YOUTUBE_ID.test(film.youtubeId) ? film : undefined;
  });
  /** Built only from a validated id on the fixed privacy-enhanced host. */
  protected readonly playerUrl = computed(() => {
    const film = this.video();
    return film
      ? this.sanitizer.bypassSecurityTrustResourceUrl(
          `https://www.youtube-nocookie.com/embed/${film.youtubeId}?autoplay=1`,
        )
      : undefined;
  });

  protected async copy(command: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(command);
      this.copied.set(command);
      this.copyFailed.set(false);
    } catch {
      this.copied.set(undefined);
      this.copyFailed.set(true);
    }
  }
}
