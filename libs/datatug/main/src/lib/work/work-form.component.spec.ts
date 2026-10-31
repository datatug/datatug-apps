import { TestBed } from '@angular/core/testing';
import { WorkFormComponent } from './work-form.component';
import { workDetailFixture } from './work.spec-helper';
describe('WorkFormComponent', () => {
  it('does not substitute another environment for an unavailable inherited scope', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.componentRef.setInput(
      'environments',
      workDetailFixture().environments,
    );
    fixture.componentRef.setInput('initialScope', {
      environmentId: 'restricted',
      identityDomain: 'private',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const component = fixture.componentInstance,
      received = vi.fn();
    component.submitted.subscribe(received);
    component.form.controls.title.setValue('Retain exact environment');
    expect(component.form.controls.environment.value).toBe('');
    component.submit();
    expect(received).not.toHaveBeenCalled();
  });
  it('does not show an empty-title error for a populated locked form', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const title = fixture.componentInstance.form.controls.title;
    title.setValue('Existing work');
    title.markAsTouched();
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Give this work a title.',
    );
  });
  it('creates a typed draft with owner separate from primary assignee', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.componentRef.setInput('actor', 'lead');
    fixture.componentRef.setInput('members', workDetailFixture().members);
    fixture.componentRef.setInput(
      'environments',
      workDetailFixture().environments,
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const form = fixture.componentInstance;
    form.form.patchValue({
      type: 'case',
      title: 'Investigate missing shipment',
      assigneeIds: ['developer'],
      primaryAssigneeId: 'developer',
    });
    const received = vi.fn();
    form.submitted.subscribe(received);
    form.submit();
    expect(received).toHaveBeenCalledWith(
      expect.objectContaining({
        draft: expect.objectContaining({
          type: 'case',
          ownerId: 'lead',
          assigneeIds: ['developer'],
          primaryAssigneeId: 'developer',
        }),
        contextScope: { environmentId: 'demo', identityDomain: 'northwind' },
      }),
    );
  });
  it('keeps identity domains distinct within the same environment and inherits the exact parent scope', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    const first = workDetailFixture().environments[0];
    fixture.componentRef.setInput('environments', [
      first,
      { ...first, identityDomain: 'shipping', title: 'Shipping' },
    ]);
    fixture.componentRef.setInput('initialScope', {
      environmentId: first.environmentId,
      identityDomain: 'shipping',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    const c = fixture.componentInstance,
      received = vi.fn();
    c.submitted.subscribe(received);
    c.form.controls.title.setValue('Shipment');
    c.submit();
    expect(received).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contextScope: {
          environmentId: first.environmentId,
          identityDomain: 'shipping',
        },
      }),
    );
    c.form.controls.environment.setValue(c.scopeKey(first));
    c.submit();
    expect(received).toHaveBeenLastCalledWith(
      expect.objectContaining({
        contextScope: {
          environmentId: first.environmentId,
          identityDomain: first.identityDomain,
        },
      }),
    );
  });
  it('does not submit empty titles or a primary assignee outside the assigned set', () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.componentRef.setInput(
      'environments',
      workDetailFixture().environments,
    );
    fixture.detectChanges();
    const c = fixture.componentInstance;
    const received = vi.fn();
    c.submitted.subscribe(received);
    c.form.patchValue({ title: '   ' });
    c.submit();
    expect(received).not.toHaveBeenCalled();
    c.form.patchValue({
      title: 'Task',
      assigneeIds: ['developer'],
      primaryAssigneeId: 'outsider',
    });
    c.submit();
    expect(received).not.toHaveBeenCalled();
  });
  it('updates member labels when data arrives after first render', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.componentInstance.showMore.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.componentRef.setInput('members', workDetailFixture().members);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Team Lead');
  });
  it('keeps optional fields behind More options on create, and opens them on edit or when the draft prefills them', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.componentRef.setInput('members', workDetailFixture().members);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('[formControlName="ownerId"]')).toBeNull();
    expect(el.querySelector('[formControlName="environment"]')).not.toBeNull();
    (el.querySelector('ion-item.more-options') as HTMLElement).click();
    await fixture.whenStable();
    expect(el.querySelector('[formControlName="ownerId"]')).not.toBeNull();
    const prefilled = TestBed.createComponent(WorkFormComponent);
    prefilled.componentRef.setInput('actor', 'lead');
    prefilled.componentRef.setInput('initial', {
      type: 'case',
      title: 'Delegated',
      priority: 'normal',
      assigneeIds: ['lead'],
      criteria: 'Link a remediation task.',
    });
    prefilled.detectChanges();
    await prefilled.whenStable();
    expect(
      prefilled.nativeElement.querySelector('[formControlName="criteria"]'),
    ).not.toBeNull();
    const defaults = TestBed.createComponent(WorkFormComponent);
    defaults.componentRef.setInput('actor', 'lead');
    defaults.componentRef.setInput('initial', {
      type: 'task',
      title: 'Plain',
      priority: 'normal',
      assigneeIds: ['lead'],
      ownerId: 'lead',
    });
    defaults.detectChanges();
    await defaults.whenStable();
    expect(
      defaults.nativeElement.querySelector('[formControlName="criteria"]'),
    ).toBeNull();
    const edit = TestBed.createComponent(WorkFormComponent);
    edit.componentRef.setInput('editing', true);
    edit.detectChanges();
    await edit.whenStable();
    expect(
      edit.nativeElement.querySelector('[formControlName="ownerId"]'),
    ).not.toBeNull();
  });
  it('puts the submit as the one solid full-width button after the last field', async () => {
    const fixture = TestBed.createComponent(WorkFormComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const buttons = Array.from(el.querySelectorAll('ion-button'));
    const solid = buttons.filter((b) => b.getAttribute('fill') === 'solid');
    expect(solid).toHaveLength(1);
    expect(solid[0].getAttribute('type')).toBe('submit');
    expect(solid[0].getAttribute('expand')).toBe('block');
    expect(el.querySelector('ion-footer, ion-buttons')).toBeNull();
    const fields = el.querySelectorAll('ion-item');
    const last = fields[fields.length - 1];
    expect(
      last.compareDocumentPosition(solid[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
