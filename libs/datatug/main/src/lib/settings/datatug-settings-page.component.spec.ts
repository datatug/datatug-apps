import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DatatugSettingsPageComponent } from './datatug-settings-page.component';
import { ThemeSwitcherComponent } from '../services/theme/theme-switcher.component';
import { PageContentComponent } from '../components/page-content/page-content.component';

describe('DatatugSettingsPageComponent', () => {
  it('shows appearance and links the account pages', () => {
    TestBed.configureTestingModule({
      imports: [DatatugSettingsPageComponent],
      providers: [provideRouter([])],
    }).overrideComponent(DatatugSettingsPageComponent, {
      remove: { imports: [ThemeSwitcherComponent, PageContentComponent] },
      add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(DatatugSettingsPageComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('ion-title')?.textContent).toContain('Settings');
    expect(
      el.querySelector(
        '[data-testid="settings-appearance"] sneat-theme-switcher',
      ),
    ).not.toBeNull();
    expect(
      Array.from(
        el.querySelectorAll('[data-testid="settings-account"] ion-item'),
      ).map((item) => item.getAttribute('routerLink')),
    ).toEqual(['/my', '/subscriptions']);
  });
});
