import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ImagePlaceholderDirective } from './image-placeholder.directive';

@Component({
  imports: [ImagePlaceholderDirective],
  template: `<img
    sneatImagePlaceholder
    src="assets/home/x.webp"
    alt=""
    width="10"
    height="5"
  />`,
})
class HostComponent {}

describe('ImagePlaceholderDirective', () => {
  let fixture: ComponentFixture<HostComponent>;
  let img: HTMLImageElement;

  const create = (complete: boolean, naturalWidth: number) => {
    // Stub the element properties before the directive's first look at them.
    const proto = HTMLImageElement.prototype;
    const completeDesc = Object.getOwnPropertyDescriptor(proto, 'complete');
    const widthDesc = Object.getOwnPropertyDescriptor(proto, 'naturalWidth');
    Object.defineProperty(proto, 'complete', {
      get: () => complete,
      configurable: true,
    });
    Object.defineProperty(proto, 'naturalWidth', {
      get: () => naturalWidth,
      configurable: true,
    });
    try {
      fixture = TestBed.createComponent(HostComponent);
      fixture.detectChanges();
    } finally {
      for (const [name, desc] of [
        ['complete', completeDesc],
        ['naturalWidth', widthDesc],
      ] as const) {
        if (desc) Object.defineProperty(proto, name, desc);
        else delete (proto as unknown as Record<string, unknown>)[name];
      }
    }
    img = fixture.nativeElement.querySelector('img');
  };

  beforeEach(() =>
    TestBed.configureTestingModule({ imports: [HostComponent] }),
  );

  it('shows the placeholder while the image is loading and removes it on load', async () => {
    create(false, 0);
    expect(img.classList.contains('dt-img-loading')).toBe(true);
    expect(img.classList.contains('dt-img-error')).toBe(false);

    img.dispatchEvent(new Event('load'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(img.classList.contains('dt-img-loading')).toBe(false);
    expect(img.classList.contains('dt-img-error')).toBe(false);
  });

  it('swaps the animated placeholder for the static error state on error', async () => {
    create(false, 0);
    img.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(img.classList.contains('dt-img-loading')).toBe(false);
    expect(img.classList.contains('dt-img-error')).toBe(true);
  });

  it('never marks an already complete (cached) image as loading', () => {
    create(true, 10);
    expect(img.classList.contains('dt-img-loading')).toBe(false);
    expect(img.classList.contains('dt-img-error')).toBe(false);
  });

  it('treats a complete image with no pixels as an error', () => {
    create(true, 0);
    expect(img.classList.contains('dt-img-loading')).toBe(false);
    expect(img.classList.contains('dt-img-error')).toBe(true);
  });

  it('injects the shared stylesheet once, with a reduced-motion override', () => {
    create(false, 0);
    create(false, 0);
    const styles = document.head.querySelectorAll('#dt-img-placeholder-styles');
    expect(styles).toHaveLength(1);
    expect(styles[0].textContent).toContain('prefers-reduced-motion: reduce');
    expect(styles[0].textContent).toContain('ion-palette-dark');
  });
});
