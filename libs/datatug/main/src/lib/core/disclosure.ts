import { WritableSignal, computed, linkedSignal } from '@angular/core';

/** Why a collapsed form section must show itself, or '' when it may stay shut. */
type DisclosureReason = '' | 'value' | 'error';

/**
 * The one disclosure pattern for optional form sections ("More options",
 * "Advanced settings"): an open/closed signal the user's toggle writes to.
 * It opens when the section holds a non-default value (on first render or
 * when one appears) and whenever one of its fields gets an error. An error
 * may force it open but never closes it, and fixing the error leaves it as
 * it is, so the section never snaps shut under the user.
 */
export function formDisclosure(options: {
  readonly error: () => boolean;
  readonly nonDefault: () => boolean;
}): WritableSignal<boolean> {
  const reason = computed<DisclosureReason>(() =>
    options.error() ? 'error' : options.nonDefault() ? 'value' : '',
  );
  return linkedSignal<DisclosureReason, boolean>({
    source: reason,
    computation: (next, previous) => {
      if (next === 'error') return true;
      if (!previous) return next === 'value';
      if (next === 'value' && previous.source === '') return true;
      return previous.value;
    },
  });
}
