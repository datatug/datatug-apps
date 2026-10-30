import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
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
function reconcileFixture(
  promotionState: string,
  canReconcile?: boolean,
  itemVersion = 1,
): PostmortemDetail {
  const value = fixture();
  return {
    ...value,
    promotionState,
    work: {
      ...value.work,
      item: { ...value.work.item, version: itemVersion },
    },
    capabilities: {
      ...value.capabilities,
      ...(canReconcile === undefined ? {} : { canReconcile }),
    },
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
      providers: [
        { provide: PostmortemApiService, useValue: api },
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: {}, params: of({}), queryParams: of({}) },
        },
      ],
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
  it('warns about duplicate delivery and requires fresh confirmation only after a resolved unknown email outcome', async () => {
    const host = await render();
    const component = host.componentInstance;
    component.selectedPublication.set('publication');
    component.token.set('controlled-token');
    component.recipients.set('recipient@example.test');
    component.recipientsConfirmed.set(true);
    api.action
      .mockRejectedValueOnce(new Error('transport lost'))
      .mockResolvedValueOnce({ ...fixture(), sendStatus: 'unknown' })
      .mockResolvedValueOnce({ ...fixture(), sendStatus: 'sent' });
    await component.sendEmail();
    const original = structuredClone(api.action.mock.calls[0][0]);
    expect(component.pending()).toEqual(original);
    expect(component.recipientsConfirmed()).toBe(true);
    await component.retry();
    expect(api.action.mock.calls[1][0]).toEqual(original);
    expect(component.pending()).toBeUndefined();
    expect(component.recipientsConfirmed()).toBe(false);
    expect(component.token()).toBe('controlled-token');
    expect(component.recipients()).toBe('recipient@example.test');
    await host.whenStable();
    expect(host.nativeElement.textContent).toContain(
      'Email delivery is unconfirmed.',
    );
    expect(host.nativeElement.textContent).toContain(
      'Another send may deliver a duplicate.',
    );
    const sendButton = Array.from(
      host.nativeElement.querySelectorAll('ion-button'),
    ).find((node) =>
      (node as HTMLElement).textContent?.includes('Send approved report'),
    ) as HTMLElement & { disabled: boolean };
    expect(sendButton.disabled).toBe(true);
    await component.sendEmail();
    expect(api.action).toHaveBeenCalledTimes(2);
    component.recipientsConfirmed.set(true);
    await component.sendEmail();
    expect(api.action).toHaveBeenCalledTimes(3);
    expect(api.action.mock.calls[2][0].operationId).not.toBe(
      original.operationId,
    );
    expect(component.notice()).toBe('Email sent.');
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
    api.read.mockResolvedValue({
      ...closed,
      work: {
        ...closed.work,
        item: { ...closed.work.item, status: 'closed' },
      },
    });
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
  it('fails closed on reconcile lookup when the server capability is absent', async () => {
    api.read.mockResolvedValue(reconcileFixture('unknown'));
    const host = await render(),
      component = host.componentInstance;
    expect(component.canReconcilePromotion()).toBe(false);
    await component.reconcilePromotion();
    expect(api.action).not.toHaveBeenCalled();
    expect(host.nativeElement.textContent).not.toContain(
      'Check existing save receipt',
    );
  });
  it('fails closed on reconcile lookup when the server capability is false', async () => {
    api.read.mockResolvedValue(reconcileFixture('pending', false));
    const host = await render(),
      component = host.componentInstance;
    expect(component.canReconcilePromotion()).toBe(false);
    await component.reconcilePromotion();
    expect(api.action).not.toHaveBeenCalled();
    expect(host.nativeElement.textContent).not.toContain(
      'Check existing save receipt',
    );
  });
  it('does not offer reconcile lookup outside pending or unknown server states', async () => {
    api.read.mockResolvedValue(reconcileFixture('reconcile', true));
    const host = await render(),
      component = host.componentInstance;
    expect(component.canReconcilePromotion()).toBe(false);
    await component.reconcilePromotion();
    expect(api.action).not.toHaveBeenCalled();
    expect(host.nativeElement.textContent).not.toContain(
      'Check existing save receipt',
    );
  });
  it('sends only admitted reconcile fields with the current server Work version', async () => {
    const current = reconcileFixture('pending', true, 7);
    api.read.mockResolvedValue(current);
    api.action.mockResolvedValue(reconcileFixture('saved', true, 8));
    const host = await render(),
      component = host.componentInstance;
    expect(component.canReconcilePromotion()).toBe(true);
    await component.reconcilePromotion();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(api.action.mock.calls[0][0]).toEqual({
      spaceID: current.work.item.spaceID,
      projectID: current.work.item.projectID,
      itemId: current.work.item.id,
      operationId: expect.any(String),
      expectedVersion: 7,
      action: 'reconcile-promotion',
    });
    expect(api.action.mock.calls[0][0].operationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(api.action.mock.calls[0][0]).not.toHaveProperty('proposalId');
    expect(api.action.mock.calls[0][0]).not.toHaveProperty('target');
    expect(api.action.mock.calls[0][0]).not.toHaveProperty('targetVersion');
  });
  it('locks duplicate reconcile lookups while a deferred response is pending and preserves report text', async () => {
    const current = reconcileFixture('unknown', true, 4);
    current.report.draft.sections[0] = {
      name: 'executive-summary',
      text: 'Confirmed report text',
      classification: 'fact',
      evidenceIds: [],
    };
    api.read.mockResolvedValue(current);
    let resolve!: (value: PostmortemDetail) => void;
    api.action.mockReturnValue(
      new Promise<PostmortemDetail>((done) => (resolve = done)),
    );
    const host = await render(),
      component = host.componentInstance;
    const operation = component.reconcilePromotion();
    await host.whenStable();
    expect(component.busy()).toBe(true);
    await component.reconcilePromotion();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(component.draft().sections[0].text).toBe('Confirmed report text');
    const response = reconcileFixture('saved', true, 5);
    response.report.draft.sections[0] = {
      ...current.report.draft.sections[0],
    };
    resolve(response);
    await operation;
    await host.whenStable();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(component.draft().sections[0].text).toBe('Confirmed report text');
    expect(component.busy()).toBe(false);
  });
  it('reports missing receipt uncertainty for the exact nested promotion_unconfirmed conflict', async () => {
    const current = reconcileFixture('unknown', true, 3);
    current.report.draft.sections[0] = {
      name: 'executive-summary',
      text: 'Preserved report text',
      classification: 'fact',
      evidenceIds: [],
    };
    current.report.draft.recommendations = [
      {
        id: 'query-review',
        kind: 'query',
        revision: 2,
        state: 'approved',
        dto: { id: 'native-query' },
        evidenceIds: [],
        rationale: 'Reviewed',
        target: {
          kind: 'query',
          id: 'native-query',
          storeId: 'firestore',
          projectId: current.work.item.projectID,
        },
        decisions: [
          {
            state: 'approved',
            actorId: 'alice',
            at: '2026-10-24T00:00:00Z',
            revision: 2,
          },
        ],
      },
    ];
    api.read.mockResolvedValue(current);
    api.action.mockRejectedValue({
      status: 409,
      error: { error: { code: 'promotion_unconfirmed' } },
    });
    const host = await render(),
      component = host.componentInstance;
    const readsBefore = api.read.mock.calls.length;
    await component.reconcilePromotion();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(api.action.mock.calls[0][0].action).toBe('reconcile-promotion');
    expect(
      api.action.mock.calls.map((call) => call[0].action as string),
    ).not.toContain('promote');
    expect(
      api.action.mock.calls.map((call) => call[0].action as string),
    ).not.toContain('save');
    expect(
      api.action.mock.calls.map((call) => call[0].action as string),
    ).not.toContain('approve');
    expect(api.read.mock.calls.length).toBe(readsBefore);
    expect(component.pending()).toBeUndefined();
    expect(component.error()).toContain('not confirmed');
    expect(component.error()).not.toContain('changed elsewhere');
    expect(component.detail()?.promotionState).toBe('unknown');
    expect(component.draft().sections[0].text).toBe('Preserved report text');
    const proposal = component.recommendations()[0];
    expect(proposal.state).toBe('approved');
    expect(proposal.decisions?.[0].state).toBe('approved');
    expect(proposal.target?.id).toBe('native-query');
    await host.whenStable();
    const text = host.nativeElement.textContent;
    expect(text).toContain('not confirmed');
    expect(text).not.toContain('Change saved');
  });
  it('keeps existing generic conflict handling for other actions', async () => {
    const host = await render(),
      component = host.componentInstance;
    api.action.mockRejectedValueOnce({ status: 409 });
    await component.save();
    expect(component.error()).toBe(
      'This work changed elsewhere. Reload and review the latest version before submitting again.',
    );
    expect(component.pending()).toBeDefined();
  });
  it('accepts the authoritative reconcile receipt without restoring proposal approvals', async () => {
    const current = reconcileFixture('pending', true, 5);
    current.report.draft.recommendations = [
      {
        id: 'query-review',
        kind: 'query',
        revision: 2,
        state: 'approved',
        dto: { id: 'native-query' },
        evidenceIds: [],
        rationale: 'Reviewed locally',
        decisions: [
          {
            state: 'approved',
            actorId: 'alice',
            at: '2026-10-24T00:00:00Z',
            revision: 2,
          },
        ],
      },
    ];
    api.read.mockResolvedValue(current);
    const authoritative = reconcileFixture('saved', true, 6);
    authoritative.report.draft.recommendations = [
      {
        id: 'query-review',
        kind: 'query',
        revision: 2,
        state: 'proposed',
        dto: { id: 'native-query' },
        evidenceIds: [],
        rationale: '',
      },
    ];
    api.action.mockResolvedValue(authoritative);
    const host = await render(),
      component = host.componentInstance;
    await component.reconcilePromotion();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(component.pending()).toBeUndefined();
    expect(component.detail()?.promotionState).toBe('saved');
    expect(component.recommendations()[0].state).toBe('proposed');
    expect(component.recommendations()[0].target).toBeUndefined();
    expect(component.notice()).toContain('Existing project save confirmed');
    expect(component.error()).toBe('');
    expect(component.dirty()).toBe(false);
  });
  it('keeps a non-saved reconcile response under review instead of reporting a saved change', async () => {
    api.read.mockResolvedValue(reconcileFixture('unknown', true, 2));
    api.action.mockResolvedValue(reconcileFixture('unknown', true, 2));
    const host = await render(),
      component = host.componentInstance;
    await component.reconcilePromotion();
    expect(api.action).toHaveBeenCalledTimes(1);
    expect(component.notice()).toContain('still needs review');
    expect(component.notice()).not.toBe('Change saved.');
    expect(host.nativeElement.textContent).not.toContain('Change saved.');
    expect(component.canReconcilePromotion()).toBe(true);
  });
});
