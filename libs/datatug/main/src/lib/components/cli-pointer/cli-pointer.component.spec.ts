import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTRO_VIDEO_EN, INTRO_VIDEO_RU } from '../../pages/home/intro-video';
import {
  provideProjectIntroVideos,
  type ProjectIntroVideosConfig,
} from '../../pages/signed-in/project/intro-panel/project-intro-videos';
import {
  CLI_DOCS_URL,
  CLI_POINTER_COMMANDS,
  CliPointerComponent,
} from './cli-pointer.component';

async function setup(
  video?: { youtubeId: string; title: string },
  films?: ProjectIntroVideosConfig,
) {
  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    imports: [CliPointerComponent],
    providers: films ? [provideProjectIntroVideos(films)] : [],
  }).compileComponents();
  const fixture = TestBed.createComponent(CliPointerComponent);
  if (video) fixture.componentRef.setInput('followUpVideo', video);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

describe('CLI pointer (first-cloud-project-journey REQ cli-pointer)', () => {
  // The copy tests stub `navigator`; the language tests below read the real one.
  afterEach(() => vi.unstubAllGlobals());

  it('shows the copy, the docs link and the three commands, including serve --project', async () => {
    const fixture = await setup();
    const html = fixture.nativeElement.innerHTML as string;
    expect(html).toContain(
      'Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the DataTug CLI',
    );
    expect(
      fixture.nativeElement
        .querySelector('[data-testid=cli-pointer-docs]')
        ?.getAttribute('href'),
    ).toBe(CLI_DOCS_URL);
    expect(CLI_DOCS_URL).toBe('https://datatug.io/apps/cli/');
    const codes = [...fixture.nativeElement.querySelectorAll('code')].map(
      (code) => (code as HTMLElement).textContent,
    );
    expect(codes).toEqual([...CLI_POINTER_COMMANDS]);
    expect(codes).toContain('datatug serve --project ./p');
    expect(
      fixture.nativeElement.querySelectorAll('[data-testid^=cli-pointer-copy-]')
        .length,
    ).toBe(3);
  });

  it('copies a command to the clipboard', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    const fixture = await setup();
    (
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-copy-2]',
      ) as HTMLElement
    ).click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('datatug serve --project ./p');
  });

  it('says it could not copy when the clipboard write fails', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: {
        writeText: vi.fn(() => Promise.reject(new Error('denied'))),
      },
    });
    const fixture = await setup();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-copy-failed]',
      ),
    ).toBeNull();
    (
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-copy-0]',
      ) as HTMLElement
    ).click();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-copy-failed]',
      )?.textContent,
    ).toContain("Couldn't copy");
  });

  it('has no follow-up link and no frame when no film is configured', async () => {
    const fixture = await setup();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-follow-up]',
      ),
    ).toBeNull();
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull();
  });

  it('loads the follow-up film from youtube-nocookie.com only after the click', async () => {
    const fixture = await setup({
      youtubeId: 'abcdefghijk',
      title: 'Web UI with the CLI server',
    });
    expect(fixture.nativeElement.querySelector('iframe')).toBeNull();
    expect(fixture.nativeElement.innerHTML).not.toMatch(/youtube/);
    const link = fixture.nativeElement.querySelector(
      '[data-testid=cli-pointer-follow-up]',
    ) as HTMLElement;
    expect(link.tagName).toBe('BUTTON');
    expect(link.getAttribute('type')).toBe('button');
    expect(link.textContent).toContain(
      'Next: use the web UI with the CLI server',
    );
    link.click();
    await fixture.whenStable();
    const frame = fixture.nativeElement.querySelector(
      'iframe',
    ) as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1',
    );
  });

  it('ignores a film id that is not a YouTube id', async () => {
    const fixture = await setup({ youtubeId: 'x/../evil', title: 'Bad' });
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid=cli-pointer-follow-up]',
      ),
    ).toBeNull();
  });

  describe('the configured follow-up film (REQ video-panel-config)', () => {
    const films: ProjectIntroVideosConfig = {
      cliFollowUp: {
        en: { ...INTRO_VIDEO_EN, id: 'cliFollowEN', title: 'CLI server (EN)' },
        ru: { ...INTRO_VIDEO_RU, id: 'cliFollowRU', title: 'CLI server (RU)' },
      },
    };
    const followUp = (fixture: { nativeElement: HTMLElement }) =>
      fixture.nativeElement.querySelector<HTMLElement>(
        '[data-testid=cli-pointer-follow-up]',
      );

    it('shows the EN film from PROJECT_INTRO_VIDEOS with no input, loading it only on click', async () => {
      const fixture = await setup(undefined, films);
      expect(fixture.nativeElement.innerHTML).not.toMatch(/youtube/);
      followUp(fixture)?.click();
      await fixture.whenStable();
      const frame = fixture.nativeElement.querySelector('iframe');
      expect(frame?.getAttribute('src')).toBe(
        'https://www.youtube-nocookie.com/embed/cliFollowEN?autoplay=1',
      );
      expect(frame?.getAttribute('title')).toBe('CLI server (EN)');
    });

    it('plays the RU film when the UI language is Russian', async () => {
      const languages = vi
        .spyOn(globalThis.navigator, 'languages', 'get')
        .mockReturnValue(['ru-RU']);
      try {
        const fixture = await setup(undefined, films);
        followUp(fixture)?.click();
        await fixture.whenStable();
        expect(
          fixture.nativeElement.querySelector('iframe')?.getAttribute('src'),
        ).toBe('https://www.youtube-nocookie.com/embed/cliFollowRU?autoplay=1');
      } finally {
        languages.mockRestore();
      }
    });

    it('lets the followUpVideo input override the configured film', async () => {
      const fixture = await setup(
        { youtubeId: 'abcdefghijk', title: 'Override' },
        films,
      );
      followUp(fixture)?.click();
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('iframe')?.getAttribute('src'),
      ).toBe('https://www.youtube-nocookie.com/embed/abcdefghijk?autoplay=1');
    });

    it('has no link when the follow-up film is not configured', async () => {
      const fixture = await setup(undefined, {
        overview: { en: { ...INTRO_VIDEO_EN, id: 'overviewEN1' } },
      });
      expect(followUp(fixture)).toBeNull();
    });
  });
});
