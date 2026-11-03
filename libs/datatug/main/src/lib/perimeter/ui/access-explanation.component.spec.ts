import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AccessExplanationComponent } from './access-explanation.component';
import { ExplanationStep } from './perimeter.models';

describe('AccessExplanationComponent', () => {
  let fixture: ComponentFixture<AccessExplanationComponent>;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(AccessExplanationComponent);
  });

  // U1-5
  it('renders the chain in the order returned, verbatim', () => {
    const steps: ExplanationStep[] = [
      { text: 'Zeta policy first', sourceKind: 'Policy' },
      { text: 'Alpha team second', sourceKind: 'Team' },
      { text: 'Grant g-81 third', sourceKind: 'Grant', href: '/access/g-81' },
    ];
    fixture.componentRef.setInput('steps', steps);
    fixture.componentRef.setInput('result', 'Allowed (grant g-81)');
    fixture.detectChanges();
    const texts = Array.from(el().querySelectorAll('.step .text')).map((n) =>
      n.textContent?.trim(),
    );
    expect(texts).toEqual([
      'Zeta policy first',
      'Alpha team second',
      'Grant g-81 third',
    ]);
    expect(el().querySelectorAll('.step .index')[2].textContent).toContain(
      '3.',
    );
    expect(el().querySelector('a.text')?.getAttribute('href')).toBe(
      '/access/g-81',
    );
    expect(el().querySelector('.result')?.textContent).toContain(
      'Allowed (grant g-81)',
    );
  });

  it('renders an unknown basis as no access', () => {
    fixture.componentRef.setInput('steps', [
      { text: 'Team Developers', basis: 'unknown', sourceKind: 'Team' },
    ]);
    fixture.detectChanges();
    const step = el().querySelector('.step')!;
    expect(step.getAttribute('data-basis')).toBe('unknown');
    expect(step.querySelector('.text')?.textContent).toContain(
      'Basis unavailable: treated as no access',
    );
  });

  it('says so when no explanation was returned', () => {
    fixture.detectChanges();
    expect(el().querySelector('.empty')?.textContent).toContain(
      'No explanation was returned.',
    );
  });
});
