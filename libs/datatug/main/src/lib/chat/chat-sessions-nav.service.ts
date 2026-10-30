import { Injectable, computed, signal } from '@angular/core';
import type { IProjectRef } from '../core/project-context';
import type { ChatSession } from './chat-session.service';

export type ChatSessionsNavRequest =
  | { readonly kind: 'switch'; readonly id: string }
  | { readonly kind: 'new' };

/**
 * Connects the left panel's Chats tab to the Chat page. Which sessions a project has depends on the page's AI
 * context, so the page publishes its list here and the tab asks the page to act on it.
 */
@Injectable({ providedIn: 'root' })
export class ChatSessionsNavService {
  private readonly published = signal<{
    readonly projectRef?: IProjectRef;
    readonly sessions: readonly ChatSession[];
    readonly activeId: string;
    readonly busy: boolean;
    readonly url?: string;
  }>({ sessions: [], activeId: '', busy: false });

  readonly projectRef = computed(() => this.published().projectRef);
  readonly sessions = computed(() => this.published().sessions);
  readonly activeId = computed(() => this.published().activeId);
  readonly busy = computed(() => this.published().busy);
  /** Where the Chat page was, query included: its chats belong to that environment and connection. */
  readonly url = computed(() => this.published().url);
  readonly request = signal<ChatSessionsNavRequest | undefined>(undefined);

  publish(
    projectRef: IProjectRef | undefined,
    sessions: readonly ChatSession[],
    activeId: string,
    busy = false,
    url?: string,
  ): void {
    this.published.set({ projectRef, sessions, activeId, busy, url });
  }
}
