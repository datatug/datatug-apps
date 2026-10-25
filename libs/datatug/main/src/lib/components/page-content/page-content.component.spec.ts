import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { PageContentComponent } from './page-content.component';

@Component({
  imports: [PageContentComponent],
  template: `<sneat-datatug-page-content
    ><p class="child">x</p></sneat-datatug-page-content
  >`,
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
});
