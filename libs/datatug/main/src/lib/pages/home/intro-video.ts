import type { ProjectIntroVideo } from '@sneat/datatug-semantic';

/**
 * The Home page's DataTug film, one per UI language: a YouTube id, the m:ss badge, the local poster and its pixel
 * size, and the labels. One shape with the Overview films' `ProjectIntroVideo`.
 * English is "DataTug in 30 seconds" (2026-11-05, the main film). Russian keeps the 1-minute introduction until a
 * Russian cut exists; then swap INTRO_VIDEO_RU's id, duration, poster and labels the same way.
 */
export type IntroVideo = ProjectIntroVideo;

export const INTRO_VIDEO_EN: IntroVideo = {
  id: 'Dkq1uoMZa5E',
  lang: 'en',
  duration: '0:30',
  poster: 'assets/home/datatug-in-30-poster-1280.webp',
  posterWidth: 1280,
  posterHeight: 720,
  // a product frame: anchored at its top, so the wide box keeps the DataTug badge whole above the rows and the card
  objectPosition: '50% 0%',
  title: 'Watch DataTug in 30 seconds',
  play: 'Play the 30-second DataTug film',
  player: 'DataTug in 30 seconds',
  close: 'Close video',
};

export const INTRO_VIDEO_RU: IntroVideo = {
  id: 'vZ269hlOMBs',
  lang: 'ru',
  duration: '1:09',
  poster: 'assets/home/intro-video-ru-poster-1280.webp',
  posterWidth: 1280,
  posterHeight: 720,
  title: 'Видео о DataTug',
  play: 'Смотреть видео о DataTug',
  player: 'Знакомство с DataTug',
  close: 'Закрыть видео',
};

/** The intro film for a BCP 47 language tag; anything but Russian gets the English film. */
export function introVideoForLanguage(
  language: string | null | undefined,
): IntroVideo {
  return /^ru(?:[-_]|$)/i.test(language ?? '')
    ? INTRO_VIDEO_RU
    : INTRO_VIDEO_EN;
}

/**
 * The language the Home page presents the intro film in. The UI itself is English only and
 * `<html lang>` is a fixed "en", so it is the visitor's language that decides: an explicit
 * `?lang=` in the address first, then the browser's preferred language, and the document's `lang`
 * only when the browser reports none.
 */
export function currentUiLanguage(): string {
  try {
    const fromAddress = new URLSearchParams(globalThis.location?.search).get(
      'lang',
    );
    if (fromAddress) return fromAddress;
  } catch {
    // no usable address: fall through
  }
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  return (
    nav?.languages?.[0] ||
    nav?.language ||
    (typeof document === 'undefined' ? '' : document.documentElement.lang)
  );
}
