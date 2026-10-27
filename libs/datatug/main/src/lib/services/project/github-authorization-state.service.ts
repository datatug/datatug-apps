import { Injectable, signal } from '@angular/core';
import { equalProjectRef } from '../../core/project-context';
import type { GithubReauthorizationRequest } from './project-query-api.service';

export interface GithubAuthorizationOutcome extends GithubReauthorizationRequest {
  readonly operation: string;
  readonly requestID: number;
  readonly resolved: boolean;
}

/** Keeps operation outcomes across the gap between starting a page read and rendering its banner. */
@Injectable({ providedIn: 'root' })
export class GithubAuthorizationStateService {
  private sequence = 0;
  readonly outcomes = signal<readonly GithubAuthorizationOutcome[]>([]);
  captureFloor(): number { return this.sequence; }
  beginRequest(): number { return ++this.sequence; }
  clear(): void { this.outcomes.set([]); }
  record(outcome: GithubAuthorizationOutcome): void {
    this.outcomes.update(items => {
      const previous = items.find(item => item.operation === outcome.operation && equalProjectRef(item.ref, outcome.ref));
      if (previous && previous.requestID >= outcome.requestID) return items;
      return [...items.filter(item => item !== previous), outcome].slice(-1000);
    });
  }
}
