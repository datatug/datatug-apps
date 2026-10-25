import { HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { defer, firstValueFrom, fromEvent, takeUntil } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';
import {
  readCheckSummary,
  readCheckSummaryLink,
  summaryProject,
  type CheckSummaryLink,
} from './check-summary-contract';

@Injectable({ providedIn: 'root' })
export class CheckSummaryApiService {
  private readonly api = inject(DatatugApiService);
  async read(ref: IProjectRef, link: CheckSummaryLink, signal: AbortSignal) {
    const captured = structuredClone(ref);
    if (!summaryProject(captured))
      throw new Error('This Check summary is unavailable.');
    const target = readCheckSummaryLink({ v: 1, ...link }, captured);
    signal.throwIfAborted();
    const params = new HttpParams({
      fromObject: {
        spaceID: captured.spaceID,
        project: captured.projectId,
        environment: target.environment,
        summaryId: target.summaryId,
      },
    });
    const wire = await firstValueFrom(
      defer(() => {
        signal.throwIfAborted();
        return this.api.get<unknown>('datatug/shipping/check-summary', params);
      }).pipe(takeUntil(fromEvent(signal, 'abort'))),
    );
    signal.throwIfAborted();
    return readCheckSummary(wire, captured, target);
  }
}
