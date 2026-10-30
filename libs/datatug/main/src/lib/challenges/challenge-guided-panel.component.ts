import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
} from '@angular/core';
import {
  IonBadge,
  IonButton,
  IonCard,
  IonCardContent,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  PopoverController,
} from '@ionic/angular';
import type {
  ChallengePart,
  ChallengeStructuredField,
  ChallengeValidator,
} from './challenge-contract';
import { ChallengePageCoordinator } from './challenge-page-coordinator';

/** A per-panel overlay id so one panel never dismisses another panel's dialog. */
let nextOverlayId = 0;

/**
 * Guided challenge presentation layered on the existing query page. It adds no
 * editor and no business branch: every challenge detail comes from the opened
 * manifest, and the SQL itself is edited in the page's existing editor.
 */
@Component({
  selector: 'sneat-datatug-challenge-panel',
  templateUrl: './challenge-guided-panel.component.html',
  styleUrl: './challenge-guided-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonBadge,
    IonButton,
    IonCard,
    IonCardContent,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonNote,
    IonSelect,
    IonSelectOption,
    IonSpinner,
  ],
})
export class ChallengeGuidedPanelComponent {
  protected readonly challenge = inject(ChallengePageCoordinator);
  readonly #popoverController = inject(PopoverController);

  /**
   * This panel's own overlay id, passed as `interfaceOptions.id` to every
   * evidence/Check `ion-select`. Ionic's `ion-select` keeps an open body
   * popover alive when the select unmounts (its installed
   * `disconnectedCallback` only drops observers/controllers), so the panel
   * must hide and dismiss it explicitly. Only the overlay carrying this id is
   * touched; the controller's stable public `dismiss(data, role, id)` API
   * leaves every unrelated dialog alone.
   */
  protected readonly overlayId = `datatug-challenge-evidence-${String(++nextOverlayId)}`;
  protected readonly overlayOptions = {
    id: this.overlayId,
    cssClass: 'datatug-challenge-evidence-overlay',
  };

  protected readonly canSubmit = computed(
    () =>
      this.challenge.canSolve() &&
      !this.challenge.running() &&
      !this.challenge.submitting(),
  );
  protected readonly isAssisted = computed(
    () => this.challenge.hintsRevealed() > 0 || this.challenge.revealed(),
  );

  public constructor() {
    const destroyRef = inject(DestroyRef);
    effect(() => {
      // Pause, hidden-tab masking, an invalid/left route and destroy all make
      // the evidence surface unavailable. Hide the owned popover SYNCHRONOUSLY
      // first, so the dismissal animation cannot paint its options after the
      // mask, then dismiss only this panel's overlay.
      if (this.challenge.editorLocked() || this.challenge.phase() !== 'ready') {
        this.hideOwnedOverlays();
      }
    });
    destroyRef.onDestroy(() => this.hideOwnedOverlays());
  }

  /**
   * Hides and dismisses only this panel's evidence/Check popover. The owned
   * element is marked synchronously (no await) before the public Ionic
   * controller starts its asynchronous dismissal. A different dialog — even
   * the top one — is never addressed: dismissal is scoped by our own id.
   */
  private hideOwnedOverlays(): void {
    const doc = globalThis.document;
    const owned =
      doc === undefined ? null : doc.getElementById(this.overlayId);
    if (owned !== null) {
      owned.classList.add('datatug-challenge-evidence-masked');
      owned.style.setProperty('visibility', 'hidden');
      owned.style.setProperty('pointer-events', 'none');
      owned.setAttribute('aria-hidden', 'true');
    }
    try {
      void this.#popoverController
        .dismiss(undefined, undefined, this.overlayId)
        .catch(() => undefined);
    } catch {
      // No overlay of ours is present: nothing to dismiss.
    }
  }

  protected retryOpen(): void {
    void this.challenge.ensureOpen();
  }

  protected async reset(): Promise<void> {
    await this.challenge.resetWithConfirmation();
  }

  protected submit(): void {
    void this.challenge.submit();
  }

  protected structuredValue(
    part: ChallengePart,
    field: ChallengeStructuredField,
  ): string | string[] {
    const values = this.challenge.structuredSelections()[part.id]?.[field.id] ?? [];
    return field.cardinality === 'multi' ? [...values] : (values[0] ?? '');
  }

  protected selectStructured(
    part: ChallengePart,
    field: ChallengeStructuredField,
    event: Event,
  ): void {
    const raw = (event as CustomEvent<{ value?: unknown }>).detail?.value;
    const values = Array.isArray(raw)
      ? raw.filter((value): value is string => typeof value === 'string')
      : typeof raw === 'string' && raw !== ''
        ? [raw]
        : [];
    this.challenge.setStructuredSelection(part.id, field.id, values);
  }

  protected selectCheck(part: ChallengePart, event: Event): void {
    const value = (event as CustomEvent<{ value?: unknown }>).detail?.value;
    this.challenge.setCheckQuery(part.id, typeof value === 'string' ? value : '');
  }

  protected checkValue(part: ChallengePart): string {
    return this.challenge.checkQuerySelections()[part.id] ?? '';
  }

  /** The declared saved-query id a `/2` training Check is bound to. */
  protected declaredCheckBinding(part: ChallengePart): string {
    return part.checkDefinition?.queryIds[0] ?? 'none';
  }

  protected checkPartSelected(partId: string): boolean {
    return this.challenge.selectedSqlPartId() === partId;
  }

  protected selectCheckPart(partId: string): void {
    this.challenge.selectCheckPart(partId);
  }

  protected checkDraft(partId: string): string {
    return this.challenge.sqlDrafts()[partId] ?? '';
  }

  protected sqlPartSelected(partId: string): boolean {
    return this.challenge.selectedSqlPartId() === partId;
  }

  protected selectSqlPart(partId: string): void {
    this.challenge.selectSqlPart(partId);
  }

  protected sqlDraft(partId: string): string {
    return this.challenge.sqlDrafts()[partId] ?? '';
  }

  protected expectation(part: ChallengePart): ChallengeValidator {
    return (
      this.challenge.checkExpectations()[part.id] ?? {
        id: `${part.id}-check`,
        scope: '',
        kind: '',
        severity: '',
      }
    );
  }

  protected expectationCount(part: ChallengePart): string {
    const expected = this.expectation(part).expected;
    return expected === undefined ? '' : String(expected.value ?? '');
  }

  protected selectExpectation(
    part: ChallengePart,
    field: 'scope' | 'kind' | 'severity',
    event: Event,
  ): void {
    const value = (event as CustomEvent<{ value?: unknown }>).detail?.value;
    this.challenge.setCheckExpectation(part.id, {
      [field]: typeof value === 'string' ? value : '',
    });
  }

  protected countExpectation(part: ChallengePart, event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const raw = (input?.value ?? '').trim();
    this.challenge.setCheckExpectation(part.id, {
      expected:
        raw === ''
          ? undefined
          : /^\d{1,5}$/u.test(raw)
            ? { type: 'integer', value: raw }
            : undefined,
    });
  }

  protected shortCommit(commit: string): string {
    return commit.slice(0, 10);
  }
}
