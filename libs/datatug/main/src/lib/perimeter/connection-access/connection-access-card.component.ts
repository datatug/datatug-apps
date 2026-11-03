import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import {
  IonCard,
  IonCardContent,
  IonItemDivider,
  IonLabel,
  IonSpinner,
} from '@ionic/angular';
import {
  AccessGrant,
  AccessGrantList,
  AccessGrantView,
  AccessResolution,
  AccessSubject,
} from '../../data-access/data-access.models';
import { GrantStateBadgeComponent } from '../ui/grant-state-badge.component';
import { PermissionGlyphsComponent } from '../ui/permission-glyphs.component';
import {
  storedGrantDisplayState,
  formatTimeUtc,
  isStale,
  lookup,
} from '../ui/perimeter.models';
import { SubjectChipComponent } from '../ui/subject-chip.component';

// The connection's configured policy as stored, not the viewer's access: only the server's evaluator decides that.
// `exact-v1` is handled here as a string because `AccessProtection.readPosture` is typed 'all' | 'none' today.
const POSTURE_LABEL: Readonly<Record<string, string>> = {
  all: 'all tables readable by project members (all)',
  none: 'a grant is required (none)',
  'exact-v1': 'exact-table grants only (exact-v1)',
};

interface SubjectGroup {
  readonly key: string;
  readonly subject: AccessSubject;
  readonly rows: readonly GrantRow[];
}
interface GrantRow {
  readonly view: AccessGrantView;
  readonly scope: string;
  readonly onBehalf: boolean;
}

/** Collision-free: realm and id may contain ":". */
function subjectKey(s: AccessSubject): string {
  return JSON.stringify([s.kind, s.realm, s.id]);
}

function scopeText(v: AccessGrantView): string {
  const objects = v.grant.scope.objects ?? [];
  return objects.length
    ? objects.map((o) => `${o.namespace}.${o.name}`).join(', ')
    : 'Whole connection';
}

/**
 * Read-only "Access on this connection" cards. Inputs only: it injects no service and composes nothing. Rows are
 * shown exactly as the server reports them: grant lists use the server's `effectiveState`; resolution rows carry
 * only the stored state, so Expired/Unknown is derived from the resolution's own `serverTime`, never a client clock.
 */
