import { InjectionToken } from '@angular/core';

export type FeedbackAuthStatus =
  'pending' | 'signed-in' | 'signed-out' | 'error';

/** Optional host session port. Guest shells provide no authentication owner. */
export interface FeedbackHostAuth {
  getIdToken(forceRefresh: boolean): Promise<string | null>;
  subscribe(notify: (status: FeedbackAuthStatus) => void): () => void;
}

export const FEEDBACK_HOST_AUTH = new InjectionToken<FeedbackHostAuth>(
  'FEEDBACK_HOST_AUTH',
);
