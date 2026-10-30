import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MetaBadge, MetaBadgesComponent } from './meta-badges.component';

const items: MetaBadge[] = [
  { label: 'Store', value: 'github.com' },
  { label: 'Access', value: 'public', color: 'success' },
];

@Component({
  imports: [MetaBadgesComponent],
  template: `<sneat-datatug-meta-badges groupLabel="Details" [items]="items"
    ><a class="extra">Public data lookup</a></sneat-datatug-meta-badges
  >`,
})
class HostComponent {
  readonly items = items;
}

describe('MetaBadgesComponent', () => {
  it('renders one badge per item with its label and value, then the projected content', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const badges = Array.from(el.querySelectorAll('ion-badge'));
    expect(
      badges.map((b) => b.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(['Store: github.com', 'Access: public']);
    const colors = badges.map((b) => (b as unknown as { color: string }).color);
    expect(colors).toEqual(['medium', 'success']);
    expect(el.querySelector('[role="list"]')?.getAttribute('aria-label')).toBe(
      'Details',
    );
    expect(el.querySelector('.extra')).not.toBeNull();
  });
});
