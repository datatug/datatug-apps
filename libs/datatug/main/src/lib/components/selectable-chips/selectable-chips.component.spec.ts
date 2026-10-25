import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import {
  SelectableChip,
  SelectableChipsComponent,
} from './selectable-chips.component';

const items: SelectableChip[] = [
  { id: 'SQL', label: 'SQL' },
  { id: 'HTTP', label: 'HTTP', color: 'success' },
];

@Component({
  imports: [SelectableChipsComponent],
  template: `<sneat-datatug-selectable-chips
    groupLabel="Query type"
    [items]="items"
    [(selected)]="selected"
  />`,
})
class HostComponent {
  readonly items = items;
  readonly selected = signal<ReadonlySet<string>>(new Set());
}

async function create() {
  await TestBed.configureTestingModule({
    imports: [HostComponent],
  }).compileComponents();
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const chips = () =>
    Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('ion-chip'),
    ) as HTMLElement[];
  return { fixture, chips };
}

describe('SelectableChipsComponent', () => {
  it('renders keyboard-reachable toggle chips in a labelled group', async () => {
    const { fixture, chips } = await create();
    const group = fixture.nativeElement.querySelector('[role="group"]');
    expect(group?.getAttribute('aria-label')).toBe('Query type');
    expect(chips().map((c) => c.textContent?.trim())).toEqual(['SQL', 'HTTP']);
    for (const chip of chips()) {
      expect(chip.getAttribute('tabindex')).toBe('0');
      expect(chip.getAttribute('role')).toBe('button');
      expect(chip.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('toggles several chips independently on click', async () => {
    const { fixture, chips } = await create();
    chips()[0].click();
    chips()[1].click();
    fixture.detectChanges();
    expect([...fixture.componentInstance.selected()]).toEqual(['SQL', 'HTTP']);
    expect(chips()[0].getAttribute('aria-pressed')).toBe('true');
    expect((chips()[1] as unknown as { color: string }).color).toBe('success');
    chips()[0].click();
    fixture.detectChanges();
    expect([...fixture.componentInstance.selected()]).toEqual(['HTTP']);
    expect(chips()[0].getAttribute('aria-pressed')).toBe('false');
  });

  it('toggles on Enter and on Space (preventing page scroll)', async () => {
    const { fixture, chips } = await create();
    chips()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(fixture.componentInstance.selected().has('SQL')).toBe(true);
    const space = new KeyboardEvent('keydown', {
      key: ' ',
      cancelable: true,
    });
    chips()[0].dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    expect(fixture.componentInstance.selected().has('SQL')).toBe(false);
  });

  it('shows a hidden-from-AT check icon only on selected chips', async () => {
    const { fixture, chips } = await create();
    expect(chips()[0].querySelector('ion-icon')).toBeNull();
    chips()[0].click();
    fixture.detectChanges();
    const icon = chips()[0].querySelector('ion-icon');
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(chips()[1].querySelector('ion-icon')).toBeNull();
  });
});
