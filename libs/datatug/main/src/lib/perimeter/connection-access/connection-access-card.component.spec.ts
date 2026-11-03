import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  AccessGrant,
  AccessGrantList,
  AccessGrantView,
  AccessResolution,
  AccessState,
  AccessSubject,
} from '../../data-access/data-access.models';
import { ConnectionAccessCardComponent } from './connection-access-card.component';

const sam: AccessSubject = { realm: 'sneat', kind: 'user', id: 'sam' };
const alex: AccessSubject = { realm: 'sneat', kind: 'user', id: 'alex' };

function grant(
  id: string,
  state: Exclude<AccessState, 'expired'>,
  over: Partial<AccessGrant> = {},
): AccessGrant {
  return {
    id,
    subject: sam,
    requestedBy: sam,
    permissions: ['data.read'],
    scope: { connection: 'c1', requires: [] },
    reason: `reason ${id}`,
    expiresAt: '2026-11-04T01:00:00Z',
    state,
    revision: 1,
    ...over,
  };
}
function view(
  g: AccessGrant,
  effectiveState: AccessState = g.state,
): AccessGrantView {
  return {
    grant: g,
    effectiveState,
    canApprove: false,
    canRevoke: false,
    canRequestAgain: false,
  };
}
const SERVER_TIME = '2026-11-03T23:00:00Z';

