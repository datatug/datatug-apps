import { ComponentFixture, TestBed } from '@angular/core/testing';
import { INTRO_VIDEO_EN, INTRO_VIDEO_RU } from '../intro-video';
import { VideoThumbComponent } from './video-thumb.component';

describe('VideoThumbComponent', () => {
  let fixture: ComponentFixture<VideoThumbComponent>;
  let root: HTMLElement;

  const el = <T extends Element>(selector: string): T => {
    const found = root.querySelector<T>(selector);
    if (!found) throw new Error(`missing ${selector}`);
    return found;
  };

  const create = (video = INTRO_VIDEO_EN) => {
    fixture = TestBed.createComponent(VideoThumbComponent);
    fixture.componentRef.setInput('video', video);
    fixture.detectChanges();
    root = fixture.nativeElement;
  };

  beforeEach(() =>
    TestBed.configureTestingModule({ imports: [VideoThumbComponent] }),
  );

  it('is a plain link plus a local poster with its size set, and no YouTube iframe before a click', () => {
    create();
    const link = root.querySelector<HTMLAnchorElement>('a.video-thumb');
    expect(link?.getAttribute('href')).toBe('https://youtu.be/Dkq1uoMZa5E');
    const img = root.querySelector('img');
    expect(img?.getAttribute('src')).toBe(
      'assets/home/datatug-in-30-poster-1280.webp',
    );
    expect(img?.getAttribute('width')).toBe('1280');
    expect(img?.getAttribute('height')).toBe('720');
    expect(img?.style.objectPosition).toBe('50% 0%');
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.innerHTML).not.toContain('youtube-nocookie');
    expect(root.querySelector('.duration')?.textContent).toBe('0:30');
    expect(root.querySelector('.label')?.textContent).toBe(
      'Watch DataTug in 30 seconds',
    );
  });

  it('opens the youtube-nocookie player only on click, and removes it on close', () => {
    create();
    const dialog = el<HTMLDialogElement>('dialog');
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();

    el<HTMLAnchorElement>('a.video-thumb').click();
    fixture.detectChanges();

    expect(dialog.showModal).toHaveBeenCalled();
    const iframe = root.querySelector('iframe');
    expect(iframe?.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/Dkq1uoMZa5E?autoplay=1&rel=0',
    );

    el<HTMLButtonElement>('button.close').click();
    fixture.detectChanges();
    expect(dialog.close).toHaveBeenCalled();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('falls back to the plain link when the browser has no modal dialog', () => {
    create();
    const dialog = el<HTMLDialogElement>('dialog');
    (dialog as { showModal?: unknown }).showModal = undefined;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    el('a.video-thumb').dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(false);
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('uses the Russian film, poster and 1:09 duration', () => {
    create(INTRO_VIDEO_RU);
    expect(root.querySelector('a.video-thumb')?.getAttribute('href')).toBe(
      'https://youtu.be/vZ269hlOMBs',
    );
    expect(root.querySelector('.duration')?.textContent).toBe('1:09');
    expect(root.querySelector('img')?.getAttribute('src')).toBe(
      'assets/home/intro-video-ru-poster-1280.webp',
    );
    expect(root.querySelector('img')?.getAttribute('height')).toBe('720');
    // no position of its own: the stylesheet's default for the illustrated poster
    expect(root.querySelector('img')?.style.objectPosition).toBe('');
  });

  it('never embeds an id that is not a plain YouTube id', () => {
    create({ ...INTRO_VIDEO_EN, id: 'x"><script>' });
    const dialog = el<HTMLDialogElement>('dialog');
    dialog.showModal = vi.fn();
    el<HTMLAnchorElement>('a.video-thumb').click();
    fixture.detectChanges();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('closes when the backdrop (the dialog itself) is clicked', () => {
    create();
    const dialog = el<HTMLDialogElement>('dialog');
    dialog.showModal = vi.fn();
    dialog.close = vi.fn();
    el<HTMLAnchorElement>('a.video-thumb').click();
    fixture.detectChanges();

    el('.frame').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.close).not.toHaveBeenCalled();
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(dialog.close).toHaveBeenCalled();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it.each([
    ['ctrl', { ctrlKey: true }],
    ['meta', { metaKey: true }],
    ['shift', { shiftKey: true }],
    ['middle button', { button: 1 }],
  ])('leaves a %s click to the browser (the plain link)', (_name, init) => {
    create();
    const dialog = el<HTMLDialogElement>('dialog');
    dialog.showModal = vi.fn();
    const event = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    el('a.video-thumb').dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(false);
    expect(dialog.showModal).not.toHaveBeenCalled();
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('marks the language of the label and the dialog', () => {
    create(INTRO_VIDEO_RU);
    expect(el('a.video-thumb').getAttribute('lang')).toBe('ru');
    expect(el('dialog').getAttribute('lang')).toBe('ru');
  });
});
