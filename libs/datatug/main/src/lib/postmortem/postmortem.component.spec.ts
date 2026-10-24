import { TestBed } from '@angular/core/testing';
import { PostmortemComponent } from './postmortem.component';
import { PostmortemApiService } from './postmortem-api.service';
import { emptyReport, type PostmortemDetail } from './postmortem.models';
import { workDetailFixture } from '../work/work.spec-helper';
function fixture(): PostmortemDetail {
  const work = workDetailFixture();
  return {
    work: { ...work, item: { ...work.item, type: 'postmortem' } },
    report: {
      workItemId: work.item.id,
      revision: 1,
      digest: 'digest',
      draft: emptyReport(),
      evidence: [],
      authorId: 'alice',
      at: '2026-10-24T00:00:00Z',
      origin: 'manual',
    },
    capabilities: { canApprove: true, canPublish: true, canShare: true },
    publications: [],
    links: [],
  };
}
describe('Postmortem report journey', () => {
  let api: {
    read: ReturnType<typeof vi.fn>;
    action: ReturnType<typeof vi.fn>;
    generate: ReturnType<typeof vi.fn>;
    revisions: ReturnType<typeof vi.fn>;
  };
  beforeEach(() => {
    api = {
      read: vi.fn().mockResolvedValue(fixture()),
      action: vi.fn(),
      generate: vi.fn(),
      revisions: vi.fn().mockResolvedValue([]),
    };
    TestBed.configureTestingModule({
      imports: [PostmortemComponent],
      providers: [{ provide: PostmortemApiService, useValue: api }],
    });
  });
  async function render() {
    const host = TestBed.createComponent(PostmortemComponent);
    host.componentRef.setInput('work', fixture().work);
    await host.whenStable();
    return host;
  }
  it('renders asynchronous report content with zoneless signals', async () => {
    const host = await render();
    expect(host.nativeElement.textContent).toContain('Postmortem report');
    expect(host.nativeElement.textContent).toContain('Root Cause');
  });
  it('keeps manual edits when generation fails and requires explicit save first', async () => {
    const host = await render();
    const component = host.componentInstance;
    component.updateSection(0, 'text', 'Manual explanation');
    await component.generate();
    expect(api.generate).not.toHaveBeenCalled();
    expect(component.draft().sections[0].text).toBe('Manual explanation');
    expect(component.dirty()).toBe(true);
  });
  it('retries the identical operation after an ambiguous action failure', async () => {
    const host = await render();
    api.action
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(fixture());
    await host.componentInstance.command('approve');
    const original = structuredClone(api.action.mock.calls[0][0]);
    await host.componentInstance.retry();
    expect(api.action.mock.calls[1][0]).toEqual(original);
    expect(original).not.toHaveProperty('createdBy');
    expect(host.componentInstance.pending()).toBeUndefined();
  });
  it('retries generation with the same operation identity after transport failure', async () => {
    const host = await render();
    api.generate
      .mockRejectedValueOnce(new Error('provider timeout'))
      .mockResolvedValueOnce({
        candidate: { id: 'candidate', draft: emptyReport() },
      });
    await host.componentInstance.generate();
    const original = structuredClone(api.generate.mock.calls[0][0]);
    await host.componentInstance.generate();
    expect(api.generate.mock.calls[1][0]).toEqual(original);
    expect(host.componentInstance.candidate()?.id).toBe('candidate');
  });
  it('approval never promotes an embedded recommendation', async () => {
    const host = await render();
    api.action.mockResolvedValue(fixture());
    await host.componentInstance.decision(
      {
        id: 'p',
        kind: 'check',
        revision: 1,
        state: 'proposed',
        dto: {},
        evidenceIds: [],
        rationale: '',
      },
      'approved',
    );
    expect(api.action.mock.calls[0][0].action).toBe('proposal-decision');
    expect(api.action.mock.calls[0][0]).not.toHaveProperty('enabled');
  });
  it('sends only admitted catalog-save fields with the current Work version', async () => {
    const host = await render();
    api.action.mockResolvedValue(fixture());
    await host.componentInstance.promote({
      id: 'query-review',
      kind: 'query',
      revision: 2,
      state: 'approved',
      dto: {
        id: 'native-query',
        folderPath: 'postmortems',
        type: 'SQL',
        text: 'select 1',
      },
      evidenceIds: [],
      rationale: 'Reviewed',
    });
    const item = fixture().work.item;
    expect(api.action.mock.calls[0][0]).toEqual({
      spaceID: item.spaceID,
      projectID: item.projectID,
      itemId: item.id,
      operationId: expect.any(String),
      expectedVersion: item.version,
      action: 'promote',
      proposalId: 'query-review',
    });
  });
  it('requires explicit owner acknowledgement to release a pending catalog-save lock', async () => {
    api.read.mockResolvedValue({
      ...fixture(),
      promotionState: 'pending',
      promotionProposalId: 'query-review',
    });
    api.action.mockResolvedValue({ ...fixture(), promotionState: 'unknown' });
    const host = await render(),
      c = host.componentInstance;
    expect(host.nativeElement.textContent).toContain(
      'A project save is still in progress',
    );
    await c.releasePromotionLock();
    expect(api.action).not.toHaveBeenCalled();
    c.promotionReleaseAcknowledged.set(true);
    await c.releasePromotionLock();
    expect(api.action.mock.calls[0][0].action).toBe('cancel-promotion');
    await host.whenStable();
    expect(host.nativeElement.textContent).toContain(
      'This report does not confirm that the artifact was saved',
    );
    expect(c.promotionReleaseAcknowledged()).toBe(false);
  });
  it('requires reopening a closed report before offering mutation controls', async () => {
    const closed = fixture();
    closed.work.item.status = 'closed';
    api.read.mockResolvedValue(closed);
    const host = await render();
    expect(host.componentInstance.canEdit()).toBe(false);
    expect(host.nativeElement.textContent).toContain('Reopen for amendment');
    expect(host.nativeElement.textContent).not.toContain('Generate AI draft');
    expect(host.nativeElement.textContent).not.toContain(
      'Approve this revision',
    );
    api.action.mockResolvedValue(fixture());
    await host.componentInstance.command('reopen');
    expect(host.componentInstance.canEdit()).toBe(true);
  });
  it('replaces a stale draft only after explicit reload successfully reads the latest report', async () => {
    const host = await render(),
      c = host.componentInstance;
    c.updateSection(0, 'text', 'Stale local report');
    api.action.mockRejectedValue({ status: 409 });
    await c.save();
    expect(c.dirty()).toBe(true);
    expect(c.pending()).toBeDefined();
    api.read.mockRejectedValueOnce(new Error('offline'));
    await c.discardPending();
    expect(c.draft().sections[0].text).toBe('Stale local report');
    expect(c.dirty()).toBe(true);
    const latest = fixture();
    latest.report.draft.sections[0].text = 'First writer persisted report';
    let resolveRead!: (value: PostmortemDetail) => void;
    api.read.mockReturnValue(
      new Promise<PostmortemDetail>((resolve) => {
        resolveRead = resolve;
      }),
    );
    const reload = c.discardPending();
    expect(c.editorLocked()).toBe(true);
    c.updateSection(0, 'text', 'Must not accept edits during replacement');
    expect(c.draft().sections[0].text).toBe('Stale local report');
    resolveRead(latest);
    await reload;
    await host.whenStable();
    expect(c.draft().sections[0].text).toBe('First writer persisted report');
    expect(c.dirty()).toBe(false);
    expect(c.pending()).toBeUndefined();
  });
  it('public preview removes source identifiers and requires renewed acknowledgement after edits', async () => {
    const host = await render();
    const c = host.componentInstance;
    c.draft.set({
      sections: [
        {
          name: 'root-cause',
          text: 'Unknown',
          classification: 'unknown',
          evidenceIds: ['private-source'],
        },
      ],
      recommendations: [],
    });
    c.preparePublication();
    expect(c.publicSections()[0].evidenceIds).toEqual([]);
    c.publicationAcknowledged.set(true);
    c.updatePublicSection(0, 'Reviewed safe unknown');
    expect(c.publicationAcknowledged()).toBe(false);
    expect(c.draft().sections[0].text).toBe('Unknown');
  });
  it('keeps a freshly issued share token when the same Work identity refreshes', async () => {
    const host = await render();
    host.componentInstance.token.set('secret');
    host.componentRef.setInput('work', {
      ...fixture().work,
      item: { ...fixture().work.item, version: 2 },
    });
    await host.whenStable();
    expect(host.componentInstance.token()).toBe('secret');
  });
  it('shows the actual native flat query text and saves a flat adjustment', async () => {
    const host = await render(),
      component = host.componentInstance;
    component.editProposal({
      id: 'proposal',
      kind: 'query',
      revision: 1,
      state: 'proposed',
      dto: {
        id: 'native',
        type: 'SQL',
        text: 'SELECT order_id FROM receipts LIMIT 1',
        connectionId: 'shipping',
        folderPath: 'checks',
        recordsets: [{ columns: [{ name: 'order_id', type: 'integer' }] }],
      },
      evidenceIds: [],
      rationale: '',
    });
    expect(component.proposalQueryText()).toBe(
      'SELECT order_id FROM receipts LIMIT 1',
    );
    component.proposalQueryText.set('SELECT order_id FROM receipts LIMIT 5');
    api.action.mockResolvedValue(fixture());
    component.saveProposal();
    await host.whenStable();
    const body = api.action.mock.calls[0][0];
    expect(body.proposalId).toBe('proposal');
    expect(body.proposal.dto.text).toBe(
      'SELECT order_id FROM receipts LIMIT 5',
    );
    expect(body.proposal.dto).not.toHaveProperty('request');
    expect(body.proposal.dto).not.toHaveProperty('description');
    expect(body.proposal.dto.recordsets).toEqual([
      { columns: [{ name: 'order_id', type: 'integer' }] },
    ]);
  });
  it('freezes report and proposal controls during a pending save instead of discarding mid-flight edits', async () => {
    const host = await render(),
      component = host.componentInstance;
    let resolve!: (value: PostmortemDetail) => void;
    api.action.mockReturnValue(
      new Promise<PostmortemDetail>((done) => (resolve = done)),
    );
    component.updateSection(0, 'text', 'Submitted explanation');
    const operation = component.save();
    await host.whenStable();
    expect(component.editorLocked()).toBe(true);
    expect(host.nativeElement.querySelector('ion-textarea').readonly).toBe(
      true,
    );
    component.updateSection(0, 'text', 'Should be blocked while saving');
    component.toggleCitation(0, 'unexpected', true);
    expect(component.draft().sections[0].text).toBe('Submitted explanation');
    expect(component.draft().sections[0].evidenceIds).toEqual([]);
    const response = fixture();
    response.report.draft.sections[0].text = 'Submitted explanation';
    resolve(response);
    await operation;
    await host.whenStable();
    expect(component.draft().sections[0].text).toBe('Submitted explanation');
    expect(component.editorLocked()).toBe(false);
  });
  it('cancels only generation and ignores a late rejected request without changing saved content', async () => {
    const host = await render(),
      component = host.componentInstance;
    let reject!: (error: Error) => void;
    api.generate.mockReturnValue(new Promise((_done, fail) => (reject = fail)));
    const operation = component.generate();
    expect(component.generating()).toBe(true);
    component.cancelGeneration();
    reject(new Error('aborted transport'));
    await operation;
    expect(component.generating()).toBe(false);
    expect(component.busy()).toBe(false);
    expect(component.error()).toBe('');
    expect(component.notice()).toContain('cancelled');
    expect(component.candidate()).toBeUndefined();
  });
  it('opens an evidence snapshot without fragment links escaping the current Work route', async () => {
    const host = await render(),
      component = host.componentInstance;
    const original = fixture();
    original.report.evidence = [
      {
        id: 'retained',
        kind: 'check-run',
        sourceId: 'run',
        sourceVersion: 1,
        digest: 'digest',
        capturedAt: '2026-10-24T00:00:00Z',
        summary: 'Retained Check result',
        availability: 'available',
      },
    ];
    component.detail.set(original);
    await host.whenStable();
    const element = host.nativeElement.querySelector(
      '#evidence-retained',
    ) as HTMLElement;
    element.scrollIntoView = vi.fn();
    const event = new MouseEvent('click', { cancelable: true });
    const before = location.pathname + location.search;
    component.openCitation(event, 'retained');
    expect(event.defaultPrevented).toBe(true);
    expect(location.pathname + location.search).toBe(before);
    expect(element.scrollIntoView).toHaveBeenCalled();
    expect(component.evidenceHref('retained')).toBe(
      before + '#evidence-retained',
    );
  });
  it('requires explicit shared Work closure-criteria acknowledgement before closing', async () => {
    const host = await render(),
      component = host.componentInstance;
    const current = fixture();
    current.work.item = {
      ...current.work.item,
      criteria: 'Review evidence and owner sign-off',
      status: 'approved',
    };
    component.detail.set(current);
    api.action.mockResolvedValue(fixture());
    await component.closeReport();
    expect(api.action).not.toHaveBeenCalled();
    component.acknowledgedCriteria.set(current.work.item.criteria ?? '');
    await component.closeReport();
    expect(api.action.mock.calls[0][0]).toMatchObject({
      action: 'close',
      criteriaAccepted: true,
    });
  });
  it('opens the actual recommendation editor when Adjust is invoked', async () => {
    const host = await render();
    host.componentInstance.editProposal({
      id: 'proposal',
      kind: 'query',
      revision: 1,
      state: 'proposed',
      dto: {
        id: 'q',
        type: 'SQL',
        text: 'SELECT 1 LIMIT 1',
        title: 'Native query',
      },
      evidenceIds: [],
      rationale: '',
    });
    await host.whenStable();
    expect(
      host.nativeElement.querySelector(
        'details[aria-label="Recommendation editor"]',
      ).open,
    ).toBe(true);
    expect(host.componentInstance.proposalTitle()).toBe('Native query');
  });
});
