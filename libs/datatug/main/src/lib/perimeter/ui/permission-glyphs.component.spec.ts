import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  DISPLAY_STATE_GRAMMAR,
  ENFORCEMENT_LABEL,
  PERMISSION_GRAMMAR,
} from './perimeter-grammar';
import { displayState, PermissionAnswer } from './perimeter.models';
import {
  buildGlyphCell,
  PermissionGlyphsComponent,
} from './permission-glyphs.component';

const ALL = Object.keys(PERMISSION_GRAMMAR);
const FRESH = {
  validUntil: '2026-11-03T21:05:00Z',
  now: '2026-11-03T21:00:00Z',
};

describe('PermissionGlyphsComponent', () => {
  let fixture: ComponentFixture<PermissionGlyphsComponent>;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(PermissionGlyphsComponent);
    // A fresh lease: valid until 21:05, host server time 21:00.
    fixture.componentRef.setInput('validUntil', FRESH.validUntil);
    fixture.componentRef.setInput('now', FRESH.now);
  });

  // U1-1
  it('renders all 8 permissions with a distinct icon and a text label', () => {
    fixture.componentRef.setInput('permissions', ALL);
    fixture.detectChanges();
    expect(ALL).toHaveLength(8);
    const icons = ALL.map((p) => PERMISSION_GRAMMAR[p].icon);
    expect(new Set(icons).size).toBe(8);
    for (const p of ALL) {
      const cell = el().querySelector(`[data-permission="${p}"]`)!;
      expect(cell.querySelector('ion-icon')).not.toBeNull();
      expect(cell.querySelector('.label')?.textContent?.trim()).toBe(
        PERMISSION_GRAMMAR[p].label,
      );
    }
  });

  it('renders data.write as the grouped insert, update and delete glyphs', () => {
    fixture.componentRef.setInput('permissions', ['data.write']);
    fixture.detectChanges();
    const names = Array.from(
      el().querySelectorAll('[data-permission="data.write"] ion-icon'),
    ).map((i) => i.getAttribute('name'));
    expect(names).toEqual([
      'add-circle-outline',
      'create-outline',
      'trash-outline',
    ]);
    expect(el().textContent).toContain('Write (I+U+D)');
  });

  it('renders an unknown permission explicitly, never as allowed', () => {
    fixture.componentRef.setInput('permissions', ['data.teleport']);
    fixture.detectChanges();
    expect(el().textContent).toContain('Unknown permission "data.teleport"');
    expect(el().querySelector('[data-state]')).toBeNull();
  });

  it('always labels Raw SQL as connection-wide', () => {
    fixture.componentRef.setInput('permissions', ['query.raw']);
    fixture.detectChanges();
    expect(el().textContent).toContain(
      'connection-wide; DataTug cannot narrow it',
    );
  });

  // U1-2
  describe('display states', () => {
    const cases: Record<string, PermissionAnswer> = {
      allowed: { decision: 'allow', enforcement: 'server' },
      denied: {
        decision: 'deny',
        blockers: [{ code: 'NO_GRANT' }],
        enforcement: 'server',
      },
      protected: {
        decision: 'deny',
        blockers: [{ code: 'READ_ONLY_CONNECTION' }],
        enforcement: 'server',
      },
      'not-enforceable': {
        decision: 'deny',
        blockers: [{ code: 'UNSUPPORTED_SCOPE' }],
        enforcement: 'none',
      },
      unknown: { decision: 'indeterminate' },
    };

    it('maps the model answer to the five states', () => {
      for (const [state, answer] of Object.entries(cases)) {
        expect(displayState(answer)).toBe(state);
      }
      expect(displayState(undefined)).toBe('unknown');
      expect(
        displayState({ decision: 'maybe' } as unknown as PermissionAnswer),
      ).toBe('unknown');
      expect(
        displayState({
          decision: 'deny',
          blockers: [{ code: 'ACL_ENFORCEMENT_UNSUPPORTED' }],
        }),
      ).toBe('not-enforceable');
    });

    it('gives every state a distinct icon name and text (not colour only)', () => {
      const g = Object.values(DISPLAY_STATE_GRAMMAR);
      expect(new Set(g.map((s) => s.icon)).size).toBe(5);
      expect(new Set(g.map((s) => s.label)).size).toBe(5);
    });

    it('renders icon and text per state, with the enforcement badge', () => {
      fixture.componentRef.setInput('permissions', ['data.read']);
      for (const [state, answer] of Object.entries(cases)) {
        fixture.componentRef.setInput('answers', { 'data.read': answer });
        fixture.detectChanges();
        const cell = el().querySelector('[data-permission="data.read"]')!;
        expect(cell.getAttribute('data-state')).toBe(state);
        const g =
          DISPLAY_STATE_GRAMMAR[state as keyof typeof DISPLAY_STATE_GRAMMAR];
        expect(cell.querySelector('.state-icon')?.getAttribute('name')).toBe(
          g.icon,
        );
        expect(cell.querySelector('.state-label')?.textContent?.trim()).toBe(
          g.label,
        );
        expect(cell.querySelector('.enforcement')?.textContent?.trim()).toBe(
          answer.enforcement
            ? ENFORCEMENT_LABEL[answer.enforcement]
            : 'Enforcement unknown',
        );
      }
    });

    it('shows each enforcement value as text', () => {
      fixture.componentRef.setInput('permissions', ['data.read']);
      const seen: string[] = [];
      for (const enforcement of ['server', 'honest-client', 'none'] as const) {
        fixture.componentRef.setInput('answers', {
          'data.read': { decision: 'allow', enforcement },
        });
        fixture.detectChanges();
        seen.push(el().querySelector('.enforcement')!.textContent!.trim());
      }
      expect(seen).toEqual([
        'Server-enforced',
        'Honest client only',
        'Not controlled',
      ]);
    });

    it('lists limitations verbatim', () => {
      fixture.componentRef.setInput('permissions', ['data.read']);
      fixture.componentRef.setInput('limitations', [
        'field rules not enforced yet on this connection',
      ]);
      fixture.detectChanges();
      expect(el().querySelector('.limitations')?.textContent).toContain(
        'field rules not enforced yet on this connection',
      );
    });
  });

  // U1-3
  it('gives one aria sentence per cell', () => {
    fixture.componentRef.setInput('permissions', ['data.read', 'data.update']);
    fixture.componentRef.setInput('answers', {
      'data.read': {
        decision: 'allow',
        sources: [
          {
            kind: 'grant',
            id: 'G1',
            expiresAt: '2026-11-03T22:30:00Z',
            label: 'Dana',
          },
        ],
        enforcement: 'server',
      },
      'data.update': {
        decision: 'deny',
        blockers: [{ code: 'READ_ONLY_CONNECTION' }],
        enforcement: 'server',
      },
    });
    fixture.detectChanges();
    const aria = (p: string) =>
      el().querySelector(`[data-permission="${p}"] .sr-only`)!.textContent!;
    expect(aria('data.read')).toContain(
      'Read: allowed until 22:30 UTC by grant from Dana',
    );
    expect(aria('data.update')).toContain(
      'Update: protected, blocked by READ_ONLY_CONNECTION',
    );
  });

  it('shows no "until" when any source has no end time', () => {
    fixture.componentRef.setInput('permissions', ['data.read']);
    fixture.componentRef.setInput('answers', {
      'data.read': {
        decision: 'allow',
        sources: [
          { kind: 'grant', id: 'G1', expiresAt: '2026-11-03T22:30:00Z' },
          { kind: 'role', id: 'R1' },
        ],
        enforcement: 'server',
      },
    });
    fixture.detectChanges();
    expect(el().querySelector('.until')).toBeNull();
  });

  it('shows the time-outline glyph and "until" for a time-limited allow, with the date when not the same UTC day', () => {
    fixture.componentRef.setInput('permissions', ['data.read']);
    fixture.componentRef.setInput('asOf', '2026-11-03T21:00:00Z');
    fixture.componentRef.setInput('answers', {
      'data.read': {
        decision: 'allow',
        sources: [
          { kind: 'grant', id: 'G1', expiresAt: '2026-11-04T01:00:00Z' },
        ],
        enforcement: 'server',
      },
    });
    fixture.detectChanges();
    expect(el().querySelector('.time-icon')?.getAttribute('name')).toBe(
      'time-outline',
    );
    expect(el().querySelector('.until')?.textContent).toBe(
      'until 2026-11-04 01:00 UTC',
    );
  });

  it('treats a malformed source end time as unknown, never unbounded', () => {
    const c = buildGlyphCell(
      'data.read',
      {
        decision: 'allow',
        sources: [
          { kind: 'grant', id: 'G1', expiresAt: '2026-11-03T22:30:00Z' },
          { kind: 'grant', id: 'G2', expiresAt: 'garbage' },
        ],
        enforcement: 'server',
      },
      FRESH,
    );
    expect(c.until).toBe('end time unknown');
    expect(c.aria).toContain('end time unknown');
  });

  it('always shows "as of" with an answer, and unknown when missing', () => {
    fixture.componentRef.setInput('permissions', ['data.read']);
    fixture.componentRef.setInput('answers', {
      'data.read': { decision: 'allow', enforcement: 'server' },
    });
    fixture.componentRef.setInput('asOf', '2026-11-03T21:04:00Z');
    fixture.detectChanges();
    expect(el().querySelector('.as-of')?.textContent).toBe('as of 21:04 UTC');
    fixture.componentRef.setInput('asOf', null);
    fixture.detectChanges();
    expect(el().querySelector('.as-of')?.textContent).toBe('as of unknown');
  });

  describe('answer lease (fails closed)', () => {
    const state = () =>
      el()
        .querySelector('[data-permission="data.read"]')
        ?.getAttribute('data-state');
    beforeEach(() => {
      fixture.componentRef.setInput('permissions', ['data.read']);
      fixture.componentRef.setInput('answers', {
        'data.read': { decision: 'allow', enforcement: 'server' },
      });
      fixture.componentRef.setInput('asOf', '2026-11-03T21:00:00Z');
    });

    it('shows a valid lease normally while now is before validUntil', () => {
      fixture.detectChanges();
      expect(state()).toBe('allowed');
    });

    it('renders Unknown once now is past validUntil, and at equality', () => {
      fixture.componentRef.setInput('now', '2026-11-03T21:05:01Z');
      fixture.detectChanges();
      expect(state()).toBe('unknown');
      expect(
        el().querySelector('[data-permission="data.read"] .sr-only')
          ?.textContent,
      ).toContain('stale');
      fixture.componentRef.setInput('now', '2026-11-03T21:05:00Z');
      fixture.detectChanges();
      expect(state()).toBe('unknown');
    });

    it('renders Unknown when now is missing', () => {
      fixture.componentRef.setInput('now', null);
      fixture.detectChanges();
      expect(state()).toBe('unknown');
    });

    it('renders Unknown when validUntil is missing or unparseable', () => {
      fixture.componentRef.setInput('validUntil', 'garbage');
      fixture.detectChanges();
      expect(state()).toBe('unknown');
      fixture.componentRef.setInput('validUntil', null);
      fixture.detectChanges();
      expect(state()).toBe('unknown');
    });
  });

  it('renders a malformed answer as Unknown, never throws', () => {
    const bad = [
      { decision: 'allow', sources: 'x' },
      { decision: 'deny', blockers: { code: 'X' } },
      { decision: 'allow', restrictions: 5 },
      { decision: 'allow', sources: [null] },
      { decision: 'allow', sources: [{}] },
      {
        decision: 'allow',
        sources: [{ kind: 'grant', id: 'g', expiresAt: 5 }],
      },
      { decision: 'deny', blockers: [{}] },
      { decision: 'allow', restrictions: [{ kind: 'p' }] },
      'allow',
    ] as unknown as PermissionAnswer[];
    for (const a of bad) {
      const c = buildGlyphCell('data.read', a, FRESH);
      expect(c.state?.key).toBe('unknown');
      expect(c.aria).toContain('malformed');
    }
  });

  it('renders restrictions and duplicate blockers', () => {
    fixture.componentRef.setInput('permissions', ['data.read', 'data.update']);
    fixture.componentRef.setInput('answers', {
      'data.read': {
        decision: 'allow',
        restrictions: [{ kind: 'protection', id: 'p', effect: 'read-only' }],
        enforcement: 'server',
      },
      'data.update': {
        decision: 'deny',
        blockers: [
          { code: 'READ_ONLY_CONNECTION' },
          { code: 'READ_ONLY_CONNECTION' },
        ],
      },
    });
    fixture.detectChanges();
    expect(el().querySelector('.restriction')?.textContent).toBe(
      'protection read-only',
    );
    expect(el().querySelectorAll('.blocker')).toHaveLength(2);
  });

  it('never throws or mis-renders on prototype-key enforcement and permissions', () => {
    for (const bad of ['__proto__', 'toString', 'constructor', 'bogus']) {
      const c = buildGlyphCell(
        'data.read',
        {
          decision: 'allow',
          enforcement: bad as 'server',
        },
        FRESH,
      );
      expect(c.enforcement).toBe('Enforcement unknown');
      const u = buildGlyphCell(bad, undefined);
      expect(u.known).toBe(false);
      expect(u.glyphs[0].icon).toBe('help-circle-outline');
    }
    const cell = buildGlyphCell('data.read', undefined, {});
    expect(cell.state).toBeUndefined();
  });

  it('uses blocker precedence: protected over unsupported, no blockers is Denied', () => {
    expect(
      displayState({
        decision: 'deny',
        blockers: [{ code: 'UNSUPPORTED_SCOPE' }, { code: 'EXPLICIT_DENY' }],
      }),
    ).toBe('protected');
    expect(displayState({ decision: 'deny' })).toBe('denied');
  });
});
