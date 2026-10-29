/** The DataTug intro film (projects kept as files in Git), one YouTube id per UI language. */
export interface IntroVideo {
  readonly id: string;
  readonly lang: 'en' | 'ru';
  /** m:ss shown as a badge; omitted when the film's length is not known here. */
  readonly duration?: string;
  readonly title: string;
  readonly play: string;
  readonly player: string;
  readonly close: string;
}

export const INTRO_VIDEO_EN: IntroVideo = {
  id: 'tjOzdzB_PGA',
  lang: 'en',
  duration: '1:01',
  title: 'Watch the 1-minute intro',
  play: 'Play the DataTug intro video',
  player: 'DataTug introduction',
  close: 'Close video',
};

export const INTRO_VIDEO_RU: IntroVideo = {
  id: 'vZ269hlOMBs',
  lang: 'ru',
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

/** The app's UI language: the document's `lang`, else the browser's. */
export function currentUiLanguage(): string {
  const docLang =
    typeof document === 'undefined' ? '' : document.documentElement.lang;
  return (
    docLang || (typeof navigator === 'undefined' ? '' : navigator.language)
  );
}
