import { computed, Injectable, signal, type Signal } from '@angular/core';

interface FeedbackTriggerPort {
  readonly available: Signal<boolean>;
  readonly loading: Signal<boolean>;
  readonly failed: Signal<boolean>;
  readonly label: Signal<string>;
  open(event: Event): void;
  retry(event: Event): void;
}

/** Embedded entries activate the app's one persistent feedback owner. No page context crosses this port. */
@Injectable({ providedIn: 'root' })
export class ImproveItFeedbackTrigger {
  private readonly owner = signal<FeedbackTriggerPort | undefined>(undefined);
  readonly available = computed(() => this.owner()?.available() ?? false);
  readonly loading = computed(() => this.owner()?.loading() ?? false);
  readonly label = computed(
    () => this.owner()?.label() ?? 'Suggest an improvement',
  );

  connect(owner: FeedbackTriggerPort): () => void {
    // A second shell must not replace the document's established entry owner.
    if (this.owner() && this.owner() !== owner) return () => undefined;
    this.owner.set(owner);
    return () => {
      if (this.owner() === owner) this.owner.set(undefined);
    };
  }

  open(event: Event): void {
    const owner = this.owner();
    if (!owner?.available() || owner.loading()) return;
    if (owner.failed()) owner.retry(event);
    else owner.open(event);
  }
}
