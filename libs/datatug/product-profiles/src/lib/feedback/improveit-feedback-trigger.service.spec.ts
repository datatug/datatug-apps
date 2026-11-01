import { signal } from '@angular/core';
import { ImproveItFeedbackTrigger } from './improveit-feedback-trigger.service';

function owner() {
  return {
    available: signal(true),
    loading: signal(false),
    failed: signal(false),
    label: signal('Suggest an improvement'),
    open: vi.fn(),
    retry: vi.fn(),
  };
}

it('forwards the original activation to one owner and shares loading, retry and availability', () => {
  const trigger = new ImproveItFeedbackTrigger();
  const host = owner();
  const event = new Event('click');
  expect(trigger.available()).toBe(false);
  trigger.open(event);
  const disconnect = trigger.connect(host);
  trigger.open(event);
  expect(host.open).toHaveBeenCalledExactlyOnceWith(event);

  host.loading.set(true);
  host.label.set('Loading feedback…');
  expect(trigger.loading()).toBe(true);
  expect(trigger.label()).toBe('Loading feedback…');
  trigger.open(event);
  expect(host.open).toHaveBeenCalledTimes(1);

  host.loading.set(false);
  host.failed.set(true);
  trigger.open(event);
  expect(host.retry).toHaveBeenCalledExactlyOnceWith(event);
  host.available.set(false);
  trigger.open(event);
  expect(trigger.available()).toBe(false);
  expect(host.retry).toHaveBeenCalledTimes(1);
  disconnect();
  expect(trigger.available()).toBe(false);
});

it('does not let a second shell replace or disconnect the established owner', () => {
  const trigger = new ImproveItFeedbackTrigger();
  const first = owner();
  const second = owner();
  const disconnect = trigger.connect(first);
  trigger.connect(second)();
  const event = new Event('click');
  trigger.open(event);
  expect(first.open).toHaveBeenCalledExactlyOnceWith(event);
  expect(second.open).not.toHaveBeenCalled();
  disconnect();
  trigger.connect(second);
  trigger.open(event);
  expect(second.open).toHaveBeenCalledExactlyOnceWith(event);
});
