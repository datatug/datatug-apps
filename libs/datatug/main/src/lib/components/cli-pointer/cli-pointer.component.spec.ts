import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  CLI_DOCS_URL,
  CLI_POINTER_COMMANDS,
  CliPointerComponent,
} from './cli-pointer.component';

async function setup(video?: { youtubeId: string; title: string }) {
  TestBed.resetTestingModule();
  await TestBed.configureTestingModule({
    imports: [CliPointerComponent],
  }).compileComponents();
  const fixture = TestBed.createComponent(CliPointerComponent);
  if (video) fixture.componentRef.setInput('followUpVideo', video);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

describe('CLI pointer (first-cloud-project-journey REQ cli-pointer)', () => {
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
});
