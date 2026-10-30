import { signal } from '@angular/core';
import { formDisclosure } from './disclosure';

describe('formDisclosure', () => {
  it('starts closed for default values and open for non-default ones', () => {
    expect(formDisclosure({ error: () => false, nonDefault: () => false })()).toBe(false);
    expect(formDisclosure({ error: () => false, nonDefault: () => true })()).toBe(true);
  });

  it('opens on an error and stays open after the error is fixed', () => {
    const error = signal(false);
    const open = formDisclosure({ error, nonDefault: () => false });
    expect(open()).toBe(false);
    error.set(true);
    expect(open()).toBe(true);
    error.set(false);
    expect(open()).toBe(true);
  });

  it('keeps the user toggle until a new error or a newly non-default value', () => {
    const error = signal(false);
    const nonDefault = signal(false);
    const open = formDisclosure({ error, nonDefault });
    open.set(true);
    expect(open()).toBe(true);
    open.set(false);
    expect(open()).toBe(false);
    nonDefault.set(true);
    expect(open()).toBe(true);
    open.set(false);
    error.set(true);
    expect(open()).toBe(true);
    open.set(false);
    error.set(false);
    expect(open()).toBe(false);
  });
});
