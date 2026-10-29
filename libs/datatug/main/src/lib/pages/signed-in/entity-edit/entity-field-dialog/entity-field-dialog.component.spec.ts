import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PopoverController } from '@ionic/angular';

import { EntityFieldDialogComponent } from './entity-field-dialog.component';
import { provideMockErrorLogger } from '../../../../testing/error-logger.spec-helper';

describe('EntityFieldDialogComponent (real template)', () => {
  let fixture: ComponentFixture<EntityFieldDialogComponent>;
  const dismiss = vi.fn(() => Promise.resolve(true));

  beforeEach(async () => {
    dismiss.mockClear();
    await TestBed.configureTestingModule({
      imports: [EntityFieldDialogComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: PopoverController, useValue: { dismiss } },
        provideMockErrorLogger(),
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(EntityFieldDialogComponent);
    fixture.detectChanges();
  });

  const el = () => fixture.nativeElement as HTMLElement;
  const add = () => el().querySelector('[data-testid="add-property"]') as HTMLElement & { disabled: boolean };
  async function fill(selector: string, event: string, value: string) {
    const control = el().querySelector(selector) as HTMLInputElement;
    control.value = value;
    control.dispatchEvent(new CustomEvent(event));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('labels the Field ID, the Type and the pattern instead of using a placeholder', () => {
    expect(el().querySelector('ion-input[label="Field ID"]')).not.toBeNull();
    expect(el().querySelector('ion-select[label="Type"]')).not.toBeNull();
    expect(el().querySelector('ion-input[placeholder]')).toBeNull();
  });

  it('keeps Add property disabled until a Type and a Field ID are given, then returns the property', async () => {
    expect(add().disabled).toBe(true);
    await fill('ion-input[label="Field ID"]', 'ionInput', 'Name');
    expect(add().disabled).toBe(true);
    await fill('ion-select[label="Type"]', 'ionChange', 'string');
    expect(add().disabled).toBe(false);
    add().click();
    expect(dismiss).toHaveBeenCalledWith({ id: 'Name', type: 'string' }, 'save');
  });

  it('refuses a property ID the entity already has, regardless of case', async () => {
    fixture.componentInstance.existingIds = ['Name'];
    await fill('ion-select[label="Type"]', 'ionChange', 'string');
    await fill('ion-input[label="Field ID"]', 'ionInput', 'name');
    expect(el().querySelector('[data-testid="duplicate-id"]')?.outerHTML).toContain('already has a property');
    expect(add().disabled).toBe(true);
    add().click();
    expect(dismiss).not.toHaveBeenCalled();
    await fill('ion-input[label="Field ID"]', 'ionInput', 'Title');
    expect(el().querySelector('[data-testid="duplicate-id"]')).toBeNull();
    expect(add().disabled).toBe(false);
  });

  it('does not add when clicked before a Type is chosen', async () => {
    await fill('ion-input[label="Field ID"]', 'ionInput', 'Name');
    add().click();
    expect(dismiss).not.toHaveBeenCalled();
  });

  it('Cancel dismisses with the cancel role and no property', () => {
    const cancel = Array.from(el().querySelectorAll('ion-button')).find((b) => b.textContent?.trim() === 'Cancel') as HTMLElement;
    expect(cancel.getAttribute('fill')).toBe('clear');
    cancel.click();
    expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel');
  });
});
