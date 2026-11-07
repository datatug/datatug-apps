import type { IntroVideoSet } from '@sneat/datatug-semantic';
import type { IntroVideo } from '../../../home/intro-video';

export {
  PROJECT_INTRO_VIDEOS,
  configuredIntroVideoSet,
  provideProjectIntroVideos,
  type IntroVideoSet,
  type ProjectIntroVideosConfig,
} from '@sneat/datatug-semantic';

/** The film of a set for a BCP 47 language tag: Russian when one is configured, English otherwise. */
export function introVideoFromSet(
  set: IntroVideoSet,
  language: string | null | undefined,
): IntroVideo {
  return /^ru(?:[-_]|$)/i.test(language ?? '') && set.ru ? set.ru : set.en;
}
