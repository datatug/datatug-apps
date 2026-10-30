import { CUSTOM_ELEMENTS_SCHEMA, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import type { ChatSession } from './chat-session.service';
import { ChatSessionsNavService } from './chat-sessions-nav.service';
import { ChatsMenuComponent } from './chats-menu.component';

const ref = { storeId: 'store', projectId: 'p1' };
const session = (id: string, title: string) => ({ id, title }) as ChatSession;

describe('ChatsMenuComponent', () => {
  function setup(url: string) {
    const navigateByUrl = vi.fn(async () => true);
    const project = new BehaviorSubject<unknown>({ ref });
    TestBed.configureTestingModule({
      imports: [ChatsMenuComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: Router, useValue: { url, navigateByUrl } },
        { provide: DatatugNavContextService, useValue: { currentProject: project.asObservable() } },
      ],
    }).overrideComponent(ChatsMenuComponent, { set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatsMenuComponent);
    return { fixture, nav: TestBed.inject(ChatSessionsNavService), navigateByUrl, project };
  }

  it('lists the project’s chats, marks the active one, and asks the Chat page to switch', async () => {
    const { fixture, nav, navigateByUrl } = setup('/store/store/project/p1/chat');
    nav.publish(ref, [session('a', 'First'), session('b', 'Second')], 'b');
    await fixture.whenStable();
    const items = [...(fixture.nativeElement as HTMLElement).querySelectorAll('ion-item')];
    expect(items.map((item) => item.textContent?.trim())).toEqual(['First', 'Second']);
    expect(items[1].getAttribute('aria-current')).toBe('page');
    items[0].dispatchEvent(new Event('click'));
    expect(nav.request()).toEqual({ kind: 'switch', id: 'a' });
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('returns to where the Chat page was when opened from another page', async () => {
    const { fixture, nav, navigateByUrl } = setup('/store/store/project/p1/boards');
    nav.publish(ref, [session('a', 'First')], 'a', false, '/store/store/project/p1/chat?env=dev');
    await fixture.whenStable();
    fixture.componentInstance.open({ kind: 'new' });
    expect(nav.request()).toEqual({ kind: 'new' });
    expect(navigateByUrl).toHaveBeenCalledWith('/store/store/project/p1/chat?env=dev');
  });

  it('does not show another project’s chats', async () => {
    const { fixture, nav, navigateByUrl } = setup('/store/store/project/p1/boards');
    nav.publish({ storeId: 'store', projectId: 'other' }, [session('a', 'Theirs')], 'a', false, '/store/store/project/other/chat');
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).not.toContain('Theirs');
    expect(element.textContent).toContain('Open Chat');
    fixture.componentInstance.openChat();
    expect(navigateByUrl).toHaveBeenCalledTimes(1);
    expect(navigateByUrl.mock.calls[0]).not.toContain('/store/store/project/other/chat');
  });

  it('disables chats while the Chat page is busy', async () => {
    const { fixture, nav } = setup('/store/store/project/p1/chat');
    nav.publish(ref, [session('a', 'First')], 'a', true);
    await fixture.whenStable();
    expect(fixture.componentInstance.busy()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).querySelector('ion-item')).not.toBeNull();
  });
});
