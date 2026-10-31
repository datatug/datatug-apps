// The first-cloud-project whole-journey e2e (first-cloud-project-journey AC whole-journey-e2e): the SSO e2e
// build (Firebase Auth and Firestore emulators on 127.0.0.1, so Sneat and DataTug API calls go to the local
// datatug-cloud on 127.0.0.1:8090) plus an Overview film configured through the environment token, so the
// project Overview shows the "What you can do and where to start" panel. The film ids are test values: the
// journey asserts that nothing is requested from YouTube before a click, and never clicks the poster.
import { provideProjectIntroVideos } from '@sneat/datatug-semantic';
import { datatugEnvironmentProviders as base } from './environment.sso-e2e';

export {
  datatugAppEnvironmentConfig,
  datatugBusinessCheckoutApiOrigin,
  datatugBusinessCheckoutLiveApiOrigin,
  datatugBusinessCheckoutLiveEnabled,
  datatugDemoConfig,
  datatugGoogleAnalyticsMeasurementId,
  datatugUsagePosthog,
} from './environment.sso-e2e';

const poster = {
  poster: 'assets/home/intro-video-poster-1280.webp',
  posterWidth: 1280,
  posterHeight: 721,
} as const;

export const datatugEnvironmentProviders = [
  ...base,
  provideProjectIntroVideos({
    overview: {
      en: {
        id: 'e2eOverviewEn',
        lang: 'en',
        duration: '2:00',
        ...poster,
        title: 'What you can do and where to start',
        play: 'Play the getting-started video',
        player: 'DataTug getting started',
        close: 'Close video',
      },
    },
  }),
];
