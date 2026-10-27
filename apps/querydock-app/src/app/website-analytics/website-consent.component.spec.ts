import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { WebsiteConsentComponent } from './website-consent.component';
import { WebsiteAnalytics } from './website-analytics';
const disposers: (() => void)[] = [];
async function mounted(locale: 'en' | 'ru' = 'en') {
  const events = new EventTarget();
  const values = new Map<string, string>();
  const win = {
    location: new URL(`https://querydock.run/${locale}/`),
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
    top: undefined as unknown,
    self: undefined as unknown,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  win.self = win;
  win.top = win;
  const analytics = new WebsiteAnalytics(win as unknown as Window, document);
  disposers.push(() => analytics.dispose());
  await TestBed.configureTestingModule({
    imports: [WebsiteConsentComponent],
  }).compileComponents();
  const fixture = TestBed.createComponent(WebsiteConsentComponent);
  fixture.componentRef.setInput('analytics', analytics);
  fixture.componentRef.setInput('locale', locale);
  fixture.detectChanges();
  await fixture.whenStable();
  const buttons = () =>
    Array.from(
      fixture.nativeElement.querySelectorAll('ion-button'),
    ) as HTMLElement[];
  const click = async (text: string) => {
    const button = buttons().find((b) => b.textContent?.trim() === text);
    expect(button, text).toBeDefined();
    button?.click();
    await fixture.whenStable();
  };
  return { fixture, analytics, buttons, click };
}
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document
    .querySelectorAll('#querydock-website-analytics')
    .forEach((s) => s.remove());
  TestBed.resetTestingModule();
});
describe('website consent stays on the current page', () => {
  for (const locale of ['en', 'ru'] as const)
    it(`offers equal explicit ${locale} accept/reject and reachable withdrawal`, async () => {
      const f = await mounted(locale);
      const accept =
          locale === 'ru' ? 'Разрешить аналитику' : 'Accept analytics',
        reject = locale === 'ru' ? 'Отклонить аналитику' : 'Reject analytics',
        settings =
          locale === 'ru' ? 'Настройки аналитики' : 'Analytics settings',
        withdraw = locale === 'ru' ? 'Отозвать согласие' : 'Withdraw consent';
      expect(f.buttons().map((b) => b.textContent?.trim())).toEqual([
        accept,
        reject,
      ]);
      expect(f.buttons().map((b) => b.getAttribute('fill'))).toEqual([
        'outline',
        'outline',
      ]);
      expect(
        f.fixture.nativeElement.querySelector('a').getAttribute('href'),
      ).toBe(`/${locale}/privacy/`);
      await f.click(reject);
      expect(f.analytics.choice()).toBe('denied');
      expect(document.querySelector('#querydock-website-analytics')).toBeNull();
      await f.click(settings);
      await f.click(accept);
      expect(f.analytics.choice()).toBe('granted');
      await f.click(settings);
      await f.click(withdraw);
      expect(f.analytics.choice()).toBe('denied');
      expect(f.fixture.nativeElement.textContent).toContain(settings);
      f.fixture.destroy();
      expect(
        document.documentElement.style.getPropertyValue(
          '--querydock-consent-banner-height',
        ),
      ).toBe('');
    });
});
