import type { ProjectIntroVideosConfig } from '@sneat/datatug-semantic';

/**
 * The project Overview's "What you can do and where to start" films (first-cloud-project-journey REQ
 * video-panel-config), one `IntroVideo` per language: `{ overview: { en, ru }, cliFollowUp: { en, ru } }`, each
 * with its YouTube id, a local poster under `assets/` with its pixel size, the duration and the labels (see
 * `INTRO_VIDEO_EN` in datatug-main's `pages/home/intro-video.ts` for the shape).
 *
 * Empty until the films are recorded and published: with no Overview film the panel is off (no bar, no menu item,
 * no request), and with no follow-up film its link is absent. An environment may override this by adding
 * `provideProjectIntroVideos(...)` to its `datatugEnvironmentProviders`, which are provided after it.
 */
export const datatugProjectIntroVideos: ProjectIntroVideosConfig = {};
