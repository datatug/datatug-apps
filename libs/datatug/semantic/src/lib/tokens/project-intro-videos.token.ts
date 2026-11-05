import { InjectionToken, Provider } from '@angular/core';

/** A YouTube film as a click-to-load poster; datatug-main's home `IntroVideo` is this same type. */
export interface ProjectIntroVideo {
  readonly id: string;
  readonly lang: 'en' | 'ru';
  /** m:ss shown as a badge. */
  readonly duration: string;
  /** Local poster image and its pixel size. */
  readonly poster: string;
  readonly posterWidth: number;
  readonly posterHeight: number;
  /** CSS object-position of the poster in its box; the thumb's default (`60% 62%`, the illustrated intro poster) when unset. */
  readonly objectPosition?: string;
  readonly title: string;
  readonly play: string;
  readonly player: string;
  readonly close: string;
}

/** One film in each UI language. English is required; Russian falls back to it when absent. */
export interface IntroVideoSet {
  readonly en: ProjectIntroVideo;
  readonly ru?: ProjectIntroVideo;
}

/**
 * The films of the project Overview's "What you can do and where to start" panel (datatug-apps
 * first-cloud-project-journey REQ video-panel-config). App configuration provided from the app's environment,
 * never component constants:
 * - `overview` unset: the panel is off (no bar, no menu item, no request);
 * - `cliFollowUp` unset: the "Next: use the web UI with the CLI server" link is absent.
 */
export interface ProjectIntroVideosConfig {
  readonly overview?: IntroVideoSet;
  readonly cliFollowUp?: IntroVideoSet;
}

const YOUTUBE_ID = /^[\w-]{6,20}$/;

/** The set when its English film has a well-formed YouTube id; undefined (not configured) otherwise. */
export function configuredIntroVideoSet(
  set: IntroVideoSet | undefined,
): IntroVideoSet | undefined {
  return set && YOUTUBE_ID.test(set.en?.id ?? '') ? set : undefined;
}

/** Not provided: no films, so the panel is off. */
export const PROJECT_INTRO_VIDEOS =
  new InjectionToken<ProjectIntroVideosConfig>('PROJECT_INTRO_VIDEOS', {
    providedIn: 'root',
    factory: () => ({}),
  });

/** Provides the Overview films; a set whose English id is empty or malformed counts as not configured. */
export function provideProjectIntroVideos(
  config: ProjectIntroVideosConfig,
): Provider {
  return {
    provide: PROJECT_INTRO_VIDEOS,
    useValue: Object.freeze({
      overview: configuredIntroVideoSet(config.overview),
      cliFollowUp: configuredIntroVideoSet(config.cliFollowUp),
    }),
  };
}
