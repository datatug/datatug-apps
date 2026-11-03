import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addCircleOutline,
  alertCircleOutline,
  checkmarkCircle,
  closeCircleOutline,
  codeOutline,
  createOutline,
  eyeOutline,
  helpCircleOutline,
  keyOutline,
  layersOutline,
  lockClosed,
  trashOutline,
  warningOutline,
} from 'ionicons/icons';
import {
  DISPLAY_STATE_GRAMMAR,
  ENFORCEMENT_LABEL,
  ENFORCEMENT_MISSING_LABEL,
  PERMISSION_GRAMMAR,
  UNKNOWN_PERMISSION_ICON,
  WRITE_MEMBERS,
} from './perimeter-grammar';
import {
  displayState,
  DisplayState,
  formatTimeUtc,
  PermissionAnswer,
} from './perimeter.models';

addIcons({
  addCircleOutline,
  alertCircleOutline,
  checkmarkCircle,
  closeCircleOutline,
  codeOutline,
  createOutline,
  eyeOutline,
  helpCircleOutline,
  keyOutline,
  layersOutline,
  lockClosed,
  trashOutline,
  warningOutline,
});

interface Glyph {
  readonly icon: string;
  readonly label: string;
}

interface GlyphCell {
  readonly permission: string;
  readonly known: boolean;
  readonly glyphs: readonly Glyph[];
  readonly label: string;
  readonly note?: string;
  readonly state?: {
    readonly key: DisplayState;
    readonly icon: string;
    readonly label: string;
    readonly struck: boolean;
  };
  readonly enforcement?: string;
  readonly until?: string;
  readonly blockers: readonly string[];
  readonly aria: string;
}

/**
 * Icon plus text label for each permission, optionally with the evaluator's answer per permission. Pure
 * presentation: the state shown is exactly what `displayState()` maps from the server's answer.
 */
@Component({
  selector: 'sneat-datatug-permission-glyphs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonIcon],
  styles: `
    .cells {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-wrap: wrap;
      gap: 8px 16px;
    }
    .cell {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .struck {
      text-decoration: line-through;
    }
    .note,
    .tag {
      font-size: 0.85em;
    }
  `,
  template: `
    <ul class="cells" role="list">
      @for (cell of cells(); track cell.permission) {
        <li
          class="cell"
          role="listitem"
          [attr.data-permission]="cell.permission"
          [attr.data-state]="cell.state?.key ?? null"
          [attr.aria-label]="cell.aria"
        >
          @for (g of cell.glyphs; track g.icon) {
            <ion-icon [attr.name]="g.icon" aria-hidden="true" />
          }
          <span class="label">{{ cell.label }}</span>
          @if (cell.state; as s) {
            <ion-icon
              class="state-icon"
              [class.struck]="s.struck"
              [attr.name]="s.icon"
              aria-hidden="true"
            />
            <span class="state-label" [class.struck]="s.struck">{{
              s.label
            }}</span>
          }
          @if (cell.until) {
            <span class="until">until {{ cell.until }}</span>
          }
          @if (cell.enforcement) {
            <span class="tag enforcement">{{ cell.enforcement }}</span>
          }
          @for (b of cell.blockers; track b) {
            <span class="tag blocker">{{ b }}</span>
          }
          @if (cell.note) {
            <span class="note">{{ cell.note }}</span>
          }
        </li>
      }
    </ul>
    @if (limitations().length) {
      <ul class="limitations">
        @for (l of limitations(); track $index) {
          <li>{{ l }}</li>
        }
      </ul>
    }
  `,
})
export class PermissionGlyphsComponent {
  readonly permissions = input<readonly string[]>([]);
  /** The evaluator's answer per permission; absent = no answer shown (glyph and label only). */
  readonly answers = input<Readonly<Record<string, PermissionAnswer>> | null>(
    null,
  );
  /** The evaluator's `limitations[]`, listed verbatim. */
  readonly limitations = input<readonly string[]>([]);

  protected readonly cells = computed<readonly GlyphCell[]>(() =>
    this.permissions().map((p) => this.cell(p)),
  );

  private cell(permission: string): GlyphCell {
    const g = PERMISSION_GRAMMAR[permission];
    const known = !!g;
    const label = g?.label ?? `Unknown permission "${permission}"`;
    const base = g?.aria ?? label;
    const glyphs: Glyph[] = !g
      ? [{ icon: UNKNOWN_PERMISSION_ICON, label }]
      : permission === 'data.write'
        ? WRITE_MEMBERS.map((m) => ({
            icon: PERMISSION_GRAMMAR[m].icon,
            label: PERMISSION_GRAMMAR[m].label,
          }))
        : [{ icon: g.icon, label: g.label }];

    const answer = this.answers()?.[permission];
    if (!answer) {
      return {
        permission,
        known,
        glyphs,
        label,
        note: g?.note,
        blockers: [],
        aria: g?.note ? `${base}: ${g.note}` : base,
      };
    }
    const key = displayState(answer);
    const sg = DISPLAY_STATE_GRAMMAR[key];
    const sources = answer.sources ?? [];
    const allTimed =
      sources.length > 0 && sources.every((s) => !!formatTimeUtc(s.expiresAt));
    const until = allTimed
      ? formatTimeUtc(
          sources
            .map((s) => s.expiresAt as string)
            .sort((a, b) => Date.parse(b) - Date.parse(a))[0],
        )
      : null;
    const enforcement =
      (answer.enforcement && ENFORCEMENT_LABEL[answer.enforcement]) ||
      ENFORCEMENT_MISSING_LABEL;
    const blockers = (answer.blockers ?? []).map((b) => b.code);
    const first = key === 'allowed' ? sources[0] : undefined;
    const via = first
      ? ` by ${first.kind}${first.label ? ` from ${first.label}` : ''}`
      : '';
    const aria =
      `${base}: ${sg.label.toLowerCase()}` +
      (key === 'allowed' && until ? ` until ${until}` : '') +
      via +
      (blockers.length ? `, blocked by ${blockers.join(', ')}` : '') +
      `, ${enforcement.toLowerCase()}` +
      (g?.note ? `, ${g.note}` : '');
    return {
      permission,
      known,
      glyphs,
      label,
      note: g?.note,
      state: { key, icon: sg.icon, label: sg.label, struck: !!sg.struck },
      enforcement,
      until: key === 'allowed' && until ? until : undefined,
      blockers,
      aria,
    };
  }
}
