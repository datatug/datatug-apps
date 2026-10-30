import {
  currentUiLanguage,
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

describe('currentUiLanguage', () => {
  const setNavigator = (languages: string[], language = languages[0] ?? '') => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
    vi.spyOn(navigator, 'language', 'get').mockReturnValue(language);
  };

  beforeEach(() => {
    document.documentElement.lang = 'en';
    window.history.replaceState(null, '', '/home');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.lang = '';
    window.history.replaceState(null, '', '/');
  });

  it('follows the browser language even though <html lang> is a fixed "en"', () => {
    setNavigator(['ru-RU', 'en']);
    expect(currentUiLanguage()).toBe('ru-RU');
    expect(introVideoForLanguage(currentUiLanguage())).toBe(INTRO_VIDEO_RU);
  });

  it('picks the English film for an English browser', () => {
    setNavigator(['en-GB']);
    expect(introVideoForLanguage(currentUiLanguage())).toBe(INTRO_VIDEO_EN);
  });

  it('falls back to navigator.language, then to the document language', () => {
    setNavigator([], 'ru');
    expect(currentUiLanguage()).toBe('ru');
    setNavigator([], '');
    document.documentElement.lang = 'ru';
    expect(currentUiLanguage()).toBe('ru');
  });

  it('lets an explicit ?lang= in the address win', () => {
    setNavigator(['en-US']);
    window.history.replaceState(null, '', '/home?lang=ru');
    expect(currentUiLanguage()).toBe('ru');
  });
});
