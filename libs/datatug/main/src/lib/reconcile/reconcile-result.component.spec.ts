import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { normalizeReconcileResponse } from './reconcile-client.service';
import {
  RECONCILE_FIXTURES,
  type ReconcileFixtureName,
} from './reconcile-fixtures';
import type { ReconcileResult } from './reconcile.models';
import { ReconcileResultComponent } from './reconcile-result.component';

async function render(
  name: ReconcileFixtureName,
  inputs: Record<string, unknown> = {},
) {
  await TestBed.configureTestingModule({
    imports: [ReconcileResultComponent],
    providers: [provideRouter([])],
  }).compileComponents();
  const fixture = TestBed.createComponent(ReconcileResultComponent);
  const response = normalizeReconcileResponse(RECONCILE_FIXTURES[name]);
  fixture.componentRef.setInput('result', response.result);
  fixture.componentRef.setInput('receipts', response.receipts);
  for (const [key, value] of Object.entries(inputs))
    fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

/** Text of the rendered markup; the test DOM's textContent skips Ionic label content. */
const text = (el: Element | null | undefined) =>
  (el?.innerHTML ?? '')
    .replace(/<!--.*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

describe('ReconcileResultComponent', () => {
  it('shows a denied instance as not compared, never green or "same"', async () => {
    const { el } = await render('denied-instance');
    const overall = el.querySelector('[data-testid=reconcile-overall-status]');
    expect(text(overall)).toBe('Inconclusive');
    expect(overall?.getAttribute('data-tone')).toBe('medium');
    const denied = el.querySelector('[data-instance=factory-d-prod]');
    expect(text(denied)).toContain(
      'Could not be read — not compared (permission denied)',
    );
    expect(denied?.querySelector('ion-chip')?.getAttribute('data-tone')).toBe(
      'medium',
    );
    expect(text(el).toLowerCase()).not.toMatch(/\bsame\b/);
  });

  it('drills from a record to its value groups and marks the deviating one', async () => {
    const { fixture, el } = await render('five-factories', {
      projectRef: { storeId: 'localhost:8989', projectId: 'factories' },
      queryId: 'reference/countries',
    });
    expect(
      el.querySelector('[data-testid=reconcile-record-detail]'),
    ).toBeNull();
    const row = el.querySelector<HTMLElement>(
      '[data-testid=reconcile-unexpected] [data-record=IE]',
    );
    row?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const groups = [...el.querySelectorAll('.group')];
    expect(groups.map((g) => g.getAttribute('data-role'))).toEqual([
      'agreeing',
      'deviating',
    ]);
    expect(text(groups[1])).toContain('"Eire"');
    expect(text(groups[1])).toContain('factory-e-prod');
    expect(el.querySelector('.group.authoritative')).toBeNull();
    const links = [...el.querySelectorAll<HTMLAnchorElement>('a.open-link')];
    expect(links).toHaveLength(5);
    expect(links[4].getAttribute('href')).toContain('env=factory-e-prod');
    expect(text(el.querySelector('[data-testid=reconcile-caveats]'))).toContain(
      'not from one snapshot',
    );
  });

  it('withholds values under groups-only disclosure', async () => {
    const { fixture, el } = await render('groups-only');
    el.querySelector<HTMLElement>('[data-record="Record #4"]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const values = [...el.querySelectorAll('.value')].map(text);
    expect(values).toEqual([
      'Value withheld (groups only)',
      'Value withheld (groups only)',
    ]);
    expect(text(el)).not.toContain('Ireland');
    expect(el.querySelector('a.open-link')).toBeNull();
  });

  it('marks the baseline group, column drift and policy-limited instances', async () => {
    const { fixture, el } = await render('schema-drift');
    expect(text(el.querySelector('[data-instance=central-prod]'))).toContain(
      'Baseline',
    );
    expect(
      el.querySelector(
        '[data-instance=factory-c-prod] [data-testid=reconcile-policy-limited]',
      ),
    ).not.toBeNull();
    const columns = text(el.querySelector('[data-testid=reconcile-columns]'));
    expect(columns).toContain('Missing in factory-b-prod');
    expect(columns).toContain('Hidden by policy in factory-c-prod');
    expect(columns).toContain('Not compared');
    el.querySelector<HTMLElement>('[data-record=IE]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      [...el.querySelectorAll('.group')].map((g) =>
        g.getAttribute('data-role'),
      ),
    ).toEqual(['authoritative', 'deviating']);
    expect(
      text(el.querySelector('[data-testid=reconcile-expected]')),
    ).toContain('missing in factory-b-prod (allowed)');
  });

  it('reports a tie as no consensus', async () => {
    const { fixture, el } = await render('no-consensus');
    el.querySelector<HTMLElement>('[data-record=GB]')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      el.querySelector('[data-testid=reconcile-no-consensus]'),
    ).not.toBeNull();
    expect(el.querySelector('.group.deviating')).toBeNull();
  });

  it('a consistent result is the only green one', async () => {
    const { el } = await render('consistent');
    expect(
      el
        .querySelector('[data-testid=reconcile-overall-status]')
        ?.getAttribute('data-tone'),
    ).toBe('success');
    expect(
      text(el.querySelector('[data-testid=reconcile-unexpected]')),
    ).toContain('No record differs');
  });

  it('words empty lists neutrally and never greens a consistent instance when something was not read', async () => {
    const { el } = await render('denied-instance');
    const html = text(el);
    expect(html).not.toContain('Every record could be judged');
    expect(html).not.toContain('No record differs in a way the rule');
    expect(html).toContain('None found among the databases that were read.');
    const ok = el.querySelector('[data-instance=factory-a-prod]');
    expect(text(ok)).toContain('Consistent with the others read');
    expect(ok?.querySelector('ion-chip')?.getAttribute('data-tone')).toBe(
      'medium',
    );
  });

  it('keeps the plain empty-state wording and green chips when everything was read', async () => {
    const { el } = await render('consistent');
    expect(text(el)).toContain(
      'Every record could be judged where it was read.',
    );
    expect(
      el.querySelector('ion-chip.status-chip')?.getAttribute('data-tone'),
    ).toBe('success');
  });

  it('labels a partial run neutrally even with no unavailable instance', async () => {
    const response = normalizeReconcileResponse(
      RECONCILE_FIXTURES['consistent'],
    );
    const result = { ...response.result, status: 'partial' as const };
    await TestBed.configureTestingModule({
      imports: [ReconcileResultComponent],
      providers: [provideRouter([])],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReconcileResultComponent);
    fixture.componentRef.setInput('result', result);
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(text(el)).toContain(
      'None found among the databases that were read.',
    );
    expect(text(el)).toContain('Consistent with the others read');
  });

  it('names a keyless groups-only record by its ordinal', async () => {
    const { el } = await render('groups-only');
    expect(text(el)).toMatch(/Record #4/);
  });

  it('shows a drifting instance as partial, never green', async () => {
    const { el } = await render('schema-drift');
    const row = el.querySelector('[data-instance=factory-b-prod]');
    expect(text(row)).toContain(
      'Not fully compared: currency, population (schema differs)',
    );
    expect(row?.querySelector('ion-chip')?.getAttribute('data-tone')).toBe(
      'warning',
    );
  });

  async function renderModified(
    name: ReconcileFixtureName,
    change: (r: ReconcileResult) => ReconcileResult,
  ) {
    await TestBed.configureTestingModule({
      imports: [ReconcileResultComponent],
      providers: [provideRouter([])],
    }).compileComponents();
    const fixture = TestBed.createComponent(ReconcileResultComponent);
    const base = normalizeReconcileResponse(RECONCILE_FIXTURES[name]).result;
    fixture.componentRef.setInput('result', change(base));
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }

  it('words consensus presence ties and minority holders without baseline wording', async () => {
    const fixture = await renderModified('five-factories', (r) => ({
      ...r,
      unexpected: [
        {
          ordinal: 1,
          key: [{ type: 'string', value: 'XK' }],
          present: ['a', 'b'],
          missing: ['c', 'd'],
          extra: ['a', 'b'],
          presenceNoConsensus: true,
        },
        {
          ordinal: 2,
          key: [{ type: 'string', value: 'ZZ' }],
          present: ['e'],
          extra: ['e'],
        },
      ],
    }));
    const el = fixture.nativeElement as HTMLElement;
    for (const row of el.querySelectorAll<HTMLElement>('[data-record]'))
      row.click();
    fixture.detectChanges();
    await fixture.whenStable();
    const html = text(el);
    expect(html).toContain('neither side is presumed right');
    expect(html).toContain('present only in e');
    expect(html).not.toMatch(/extra in/i);
  });
});
