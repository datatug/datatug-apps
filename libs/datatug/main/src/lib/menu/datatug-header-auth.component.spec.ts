import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterLink } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { Subject } from 'rxjs';
import { DatatugHeaderAuthComponent } from './datatug-header-auth.component';

describe('DatatugHeaderAuthComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('updates from sign in to the user name after authentication and opens the account menu', async () => {
    const authState = new Subject<unknown>();
    TestBed.configureTestingModule({
      imports: [DatatugHeaderAuthComponent],
      providers: [
        provideRouter([]),
        { provide: SneatAuthStateService, useValue: { authState } },
      ],
    }).overrideComponent(DatatugHeaderAuthComponent, {
      set: { imports: [RouterLink], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(DatatugHeaderAuthComponent);
    fixture.detectChanges();
    authState.next({ status: 'authenticated', user: { uid: 'guest', isAnonymous: true } });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[data-testid="home-sign-in"]')
        ?.textContent,
    ).toContain('Sign in');
    authState.next({
      status: 'authenticated',
      user: { displayName: 'Alex', uid: 'u1' },
    });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[data-testid="home-sign-in"]'),
    ).toBeNull();
    const button = fixture.nativeElement.querySelector(
      '[data-testid="header-user-menu"]',
    );
    expect(button.textContent).toContain('Alex');
    const accessibleButton =
      button.shadowRoot?.querySelector('button') ?? button;
    expect(accessibleButton.getAttribute('aria-label')).toBe(
      'Open user menu for Alex',
    );
    expect(button.getAttribute('title')).toBe('Alex');
    const popover = fixture.nativeElement.querySelector('ion-popover');
    popover.present = vi.fn();
    button.click();
    expect(popover.present).toHaveBeenCalledOnce();
  });
});