@Component({
  selector: 'sneat-datatug-connection-access-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    @media (prefers-reduced-motion: reduce) {
      ion-spinner {
        display: none;
      }
    }
  `,
  imports: [
    IonCard,
    IonCardContent,
    IonItemDivider,
    IonLabel,
    IonSpinner,
    GrantStateBadgeComponent,
    PermissionGlyphsComponent,
    SubjectChipComponent,
  ],
  template: `
    <ion-card class="active-grants">
      <ion-item-divider color="light">
        <ion-label>Grants on this connection</ion-label>
      </ion-item-divider>
      <ion-card-content>
        <p class="grants-only">
          Grants only. Standing access from roles is not shown yet.
        </p>
        @if (loading()) {
          <p class="loading"><ion-spinner name="dots" /> Loading grants...</p>
        } @else if (error()) {
          <p class="error" role="alert">
            Could not load grants: {{ error() }}. Nothing is shown as allowed.
          </p>
        } @else if (!grants()) {
          <p class="missing">Grants are not available.</p>
        } @else if (!groups().length) {
          <p class="empty">No grants on this connection.</p>
        } @else {
          <p class="as-of">as of {{ asOf(grants()?.serverTime) }}</p>
          @if (listOutdated()) {
            <p class="outdated">This list may be out of date.</p>
          }
          @for (g of groups(); track g.key) {
            <section class="subject-group" [attr.data-subject]="g.key">
              <sneat-datatug-subject-chip [subject]="g.subject" />
              @for (r of g.rows; track r.view.grant.id) {
                <div class="grant-row" [attr.data-grant]="r.view.grant.id">
                  <sneat-datatug-grant-state-badge
                    [state]="r.view.effectiveState"
                    [expiresAt]="r.view.grant.expiresAt"
                    [serverTime]="grants()?.serverTime ?? null"
                  />
                  <sneat-datatug-permission-glyphs
                    [permissions]="r.view.grant.permissions"
                  />
                  <span class="scope">{{ r.scope }}</span>
                  @if (r.onBehalf) {
                    <span class="on-behalf"
                      >Requested by {{ r.view.grant.requestedBy.id }} &rarr; for
                      {{ r.view.grant.subject.id }}</span
                    >
                  }
                  <span class="reason">{{ r.view.grant.reason }}</span>
                </div>
              }
            </section>
          }
        }
      </ion-card-content>
    </ion-card>

    <ion-card class="my-access">
      <ion-item-divider color="light">
        <ion-label>My access on this connection</ion-label>
      </ion-item-divider>
      <ion-card-content>
        <p class="grants-only">
          Grants only. Standing access from roles is not shown yet.
        </p>
        @if (loading()) {
          <p class="loading">
            <ion-spinner name="dots" /> Loading your access...
          </p>
        } @else if (error()) {
          <p class="error" role="alert">
            Could not load your access: {{ error() }}. Nothing is shown as
            allowed.
          </p>
        } @else if (resolution(); as res) {
          <sneat-datatug-subject-chip [subject]="res.subject" />
          <p class="connection">{{ res.protection.name }}</p>
          <p class="as-of">as of {{ asOf(res.serverTime) }}</p>
          <p class="posture">
            Connection policy: {{ posture() }}.
            @if (res.protection.readOnly) {
              Connection is read-only.
            }
            Your effective access is decided by the server.
          </p>
          @if (stale()) {
            <p class="stale" role="alert">
              This answer is stale or its lease is unreadable. Nothing is shown
              as current.
            </p>
          }
          @if (!res.grants.length) {
            <p class="empty">You have no grants on this connection.</p>
          } @else {
            @for (grant of res.grants; track grant.id) {
              <div class="grant-row" [attr.data-grant]="grant.id">
                <sneat-datatug-grant-state-badge
                  [state]="rowState(grant, res)"
                  [expiresAt]="grant.expiresAt"
                  [serverTime]="res.serverTime"
                />
                <sneat-datatug-permission-glyphs
                  [permissions]="grant.permissions"
                />
                <span class="reason">{{ grant.reason }}</span>
              </div>
            }
          }
        } @else {
          <p class="missing">
            Your access on this connection is not available. Nothing is shown as
            allowed.
          </p>
        }
      </ion-card-content>
    </ion-card>
  `,
})
export class ConnectionAccessCardComponent {
  readonly grants = input<AccessGrantList | null | undefined>(null);
  readonly resolution = input<AccessResolution | null | undefined>(null);
  readonly loading = input(false);
  readonly error = input<string | null>(null);
  /**
   * The host's current server time, distinct from the resolution's own `serverTime`. Without it, "My access"
   * is stale and shows Unknown rows (fails closed).
   */
  readonly now = input<string | null>(null);

  protected readonly groups = computed<readonly SubjectGroup[]>(() => {
    const byKey = new Map<
      string,
      { subject: AccessSubject; rows: GrantRow[] }
    >();
    for (const view of this.grants()?.grants ?? []) {
      const key = subjectKey(view.grant.subject);
      const entry = byKey.get(key) ?? { subject: view.grant.subject, rows: [] };
      entry.rows.push({
        view,
        scope: scopeText(view),
        onBehalf:
          subjectKey(view.grant.requestedBy) !== subjectKey(view.grant.subject),
      });
      byKey.set(key, entry);
    }
    return [...byKey].map(([key, e]) => ({ key, ...e }));
  });

  protected readonly stale = computed(() => {
    const r = this.resolution();
    if (!r) return false;
    const now = Date.parse(this.now() ?? '');
    const own = Date.parse(r.serverTime);
    // Also stale when the host clock is behind the resolution, or its lease does not outlast its own time.
    return (
      isStale(r.validUntil, this.now()) ||
      Number.isNaN(own) ||
      now < own ||
      Date.parse(r.validUntil) <= own
    );
  });

  /** True once the host's `now` is more than 60 s past the grants list's server time. */
  protected readonly listOutdated = computed(() => {
    const age =
      Date.parse(this.now() ?? '') -
      Date.parse(this.grants()?.serverTime ?? '');
    return age > 60_000;
  });

  protected readonly posture = computed(() => {
    const p: string | undefined = this.resolution()?.protection.readPosture;
    if (!p) return 'unknown (treated as no access)';
    return (
      lookup(POSTURE_LABEL, p) ?? `unrecognised "${p}" (treated as no access)`
    );
  });

  protected asOf(t: string | null | undefined): string {
    return formatTimeUtc(t) ?? 'unknown';
  }

  /** The resolution carries stored states: derive Expired/Unknown from the server's own time; stale = Unknown. */
  protected rowState(grant: AccessGrant, res: AccessResolution): string {
    return this.stale()
      ? 'unknown'
      : storedGrantDisplayState(grant.state, grant.expiresAt, res.serverTime);
  }
}
