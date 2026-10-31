import {
  Component,
  input,
  provideZonelessChangeDetection,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ImproveItFeedbackComponent } from '@datatug/product-profiles';
import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtml from '../index.html?raw';
import { FiddleEntryComponent } from './fiddle-entry.component';

// TestBed overrides happen after static imports. Keep the engine/workspace
// graph out of this theme-only harness before the real entry is evaluated.
vi.mock('./fiddle.component', async () => {
  const { Component } = await import('@angular/core');
  class FiddleStub {}
  Component({
    selector: 'datatug-fiddle-root',
    standalone: true,
    template: '',
  })(FiddleStub);
  return { FiddleComponent: FiddleStub };
});

@Component({
  selector: 'datatug-improveit-feedback',
  template: '<span [attr.data-feedback-theme]="theme()"></span>',
})
class FeedbackStub {
  readonly config = input<unknown>();
  readonly theme = input<'light' | 'dark'>();
}

describe('Fiddle feedback follows the rendered host theme', () => {
  const root = document.documentElement;
  let originalClass: string;
  let originalMode: string | null;
  let originalColorScheme: string;

  beforeEach(() => {
    originalClass = root.className;
    originalMode = root.getAttribute('data-theme-mode');
    originalColorScheme = root.style.colorScheme;
    root.classList.remove('ion-palette-dark');
    // The common test setup replaces observers with inert stubs.
    vi.stubGlobal('MutationObserver', new Window().MutationObserver);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    root.className = originalClass;
    root.style.colorScheme = originalColorScheme;
    if (originalMode === null) root.removeAttribute('data-theme-mode');
    else root.setAttribute('data-theme-mode', originalMode);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount() {
    await TestBed.configureTestingModule({
      imports: [FiddleEntryComponent],
      providers: [provideZonelessChangeDetection()],
    })
      .overrideComponent(FiddleEntryComponent, {
        remove: { imports: [ImproveItFeedbackComponent] },
        add: { imports: [FeedbackStub] },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(FiddleEntryComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const theme = () =>
      (fixture.nativeElement as HTMLElement)
        .querySelector('[data-feedback-theme]')
        ?.getAttribute('data-feedback-theme');
    return { fixture, theme };
  }

  it.each(['light', 'dark'] as const)(
    'starts with the explicit %s website choice even when the OS differs',
    async (choice) => {
      const media = vi.spyOn(window, 'matchMedia').mockReturnValue({
        matches: choice === 'light',
        media: '(prefers-color-scheme: dark)',
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      });
      root.setAttribute('data-theme-mode', choice);
      const script = /<script id="datatug-theme-init">([\s\S]*?)<\/script>/.exec(
        indexHtml,
      )?.[1];
      if (!script)
        throw new Error('The host before-paint theme script is required');
      new Function(script)();
      media.mockClear();

      const { theme } = await mount();
      expect(theme()).toBe(choice);
      expect(media).not.toHaveBeenCalled();
    },
  );

  it('repaints feedback after host class changes without manual change detection', async () => {
    const { fixture, theme } = await mount();
    expect(theme()).toBe('light');

    root.classList.add('ion-palette-dark');
    await vi.waitFor(() => expect(theme()).toBe('dark'));
    root.classList.remove('ion-palette-dark');
    await vi.waitFor(() => expect(theme()).toBe('light'));
    await fixture.whenStable();
  });

  it('disconnects its document observer when the entry is destroyed', async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const { fixture } = await mount();
    expect(disconnect).not.toHaveBeenCalled();
    fixture.destroy();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
