import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { ToastController } from '@ionic/angular';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenInTerminalComponent } from './open-in-terminal.component';
import { TERMINAL_SHELL_STORAGE_KEY } from './open-in-terminal';

@Component({ template: '' })
class BlankComponent {}

const PROJECT = '/store/agent-local/project/p1/queries';
const ADDRESS = 'https://datatug.app' + PROJECT;

describe('OpenInTerminalComponent', () => {
  const toast = { present: vi.fn(() => Promise.resolve()) };
  const createToast = vi.fn<
    (options: { message: string }) => Promise<typeof toast>
  >(() => Promise.resolve(toast));

  beforeEach(() => {
    localStorage.removeItem(TERMINAL_SHELL_STORAGE_KEY);
    createToast.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function setup(url: string) {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [OpenInTerminalComponent],
      providers: [
        provideRouter([{ path: '**', component: BlankComponent }]),
        { provide: ToastController, useValue: { create: createToast } },
      ],
    });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(url);
    const fixture = TestBed.createComponent(OpenInTerminalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const text = (id: string) =>
      el.querySelector(`[data-testid=${id}]`)?.textContent?.trim();
    return { fixture, router, el, text };
  }

  it('renders nothing on a page that is not a project page', async () => {
    const { el } = await setup('/settings');
    expect(el.querySelector('[data-testid=open-in-terminal]')).toBeNull();
  });

  it('shows a card with the divider header, both commands and the script link', async () => {
    const { el, text } = await setup(PROJECT);
    const card = el.querySelector('[data-testid=open-in-terminal]');
    expect(card?.firstElementChild?.tagName).toBe('ION-ITEM-DIVIDER');
    expect(card?.firstElementChild?.getAttribute('color')).toBe('light');
    expect(
      el
        .querySelector('[data-testid=open-in-terminal-info]')
        ?.getAttribute('href'),
    ).toBe('https://datatug.app/run-cli');
    expect(text('open-in-terminal-command')).toBe(
      `curl -fsSL https://datatug.app/run-cli | sh -s -- ui --deep-link '${ADDRESS}'`,
    );
    expect(text('open-in-terminal-installed-command')).toBe(
      `datatug ui --deep-link '${ADDRESS}'`,
    );
    expect(
      el
        .querySelector('[data-testid=open-in-terminal-copy]')
        ?.getAttribute('aria-label'),
    ).toBe('Copy command');
  });

  it('follows navigation to another project page', async () => {
    const { fixture, router, text } = await setup(PROJECT);
    await router.navigateByUrl('/store/agent-local/project/p1/boards');
    await fixture.whenStable();
    expect(text('open-in-terminal-installed-command')).toBe(
      "datatug ui --deep-link 'https://datatug.app/store/agent-local/project/p1/boards'",
    );
  });

  it('auto-selects Windows from the browser', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      userAgentData: { platform: 'Windows' },
    });
    const { text } = await setup(PROJECT);
    expect(text('open-in-terminal-command')).toBe(
      `& ([scriptblock]::Create((irm https://datatug.app/run-cli.ps1))) ui --deep-link '${ADDRESS}'`,
    );
  });

  it('remembers a manual choice of tab', async () => {
    const { fixture, text } = await setup(PROJECT);
    (
      fixture.componentInstance as unknown as { choose(v: unknown): void }
    ).choose('windows');
    await fixture.whenStable();
    expect(localStorage.getItem(TERMINAL_SHELL_STORAGE_KEY)).toBe('windows');
    expect(text('open-in-terminal-installed-command')).toBe(
      `datatug ui --deep-link '${ADDRESS}'`,
    );
    expect(text('open-in-terminal-command')).toContain('run-cli.ps1');
    const again = await setup(PROJECT);
    expect(again.text('open-in-terminal-command')).toContain('run-cli.ps1');
  });

  it('ignores a stored value that is not a tab, and storage that throws', async () => {
    localStorage.setItem(TERMINAL_SHELL_STORAGE_KEY, 'beos');
    const { text } = await setup(PROJECT);
    expect(text('open-in-terminal-command')).toContain('| sh -s --');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const { fixture, text: text2 } = await setup(PROJECT);
    expect(text2('open-in-terminal-command')).toContain('| sh -s --');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    const c = fixture.componentInstance as unknown as {
      choose(v: unknown): void;
    };
    c.choose('windows');
    c.choose('nope');
    await fixture.whenStable();
    expect(text2('open-in-terminal-command')).toContain('run-cli.ps1');
    vi.restoreAllMocks();
  });

  it('copies a command and says so', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const { fixture, el } = await setup(PROJECT);
    (
      el.querySelector(
        '[data-testid=open-in-terminal-copy-installed]',
      ) as HTMLElement
    ).click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith(
      `datatug ui --deep-link '${ADDRESS}'`,
    );
    expect(createToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Command copied' }),
    );
    expect(toast.present).toHaveBeenCalled();
  });

  it('says when the command could not be copied', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn(() => Promise.reject(new Error('no'))) },
    });
    const { fixture, el } = await setup(PROJECT);
    (
      el.querySelector('[data-testid=open-in-terminal-copy]') as HTMLElement
    ).click();
    await fixture.whenStable();
    expect(createToast.mock.calls[0][0].message).toMatch(/^Could not copy/);
  });
});
