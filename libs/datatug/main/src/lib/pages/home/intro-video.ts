/** The DataTug intro film (projects kept as files in Git), one YouTube id per UI language. */
export interface IntroVideo {
  readonly id: string;
  readonly lang: 'en' | 'ru';
  /** m:ss shown as a badge. */
  readonly duration: string;
  /** Local poster image and its pixel size. */
  readonly poster: string;
  readonly posterWidth: number;
  readonly posterHeight: number;
  readonly title: string;
  readonly play: string;
  readonly player: string;
  readonly close: string;
}

export const INTRO_VIDEO_EN: IntroVideo = {
  id: 'tjOzdzB_PGA',
  lang: 'en',
  duration: '1:01',
  poster: 'assets/home/intro-video-poster-1280.webp',
  posterWidth: 1280,
  posterHeight: 721,
  title: 'Watch the 1-minute intro',
  play: 'Play the DataTug intro video',
  player: 'DataTug introduction',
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
