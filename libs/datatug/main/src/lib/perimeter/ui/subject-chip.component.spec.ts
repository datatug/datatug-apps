import { TestBed } from '@angular/core/testing';
import { AccessSubject } from '../../data-access/data-access.models';
import { SubjectChipComponent } from './subject-chip.component';

describe('SubjectChipComponent', () => {
  function render(subject: AccessSubject, label?: string) {
    const fixture = TestBed.createComponent(SubjectChipComponent);
    fixture.componentRef.setInput('subject', subject);
    if (label) fixture.componentRef.setInput('label', label);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows kind icon, kind text and name for each kind', () => {
    const base = { realm: 'sneat', id: 'x' };
    const seen = (['user', 'service', 'agent'] as const).map((kind) => {
      const e = render({ ...base, kind }, 'Dana');
      return [
        e.querySelector('ion-icon')?.getAttribute('name'),
        e.querySelector('.kind')?.textContent,
        e.querySelector('ion-chip')?.getAttribute('aria-label'),
      ];
    });
    expect(new Set(seen.map((s) => s[0])).size).toBe(3);
    expect(seen.map((s) => s[1])).toEqual(['Person', 'Service', 'Agent']);
    expect(seen[0][2]).toBe('Person Dana');
  });

  it('falls back to the id and to an explicit unknown kind', () => {
    const e = render({ realm: 'r', kind: 'ghost' as 'user', id: 'g1' });
    expect(e.querySelector('.name')?.textContent).toBe('g1');
    expect(e.querySelector('.kind')?.textContent).toBe('Unknown kind');
  });
});
