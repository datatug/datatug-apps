import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import type { WalkthroughCaseView } from './walkthrough-training-case';
import { buildWalkthroughCaseView } from './walkthrough-training-case';
import { WalkthroughTrainingCasePanelComponent } from './walkthrough-training-case-panel.component';
import { admitCorpusPackage } from './walkthrough-training-case.spec-helper';

@Component({
  standalone: true,
  imports: [WalkthroughTrainingCasePanelComponent],
  template: `<sneat-datatug-walkthrough-training-case
    [view]="view()"
    guideHref="/project/demo/walkthrough/replay/follow"
  />`,
})
class CaseHostComponent {
  readonly view = signal<WalkthroughCaseView | undefined>(undefined);
}

function baseView(): WalkthroughCaseView {
  const pkg = admitCorpusPackage('full', {
    project: { ownerOpaque: 'panel-spec' },
    contentPin: { kind: 'git', commit: 'a'.repeat(40) },
    declarationSha256: 'b'.repeat(64),
    narrativeSha256: 'c'.repeat(64),
  });
  const view = buildWalkthroughCaseView(pkg.pkg, 'retry-case');
  if (view === undefined) throw new Error('the corpus Case was not projected');
  return view;
}

function maliciousView(): WalkthroughCaseView {
  const view = baseView();
  const incident = view.incidents[0];
  const timeline = view.timeline[0];
  if (incident === undefined || timeline === undefined) {
    throw new Error('the corpus Case has no Incident or timeline entry');
  }
  return {
    ...view,
    title: '<img src=x onerror="alert(1)">',
    incidents: [
      {
        ...incident,
        title: '<script>alert(2)</script>',
        description: '<b>not markup</b>',
      },
    ],
    findings: [
      {
        id: 'malicious-finding',
        text: '<svg onload="alert(3)"></svg>',
        status: 'hypothesis',
        evidenceRefs: [],
      },
    ],
    timeline: [
      {
        ...timeline,
        actorName: '<iframe src="javascript:alert(4)"></iframe>',
      },
    ],
    evidence: [
      {
        id: 'malicious-text',
        kind: 'text',
        label: 'Supplied fictional text evidence',
        text: '<script>alert(5)</script><img src=x onerror="alert(6)">',
        columns: [],
        rows: [],
        log: [],
        unavailableReason: '',
      },
    ],
  };
}

async function render(view: WalkthroughCaseView): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(CaseHostComponent);
  fixture.componentInstance.view.set(view);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('WalkthroughTrainingCasePanelComponent', () => {
  it('escapes every supplied text field and keeps it as text', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const element = await render(maliciousView());

    expect(
      element.querySelector('img, script, svg, iframe, object, embed'),
    ).toBeNull();
    expect(
      element.querySelector('[data-testid="training-case-title"]')?.textContent,
    ).toContain('<img src=x onerror="alert(1)">');
    const incident = element.querySelector(
      '#training-case-incidents + .case-block',
    );
    expect(incident?.querySelector('h4')?.textContent).toContain(
      '<script>alert(2)</script>',
    );
    expect(incident?.querySelector('p')?.textContent).toContain(
      '<b>not markup</b>',
    );
    expect(
      element.querySelector(
        '[data-testid="training-case-finding"] .case-finding-text',
      )?.textContent,
    ).toContain('<svg onload="alert(3)"></svg>');
    expect(element.querySelector('.case-timeline')?.textContent).toContain(
      '<iframe src="javascript:alert(4)"></iframe>',
    );
    expect(element.querySelector('.case-text')?.textContent).toContain(
      '<script>alert(5)</script><img src=x onerror="alert(6)">',
    );
    expect(element.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it('renders the exact typed records, NULL semantics and timestamps', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const element = await render(baseView());

    const records = element.querySelector(
      '[aria-label="Supplied recordset orders-records"]',
    );
    expect(records).not.toBeNull();
    expect(
      [...(records?.querySelectorAll('tbody td') ?? [])].map((cell) =>
        cell.textContent?.trim(),
      ),
    ).toEqual(['11045', 'pending', '2026-01-02T03:04:05Z', 'NULL']);
    expect(records?.querySelector('.case-null')?.textContent?.trim()).toBe(
      'NULL',
    );

    const log = element.querySelector('[aria-label="Supplied log ops-log"]');
    expect(log).not.toBeNull();
    expect(
      [...(log?.querySelectorAll('tbody tr') ?? [])].map((row) =>
        [...row.querySelectorAll('td')].map((cell) =>
          cell.textContent?.trim(),
        ),
      ),
    ).toEqual([
      ['2026-01-02T03:04:05Z', 'Guide', 'order-seen', 'First retry.'],
      ['2026-01-02T03:05:05Z', 'Fictional analyst 😀', 'retry-seen', 'Second retry.'],
    ]);
    expect(log?.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-01-02T03:04:05Z',
    );
  });

  it('labels supplied findings as fictional and not learner accepted', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const element = await render(baseView());
    expect(
      element.querySelector('[data-testid="training-case-findings-note"]')
        ?.textContent,
    ).toContain('They are not findings you accepted');
    expect(element.textContent).toContain('Supplied status:');
  });

  it('shows an honest empty state when the Case links nothing', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const empty: WalkthroughCaseView = {
      ...baseView(),
      context: [],
      incidents: [],
      findings: [],
      timeline: [],
      evidence: [],
      hasLinkedContent: false,
    };
    const element = await render(empty);
    expect(
      element.querySelector('[data-testid="training-case-empty"]')
        ?.textContent,
    ).toContain('no linked Incident');
  });

  it('focuses the Case heading on open and offers the canonical guide link', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const element = await render(baseView());
    const heading = element.querySelector(
      '[data-testid="training-case-title"]',
    ) as HTMLElement | null;
    expect(heading).not.toBeNull();
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    expect(
      element.querySelector('[data-testid="training-case-back"]')?.tagName,
    ).toBe('A');
    expect(
      element
        .querySelector('[data-testid="training-case-back"]')
        ?.getAttribute('href'),
    ).toBe('/project/demo/walkthrough/replay/follow');
  });
});
