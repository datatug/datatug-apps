import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GrantStateBadgeComponent } from './grant-state-badge.component';
import { GRANT_STATE_GRAMMAR } from './perimeter-grammar';

describe('GrantStateBadgeComponent', () => {
  let fixture: ComponentFixture<GrantStateBadgeComponent>;
  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent!.replace(/\s+/g, ' ').trim();

  beforeEach(() => {
    fixture = TestBed.createComponent(GrantStateBadgeComponent);
  });
  afterEach(() => vi.useRealTimers());

  it('gives each grant state a distinct icon and text', () => {
    const g = Object.values(GRANT_STATE_GRAMMAR);
    expect(g).toHaveLength(6);
    expect(new Set(g.map((s) => s.icon)).size).toBe(6);
    expect(new Set(g.map((s) => s.label)).size).toBe(6);
    for (const [state, v] of Object.entries(GRANT_STATE_GRAMMAR)) {
      fixture.componentRef.setInput('state', state);
      fixture.detectChanges();
      expect(el().querySelector('ion-icon')?.getAttribute('name')).toBe(v.icon);
      expect(el().querySelector('.state-label')?.textContent?.trim()).toBe(
        v.label,
      );
    }
  });

  // U1-4
  it.each([-3600_000, 0, 3600_000])(
    'computes remaining time from serverTime, not Date.now() (skew %s ms)',
    (skew) => {
      vi.useFakeTimers();
      vi.setSystemTime(Date.parse('2026-11-03T21:00:00Z') + skew);
      fixture.componentRef.setInput('state', 'approved');
      fixture.componentRef.setInput('expiresAt', '2026-11-03T22:30:00Z');
      fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
      fixture.detectChanges();
      expect(text()).toContain('1 h 30 min left, ends 22:30 UTC');
    },
  );

  it('shows minutes only and sub-minute remaining', () => {
    fixture.componentRef.setInput('state', 'approved');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T21:45:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('45 min left');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:44:30Z');
    fixture.detectChanges();
    expect(text()).toContain('less than 1 min left');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T22:00:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('1 h left');
  });

  it('keeps the server state when server time is past the end', () => {
    fixture.componentRef.setInput('state', 'approved');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T20:00:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('Approved');
    expect(text()).toContain('ended 20:00 UTC');
  });

  it('says the time is unknown when server time or end is missing', () => {
    fixture.componentRef.setInput('state', 'approved');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T22:30:00Z');
    fixture.detectChanges();
    expect(text()).toContain('time left unknown');
    fixture.componentRef.setInput('expiresAt', 'garbage');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('end time unknown');
  });

  it('shows no timing for non-approved states and an aria sentence', () => {
    fixture.componentRef.setInput('state', 'revoked');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T22:30:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(el().querySelector('.timing')).toBeNull();
    expect(el().querySelector('.sr-only')?.textContent).toBe('Revoked');
  });

  it('renders an unrecognised state explicitly', () => {
    fixture.componentRef.setInput('state', 'teleported');
    fixture.detectChanges();
    expect(text()).toContain('Unknown state');
    expect(el().querySelector('.badge')?.getAttribute('data-state')).toBe(
      'unknown',
    );
  });

  it('treats prototype keys as unknown states', () => {
    for (const bad of ['toString', '__proto__', 'constructor']) {
      fixture.componentRef.setInput('state', bad);
      fixture.detectChanges();
      expect(el().querySelector('.badge')?.getAttribute('data-state')).toBe(
        'unknown',
      );
      expect(text()).toContain('Unknown state');
    }
  });

  it('includes the date when the end is on another UTC day than server time', () => {
    fixture.componentRef.setInput('state', 'approved');
    fixture.componentRef.setInput('expiresAt', '2026-11-04T01:00:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('ends 2026-11-04 01:00 UTC');
  });

  it('treats end exactly at server time as ended', () => {
    fixture.componentRef.setInput('state', 'approved');
    fixture.componentRef.setInput('expiresAt', '2026-11-03T21:00:00Z');
    fixture.componentRef.setInput('serverTime', '2026-11-03T21:00:00Z');
    fixture.detectChanges();
    expect(text()).toContain('ended 21:00 UTC');
  });
});
