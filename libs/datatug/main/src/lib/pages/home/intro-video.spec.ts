import {
  INTRO_VIDEO_EN,
  INTRO_VIDEO_RU,
  introVideoForLanguage,
} from './intro-video';

describe('introVideoForLanguage', () => {
  it.each(['ru', 'ru-RU', 'RU', 'ru_UA'])(
    'picks the Russian film for %s',
    (lang) => {
      expect(introVideoForLanguage(lang)).toBe(INTRO_VIDEO_RU);
    },
  );

  it.each(['en', 'en-GB', 'de', '', null, undefined, 'rum'])(
    'picks the English film for %s',
    (lang) => {
      expect(introVideoForLanguage(lang)).toBe(INTRO_VIDEO_EN);
    },
  );
});
