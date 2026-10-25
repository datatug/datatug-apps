import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { NoticeCardComponent, NoticeTone } from './notice-card.component';

@Component({
  imports: [NoticeCardComponent],
  template: `<sneat-datatug-notice-card
    cardTitle="Demo data"
    testId="notice"
    [tone]="tone()"
  >
    <p class="message">Changes are not saved.</p>
    <button noticeActions type="button" class="action">Sign in</button>
  </sneat-datatug-notice-card>`,
})
class HostComponent {
  readonly tone = signal<NoticeTone>('light');
}

describe('NoticeCardComponent', () => {
  it.each([
    ['light', 'light'],
    ['warning', 'warning'],
    ['danger', 'danger'],
  ] as const)(
    'starts with a %s divider header holding the title, then the projected message and actions',
    async (tone, color) => {
      await TestBed.configureTestingModule({
        imports: [HostComponent],
      }).compileComponents();
      const fixture = TestBed.createComponent(HostComponent);
      fixture.componentInstance.tone.set(tone);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      const card = el.querySelector('ion-card[data-testid="notice"]');
      expect(card?.firstElementChild?.tagName).toBe('ION-ITEM-DIVIDER');
      expect(card?.firstElementChild?.getAttribute('color')).toBe(color);
      expect(card?.querySelector('h2')?.textContent).toBe('Demo data');
      // The global divider rule paints dividers light; the status tones carry their own colour class.
      const divider = card?.firstElementChild as HTMLElement;
      expect(divider.classList.contains('tone-warning')).toBe(
        tone === 'warning',
      );
      expect(divider.classList.contains('tone-danger')).toBe(tone === 'danger');
      expect(card?.querySelector('.message')?.textContent).toContain(
        'not saved',
      );
      expect(card?.querySelector('.notice-actions .action')).not.toBeNull();
    },
  );

  it('switches the header colour when the tone changes', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    fixture.componentInstance.tone.set('danger');
    fixture.detectChanges();
    expect(
      fixture.nativeElement
        .querySelector('ion-item-divider')
        .getAttribute('color'),
    ).toBe('danger');
  });
});
