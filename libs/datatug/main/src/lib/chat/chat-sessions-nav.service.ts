import { Injectable, computed, signal } from '@angular/core';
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
    readonly projectId?: string;
    readonly sessions: readonly ChatSession[];
    readonly activeId: string;
  }>({ sessions: [], activeId: '' });

  readonly projectId = computed(() => this.published().projectId);
  readonly sessions = computed(() => this.published().sessions);
  readonly activeId = computed(() => this.published().activeId);
  readonly request = signal<ChatSessionsNavRequest | undefined>(undefined);

  publish(
    projectId: string | undefined,
    sessions: readonly ChatSession[],
    activeId: string,
  ): void {
    this.published.set({ projectId, sessions, activeId });
  }
}
