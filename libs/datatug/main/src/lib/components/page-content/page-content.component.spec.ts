import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { PageContentComponent } from './page-content.component';

@Component({
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  imports: [PageContentComponent],
  template: `<sneat-datatug-page-content
    ><p class="child">x</p>
    <ion-card class="plain"></ion-card
  ></sneat-datatug-page-content>`,
})
class HostComponent {}

describe('PageContentComponent', () => {
  it('projects the page body', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-page-content .child'),
    ).not.toBeNull();
  });

  it('gives every card the same 16px side inset', async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    // The test DOM does not apply emulated-encapsulation selectors, so assert the rule the component ships.
    const css = [...document.head.querySelectorAll('style')]
      .map((style) => style.textContent ?? '')
      .join('\n');
    expect(
      fixture.nativeElement.querySelector('ion-card.plain'),
    ).not.toBeNull();
    expect(css).toMatch(/ion-card\s*\{\s*margin-inline:\s*16px/);
  });
});