describe('ConnectionAccessCardComponent', () => {
  let fixture: ComponentFixture<ConnectionAccessCardComponent>;
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent!.replace(/\s+/g, ' ');

  beforeEach(() => {
    fixture = TestBed.createComponent(ConnectionAccessCardComponent);
  });

  const list = (...views: AccessGrantView[]): AccessGrantList => ({
    grants: views,
    serverTime: SERVER_TIME,
  });

  // U1-6
  it('groups grants by subject and shows every lifecycle state', () => {
    fixture.componentRef.setInput(
      'grants',
      list(
        view(grant('g1', 'requested')),
        view(grant('g2', 'approved'), 'approved'),
        view(grant('g3', 'refused', { subject: alex, requestedBy: alex })),
        view(grant('g4', 'withdrawn')),
        view(grant('g5', 'revoked', { subject: alex, requestedBy: alex })),
        view(grant('g6', 'approved'), 'expired'),
      ),
    );
    fixture.detectChanges();
    const groups = el().querySelectorAll('.active-grants .subject-group');
    expect(groups).toHaveLength(2);
    expect(groups[0].querySelectorAll('.grant-row')).toHaveLength(4);
    expect(groups[1].querySelectorAll('.grant-row')).toHaveLength(2);
    const states = (id: string) =>
      el()
        .querySelector(`[data-grant="${id}"] .state-label`)!
        .textContent!.trim();
    expect([
      states('g1'),
      states('g2'),
      states('g3'),
      states('g4'),
      states('g5'),
      states('g6'),
    ]).toEqual([
      'Requested',
      'Approved',
      'Refused',
      'Withdrawn',
      'Revoked',
      'Expired',
    ]);
  });

  it('shows Expired by effectiveState, not hidden by the client clock', () => {
    // end time still in the future by server time, yet the server says expired
    const g = grant('g6', 'approved', { expiresAt: '2026-11-04T22:30:00Z' });
    fixture.componentRef.setInput('grants', list(view(g, 'expired')));
    fixture.detectChanges();
    const row = el().querySelector('[data-grant="g6"]')!;
    expect(row.querySelector('.state-label')?.textContent?.trim()).toBe(
      'Expired',
    );
    expect(row.querySelector('.timing')).toBeNull();
  });

  it('shows a third-party request as "-> for"', () => {
    fixture.componentRef.setInput(
      'grants',
      list(view(grant('g7', 'requested', { requestedBy: alex }))),
    );
    fixture.detectChanges();
    expect(text()).toContain('Requested by alex → for sam');
  });

  it('does not merge subjects whose realm or id contain a colon', () => {
    const a: AccessSubject = { realm: 'a:b', kind: 'user', id: 'c' };
    const b: AccessSubject = { realm: 'a', kind: 'user', id: 'b:c' };
    fixture.componentRef.setInput(
      'grants',
      list(
        view(grant('g1', 'requested', { subject: a, requestedBy: a })),
        view(grant('g2', 'requested', { subject: b, requestedBy: b })),
      ),
    );
    fixture.detectChanges();
    expect(el().querySelectorAll('.active-grants .subject-group')).toHaveLength(
      2,
    );
    expect(el().querySelector('.on-behalf')).toBeNull();
  });

  it('shows the grants heading and as-of time', () => {
    fixture.componentRef.setInput(
      'grants',
      list(view(grant('g1', 'approved'))),
    );
    fixture.detectChanges();
    expect(el().querySelector('.active-grants ion-label')?.textContent).toBe(
      'Grants on this connection',
    );
    expect(el().querySelector('.active-grants .as-of')?.textContent).toBe(
      'as of 23:00 UTC',
    );
  });

  it('marks the grants list possibly out of date once now is over 60 s past its server time', () => {
    fixture.componentRef.setInput(
      'grants',
      list(view(grant('g1', 'approved'))),
    );
    fixture.componentRef.setInput('now', '2026-11-03T23:01:00Z');
    fixture.detectChanges();
    expect(el().querySelector('.outdated')).toBeNull();
    fixture.componentRef.setInput('now', '2026-11-03T23:01:01Z');
    fixture.detectChanges();
    expect(el().querySelector('.outdated')?.textContent).toContain(
      'out of date',
    );
  });

  it('does not show on-behalf text for a self request', () => {
    fixture.componentRef.setInput(
      'grants',
      list(view(grant('g8', 'requested'))),
    );
    fixture.detectChanges();
    expect(el().querySelector('.on-behalf')).toBeNull();
  });

  it('shows object scope or whole connection, and the grants-only note', () => {
    fixture.componentRef.setInput(
      'grants',
      list(
        view(
          grant('g9', 'approved', {
            scope: {
              connection: 'c1',
              requires: [],
              objects: [{ namespace: 'main', name: 'Customers' }],
            },
          }),
        ),
        view(grant('g10', 'approved')),
      ),
    );
    fixture.detectChanges();
    expect(text()).toContain('main.Customers');
    expect(text()).toContain('Whole connection');
    expect(text()).toContain(
      'Grants only. Standing access from roles is not shown yet.',
    );
  });

  describe('my access', () => {
    // Host current server time: after the resolution's own serverTime (21:00), before its validUntil (21:01).
    const NOW = '2026-11-03T21:00:30Z';
    beforeEach(() => fixture.componentRef.setInput('now', NOW));
    const resolution = (
      readPosture: string,
      grants: AccessGrant[] = [],
    ): AccessResolution => ({
      subject: sam,
      connection: {
        space: 's',
        id: 'c1',
        fingerprint: { engine: 'sqlite', database: 'd' },
      },
      protection: {
        id: 'c1',
        name: 'Sample connection',
        readPosture: readPosture as 'all',
        readOnly: true,
        revision: 1,
      },
      grants,
      serverTime: '2026-11-03T21:00:00Z',
      validUntil: '2026-11-03T21:01:00Z',
    });

    it('displays the exact-v1 posture', () => {
      fixture.componentRef.setInput(
        'resolution',
        resolution('exact-v1', [
          grant('m1', 'approved', { expiresAt: '2026-11-03T22:30:00Z' }),
        ]),
      );
      fixture.detectChanges();
      const card = el().querySelector('.my-access')!;
      expect(card.textContent).toContain('exact-table grants only (exact-v1)');
      expect(card.textContent).toContain('Connection policy:');
      expect(card.textContent).toContain('as of 21:00 UTC');
      expect(card.textContent).toContain('Connection is read-only.');
      expect(
        card.querySelector('[data-grant="m1"] .timing')?.textContent,
      ).toContain('1 h 30 min left');
    });

    it('never says allowed for a posture, and names the server as the decider', () => {
      for (const p of ['all', 'none', 'exact-v1']) {
        fixture.componentRef.setInput('resolution', resolution(p));
        fixture.detectChanges();
        const t = el().querySelector('.my-access')!.textContent!;
        expect(t).not.toMatch(/allowed/i);
        expect(t).toContain('Your effective access is decided by the server.');
      }
    });

    it('derives Expired or Unknown for stored-approved rows, never Approved', () => {
      const states = (r: AccessResolution) => {
        fixture.componentRef.setInput('resolution', r);
        fixture.detectChanges();
        return Array.from(el().querySelectorAll('.my-access .state-label')).map(
          (n) => n.textContent!.trim(),
        );
      };
      const at = (expiresAt: string) => grant('x', 'approved', { expiresAt });
      expect(states(resolution('none', [at('2026-11-03T20:00:00Z')]))).toEqual([
        'Expired',
      ]);
      expect(states(resolution('none', [at('2026-11-03T21:00:00Z')]))).toEqual([
        'Expired',
      ]);
      expect(states(resolution('none', [at('bad')]))).toEqual([
        'Unknown state',
      ]);
      const badTime = {
        ...resolution('none', [at('2026-11-03T22:00:00Z')]),
        serverTime: 'bad',
      };
      expect(states(badTime)).toEqual(['Unknown state']);
    });

    describe('lease (fails closed)', () => {
      const approved = () =>
        resolution('none', [
          grant('x', 'approved', { expiresAt: '2026-11-03T22:30:00Z' }),
        ]);
      const rowText = () =>
        el().querySelector('.my-access .grant-row')!.textContent!;

      it('shows a valid resolution normally while now < validUntil', () => {
        fixture.componentRef.setInput('resolution', approved());
        fixture.detectChanges();
        expect(rowText()).toContain('Approved');
        expect(el().querySelector('.stale')).toBeNull();
      });

      it('re-rendered later (now > validUntil) shows Unknown and no time left', () => {
        fixture.componentRef.setInput('resolution', approved());
        fixture.detectChanges();
        fixture.componentRef.setInput('now', '2026-11-03T22:00:00Z');
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
        expect(rowText()).not.toContain('Approved');
        expect(rowText()).not.toContain('left');
        expect(el().querySelector('.stale')?.textContent).toContain('stale');
      });

      it('is stale at now == validUntil', () => {
        fixture.componentRef.setInput('resolution', approved());
        fixture.componentRef.setInput('now', '2026-11-03T21:01:00Z');
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
      });

      it('is stale when now is missing', () => {
        fixture.componentRef.setInput('resolution', approved());
        fixture.componentRef.setInput('now', null);
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
        expect(rowText()).not.toContain('Approved');
      });

      it('is stale when now is before the resolution serverTime (clock behind)', () => {
        fixture.componentRef.setInput('resolution', approved());
        fixture.componentRef.setInput('now', '2026-11-03T20:59:00Z');
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
      });

      it('is stale when validUntil is not after its own serverTime', () => {
        fixture.componentRef.setInput('resolution', {
          ...approved(),
          validUntil: '2026-11-03T21:00:00Z',
        });
        fixture.componentRef.setInput('now', '2026-11-03T20:59:59Z');
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
      });

      it('is stale when validUntil is garbage', () => {
        fixture.componentRef.setInput('resolution', {
          ...approved(),
          validUntil: 'garbage',
        });
        fixture.detectChanges();
        expect(rowText()).toContain('Unknown state');
      });
    });

    it('fails closed on an unrecognised posture', () => {
      fixture.componentRef.setInput('resolution', resolution('wide-open'));
      fixture.detectChanges();
      expect(text()).toContain(
        'unrecognised "wide-open" (treated as no access)',
      );
      expect(text()).toContain('You have no grants on this connection.');
    });

    it('says access is unavailable when no resolution is supplied', () => {
      fixture.detectChanges();
      expect(el().querySelector('.my-access .missing')?.textContent).toContain(
        'Nothing is shown as allowed',
      );
    });
  });

  // U1-7
  it('has one ion-card per section with a light divider header and no nested card', () => {
    fixture.componentRef.setInput(
      'grants',
      list(view(grant('g1', 'approved'))),
    );
    fixture.detectChanges();
    const cards = el().querySelectorAll('ion-card');
    expect(cards).toHaveLength(2);
    for (const card of Array.from(cards)) {
      const header = card.firstElementChild!;
      expect(header.tagName.toLowerCase()).toBe('ion-item-divider');
      expect(header.getAttribute('color')).toBe('light');
      expect(card.querySelector('ion-card')).toBeNull();
      expect(card.querySelector('ion-card-header')).toBeNull();
    }
  });

  // U1-8
  describe('loading, empty and error states', () => {
    it('shows loading in both sections, never data', () => {
      fixture.componentRef.setInput('loading', true);
      fixture.componentRef.setInput(
        'grants',
        list(view(grant('g1', 'approved'))),
      );
      fixture.detectChanges();
      expect(el().querySelectorAll('.loading')).toHaveLength(2);
      expect(el().querySelector('.grant-row')).toBeNull();
    });

    it('shows an error in both sections and nothing as allowed', () => {
      fixture.componentRef.setInput('error', 'HTTP 503');
      fixture.detectChanges();
      expect(el().querySelectorAll('[role="alert"]')).toHaveLength(2);
      expect(text()).toContain('Nothing is shown as allowed');
      expect(el().querySelector('.grant-row')).toBeNull();
    });

    it('shows an empty list and an absent list differently', () => {
      fixture.componentRef.setInput('grants', list());
      fixture.detectChanges();
      expect(
        el().querySelector('.active-grants .empty')?.textContent,
      ).toContain('No grants on this connection.');
      fixture.componentRef.setInput('grants', null);
      fixture.detectChanges();
      expect(
        el().querySelector('.active-grants .missing')?.textContent,
      ).toContain('Grants are not available.');
    });
  });
});
