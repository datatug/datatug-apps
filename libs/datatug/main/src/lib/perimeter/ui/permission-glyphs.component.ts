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
  timeOutline,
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
  isStale,
  lookup,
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
  timeOutline,
  trashOutline,
  warningOutline,
});

interface Glyph {
  readonly icon: string;
  readonly label: string;
}

export interface GlyphCell {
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
  /** "until ..." text, present for a time-limited allow. */
  readonly until?: string;
  readonly blockers: readonly string[];
  readonly restrictions: readonly string[];
  readonly aria: string;
}

export interface GlyphContext {
  readonly asOf?: string | null;
  readonly validUntil?: string | null;
  /** The host's current server time; without it every answer is stale (fails closed). */
  readonly now?: string | null;
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object';
const isStr = (x: unknown): boolean => typeof x === 'string';

/** Field-level shape check of a server answer; anything else is malformed and renders Unknown. */
function isWellFormed(a: PermissionAnswer): boolean {
  if (!isObj(a)) return false;
  const list = (
    l: unknown,
    ok: (x: Record<string, unknown>) => boolean,
  ): boolean =>
    l === undefined || (Array.isArray(l) && l.every((x) => isObj(x) && ok(x)));
  return (
    list(
      a.sources,
      (x) =>
        isStr(x['kind']) &&
        (x['expiresAt'] === undefined || isStr(x['expiresAt'])) &&
        (x['label'] === undefined || isStr(x['label'])),
    ) &&
    list(a.blockers, (x) => isStr(x['code'])) &&
    list(a.restrictions, (x) => isStr(x['kind']) && isStr(x['effect']))
  );
}

/**
 * One view-model for a permission cell: the visible parts and the screen-reader sentence come from the same
 * data, so they cannot drift. Pure; unit-testable without TestBed.
 */
export function buildGlyphCell(
  permission: string,
  rawAnswer: PermissionAnswer | undefined,
  ctx: GlyphContext = {},
): GlyphCell {
  const g = lookup(PERMISSION_GRAMMAR, permission);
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

  if (!rawAnswer) {
    return {
      permission,
      known,
      glyphs,
      label,
      note: g?.note,
      blockers: [],
      restrictions: [],
      aria: g?.note ? `${base}: ${g.note}` : base,
    };
  }
  // A stale or malformed answer is never shown as it was: it is Unknown.
  const stale = isStale(ctx.validUntil, ctx.now);
  const badShape = !isWellFormed(rawAnswer);
  const answer: PermissionAnswer =
    stale || badShape ? { decision: 'indeterminate' } : rawAnswer;
  const key = displayState(answer);
  const sg = DISPLAY_STATE_GRAMMAR[key];
  const sources = answer.sources ?? [];
  const timed = sources.filter((s) => !!s.expiresAt);
  const malformed = timed.some((s) => !formatTimeUtc(s.expiresAt));
  const allTimed = sources.length > 0 && timed.length === sources.length;
  let until: string | undefined;
  if (key === 'allowed' && timed.length) {
    if (malformed) {
      until = 'end time unknown';
    } else if (allTimed) {
      const latest = timed
        .map((s) => s.expiresAt as string)
        .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
      until = `until ${formatTimeUtc(latest, ctx.asOf ?? ctx.now)}`;
    }
  }
  const enforcement =
    lookup(ENFORCEMENT_LABEL, answer.enforcement) ?? ENFORCEMENT_MISSING_LABEL;
  const blockers = (answer.blockers ?? []).map((b) => b.code);
  const restrictions = (answer.restrictions ?? []).map(
    (r) => `${r.kind} ${r.effect}`,
  );
  const first = key === 'allowed' ? sources[0] : undefined;
  const via = first
    ? ` by ${first.kind}${first.label ? ` from ${first.label}` : ''}`
    : '';
  const aria =
    `${base}: ${sg.label.toLowerCase()}` +
    (until ? ` ${until}` : '') +
    via +
    (blockers.length ? `, blocked by ${blockers.join(', ')}` : '') +
    (restrictions.length ? `, restricted by ${restrictions.join(', ')}` : '') +
    `, ${enforcement.toLowerCase()}` +
    (stale ? ', answer is stale' : '') +
    (badShape ? ', answer is malformed' : '') +
    (g?.note ? `, ${g.note}` : '');
  return {
    permission,
    known,
    glyphs,
    label,
    note: g?.note,
    state: { key, icon: sg.icon, label: sg.label, struck: !!sg.struck },
    enforcement,
    until,
    blockers,
    restrictions,
    aria,
  };
}

/**
 * Icon plus text label for each permission, optionally with the evaluator's answer per permission and its
 * "as of" time. Pure presentation: the state shown is exactly what `displayState()` maps from the answer.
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
    .cell,
    .visible {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
    }
    .struck {
      text-decoration: line-through;
    }
    .note,
    .tag,
    .as-of {
      font-size: 0.85em;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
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
        >
          <span class="sr-only">{{ cell.aria }}</span>
          <span class="visible" aria-hidden="true">
            @for (g of cell.glyphs; track $index) {
              <ion-icon [attr.name]="g.icon" />
            }
            <span class="label">{{ cell.label }}</span>
            @if (cell.state; as s) {
              <ion-icon
                class="state-icon"
                [class.struck]="s.struck"
                [attr.name]="s.icon"
              />
              <span class="state-label" [class.struck]="s.struck">{{
                s.label
              }}</span>
            }
            @if (cell.until) {
              <ion-icon class="time-icon" name="time-outline" />
              <span class="until">{{ cell.until }}</span>
            }
            @if (cell.enforcement) {
              <span class="tag enforcement">{{ cell.enforcement }}</span>
            }
            @for (r of cell.restrictions; track $index) {
              <span class="tag restriction">{{ r }}</span>
            }
            @for (b of cell.blockers; track $index) {
              <span class="tag blocker">{{ b }}</span>
            }
            @if (cell.note) {
              <span class="note">{{ cell.note }}</span>
            }
          </span>
        </li>
      }
    </ul>
    @if (answers()) {
      <p class="as-of">{{ asOfText() }}</p>
    }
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
  /** The answer's control-plane time. Always shown with an answer; `null` renders "as of unknown". */
  readonly asOf = input<string | null | undefined>(null);
  /** The answer lease end. Missing, unparseable or not after `now` renders every cell Unknown (stale). */
  readonly validUntil = input<string | null>(null);
  /** The host's current server time, distinct from the answer's `asOf`. Without it nothing renders as Allowed. */
  readonly now = input<string | null>(null);
  /** The evaluator's `limitations[]`, listed verbatim. */
  readonly limitations = input<readonly string[]>([]);

  protected readonly cells = computed<readonly GlyphCell[]>(() => {
    const a = this.answers();
    const ctx = {
      asOf: this.asOf(),
      validUntil: this.validUntil(),
      now: this.now(),
    };
    return this.permissions().map((p) =>
      buildGlyphCell(p, a ? lookup(a, p) : undefined, ctx),
    );
  });

  protected readonly asOfText = computed(() => {
    const t = formatTimeUtc(this.asOf());
    return t ? `as of ${t}` : 'as of unknown';
  });
}
