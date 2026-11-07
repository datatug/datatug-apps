import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HashEmbedViewer } from './hash-viewer.component';

const WORKED =
  "#engine=sqlite&title=%3Cimg+src%3Dx+onerror%3Dalert(1)%3E+Ships&schema=CREATE+TABLE+ship(name+TEXT,+tons+INTEGER);&seed=INSERT+INTO+ship+VALUES('Aurora',+7);&query=SELECT+name+FROM+ship+WHERE+tons+%3E+:min+AND+:flag&p.min:number=5&p.flag:boolean=true&theme=dark";
async function mount(hash: string) {
  history.replaceState(null, '', '/sql/embed' + hash);
  await TestBed.configureTestingModule({
    imports: [HashEmbedViewer],
  }).compileComponents();
  const fixture = TestBed.createComponent(HashEmbedViewer);
  fixture.detectChanges();
  await vi.waitFor(() =>
    expect(fixture.componentInstance.loading()).toBe(false),
  );
  await fixture.whenStable();
  return fixture;
}
afterEach(() => {
  document.documentElement.classList.remove('ion-palette-dark');
  history.replaceState(null, '', '/');
});
describe('account-free hash embed viewer', () => {
  it.each([
    ['en', 'Preparing schema and seed data…'],
    ['ru', 'Подготовка схемы и данных…'],
  ])(
    'renders the preparation phase in %s while Run stays disabled',
    async (language, expected) => {
      const locale = vi
        .spyOn(navigator, 'language', 'get')
        .mockReturnValue(language);
      const fixture = await mount(WORKED);
      try {
        const viewer = fixture.componentInstance;
        const snapshot = viewer.snapshot();
        viewer.phase.set('preparing');
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelector('[role=status]')?.textContent).toContain(
          expected,
        );
        const buttons = Array.from(root.querySelectorAll('ion-button'));
        expect(
          buttons.find(
            (button) => button.textContent?.trim() === viewer.labels.run,
          )?.disabled,
        ).toBe(true);
        expect(
          buttons.some(
            (button) => button.textContent?.trim() === viewer.labels.cancel,
          ),
        ).toBe(true);
        viewer.cancel();
        await fixture.whenStable();
        expect(viewer.phase()).toBeNull();
        expect(viewer.snapshot()).toBe(snapshot);
        expect(viewer.result()).toBeNull();
      } finally {
        fixture.destroy();
        locale.mockRestore();
      }
    },
  );
  it('renders the fragment as text with typed inputs, never runs on load, applies the theme', async () => {
    const storage = vi.spyOn(Storage.prototype, 'getItem');
    const fetcher = vi.spyOn(globalThis, 'fetch');
    const fixture = await mount(WORKED);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('h1')?.textContent).toBe(
      '<img src=x onerror=alert(1)> Ships',
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('pre.query')?.textContent).toBe(
      'SELECT name FROM ship WHERE tons > :min AND :flag',
    );
    expect(
      (root.querySelector('.parameters input[type=text]') as HTMLInputElement)
        .value,
    ).toBe('5');
    expect(
      (
        root.querySelector(
          '.parameters input[type=checkbox]',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(root.querySelector('a.open')?.getAttribute('href')).toBe(
      'https://querydock.run/sql/' + WORKED,
    );
    expect(fixture.componentInstance.phase()).toBeNull();
    expect(fixture.componentInstance.result()).toBeNull();
    expect(root.textContent).toContain('Nothing runs until you press Run.');
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(true);
    expect(
      document.head.querySelector('meta[name=robots]')?.getAttribute('content'),
    ).toBe('noindex');
    expect(storage).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    fixture.destroy();
  });
  it('re-reads a changed fragment without running and explains malformed input', async () => {
    const fixture = await mount(WORKED);
    history.replaceState(
      null,
      '',
      '/sql/embed#engine=sqlite&query=SELECT+2&theme=light',
    );
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() =>
      expect(fixture.componentInstance.query()?.sql).toBe('SELECT 2'),
    );
    expect(fixture.componentInstance.result()).toBeNull();
    expect(
      document.documentElement.classList.contains('ion-palette-dark'),
    ).toBe(false);
    history.replaceState(null, '', '/sql/embed#engine=mysql&query=1');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() =>
      expect(fixture.componentInstance.error()).toMatch(
        /Unsupported engine "mysql"/,
      ),
    );
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[role=alert]')?.textContent).toContain(
      'Unsupported engine "mysql"',
    );
    expect(root.querySelector('ion-button')).toBeNull();
    fixture.destroy();
  });
  it('rejects an invalid number before any worker exists', async () => {
    const fixture = await mount(WORKED);
    fixture.componentInstance.setInput('min', 'many');
    await fixture.componentInstance.run();
    expect(fixture.componentInstance.runError()).toBe(
      'Enter a number for :min.',
    );
    expect(fixture.componentInstance.phase()).toBeNull();
    fixture.destroy();
  });
});
