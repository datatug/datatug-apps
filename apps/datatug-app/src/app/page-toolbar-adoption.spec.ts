import { ApplicationRef, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { of } from 'rxjs';
import {
  AdoptedSignInComponent,
  PageToolbarAdoption,
  pageOwnToolbar,
  signInQueryParamsFor,
} from './page-toolbar-adoption';

function outletWith(pageHtml: string): HTMLElement {
  const outlet = document.createElement('ion-router-outlet');
  outlet.innerHTML = `<div class="ion-page">${pageHtml}</div>`;
  document.body.append(outlet);
  return outlet;
}

describe('PageToolbarAdoption', () => {
  const setup = (status: 'authenticated' | 'notAuthenticated') => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SneatAuthStateService,
          useValue: { authStatus: of(status) },
        },
      ],
    });
    return new (class {
      injector = TestBed.inject(EnvironmentInjector);
      appRef = TestBed.inject(ApplicationRef);
    })();
  };

  afterEach(() => document.body.replaceChildren());

  it('ignores the Home header, which yields to the shell', () => {
    const outlet = outletWith(
      '<ion-header class="home-header"><ion-toolbar></ion-toolbar></ion-header>',
    );
    expect(pageOwnToolbar(outlet.firstElementChild as Element)).toBeNull();
  });

  it('adds a menu button and Sign in to a signed-out page toolbar, once', async () => {
    const { injector, appRef } = setup('notAuthenticated');
    const outlet = outletWith(
      '<ion-header><ion-toolbar><ion-title>Page</ion-title></ion-toolbar></ion-header>',
    );
    const adoption = new PageToolbarAdoption(outlet, injector, appRef);
    adoption.adopt();
    adoption.adopt();
    appRef.tick();
    await appRef.whenStable();
    expect(outlet.querySelectorAll('ion-menu-button')).toHaveLength(1);
    expect(outlet.querySelectorAll('ion-buttons.shell-adopted')).toHaveLength(
      2,
    );
    expect(outlet.textContent).toContain('Sign in');
    adoption.stop();
    expect(outlet.querySelectorAll('.shell-adopted')).toHaveLength(0);
  });

  it('keeps a page menu button and shows no Sign in when signed in', async () => {
    const { injector, appRef } = setup('authenticated');
    const outlet = outletWith(
      '<ion-header><ion-toolbar><ion-buttons slot="start"><ion-menu-button></ion-menu-button></ion-buttons></ion-toolbar></ion-header>',
    );
    const adoption = new PageToolbarAdoption(outlet, injector, appRef);
    adoption.adopt();
    appRef.tick();
    await appRef.whenStable();
    expect(outlet.querySelectorAll('ion-menu-button')).toHaveLength(1);
    expect(outlet.textContent).not.toContain('Sign in');
    adoption.stop();
  });

  it.each(['Login @ DataTug.app', 'Log in', 'Sign in to DataTug'])(
    'shows no second Sign in on a page whose toolbar already says "%s"',
    async (title) => {
      const { injector, appRef } = setup('notAuthenticated');
      const outlet = outletWith(
        `<ion-header><ion-toolbar><ion-title>${title}</ion-title></ion-toolbar></ion-header>`,
      );
      const adoption = new PageToolbarAdoption(outlet, injector, appRef);
      adoption.adopt();
      appRef.tick();
      await appRef.whenStable();
      expect(outlet.querySelector('[data-testid="page-sign-in"]')).toBeNull();
      adoption.stop();
    },
  );

  it('still offers Sign in on a toolbar that only contains those letters', async () => {
    const { injector, appRef } = setup('notAuthenticated');
    const outlet = outletWith(
      '<ion-header><ion-toolbar><ion-title>Catalog in Prague</ion-title></ion-toolbar></ion-header>',
    );
    const adoption = new PageToolbarAdoption(outlet, injector, appRef);
    adoption.adopt();
    appRef.tick();
    await appRef.whenStable();
    expect(outlet.querySelector('[data-testid="page-sign-in"]')).not.toBeNull();
    adoption.stop();
  });

  it("puts the menu at the end of a toolbar with a back button, and keeps it off checkout pages' Sign in", async () => {
    const { injector, appRef } = setup('notAuthenticated');
    const outlet = outletWith(
      '<datatug-checkout-page><ion-header><ion-toolbar><ion-buttons slot="start"><ion-menu-button></ion-menu-button><ion-back-button></ion-back-button></ion-buttons></ion-toolbar></ion-header></datatug-checkout-page>',
    );
    const adoption = new PageToolbarAdoption(outlet, injector, appRef);
    adoption.adopt();
    appRef.tick();
    await appRef.whenStable();
    const adopted = outlet.querySelector('ion-buttons.shell-adopted-menu');
    expect(adopted?.getAttribute('slot')).toBe('end');
    expect(
      adopted?.querySelector('ion-menu-button.app-level-menu-button'),
    ).not.toBeNull();
    expect(outlet.textContent).not.toContain('Sign in');
    adoption.stop();
  });
});

describe('signInQueryParamsFor', () => {
  it('returns the join page to itself without the #pin, and adds nothing on other pages', () => {
    expect(
      signInQueryParamsFor(
        '/join/group?id=invite_1&project=project_1#pin=1234',
      ),
    ).toEqual({ returnTo: '/join/group?id=invite_1&project=project_1' });
    expect(signInQueryParamsFor('/join/group')).toEqual({
      returnTo: '/join/group',
    });
    expect(signInQueryParamsFor('/home')).toBeUndefined();
    expect(signInQueryParamsFor('/joined/x')).toBeUndefined();
    expect(signInQueryParamsFor(undefined)).toBeUndefined();
  });
});

describe('AdoptedSignInComponent', () => {
  it('reads the address when clicked, so a join page adopted earlier still returns to itself', async () => {
    const router = { url: '/home', navigate: vi.fn().mockResolvedValue(true) };
    TestBed.configureTestingModule({
      imports: [AdoptedSignInComponent],
      providers: [
        { provide: Router, useValue: router },
        {
          provide: SneatAuthStateService,
          useValue: { authStatus: of('notAuthenticated') },
        },
      ],
    });
    const fixture = TestBed.createComponent(AdoptedSignInComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const button = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="page-sign-in"]',
    ) as HTMLElement;

    button.click();
    expect(router.navigate).toHaveBeenLastCalledWith(['/login'], {});

    router.url = '/join/group?id=invite_1&project=project_1#pin=1234';
    button.click();
    expect(router.navigate).toHaveBeenLastCalledWith(['/login'], {
      queryParams: { returnTo: '/join/group?id=invite_1&project=project_1' },
    });
  });
});
