import {
  ChangeDetectionStrategy,
  Component,
  inject,
  output,
} from '@angular/core';
import { PipelineDesignerStore } from './pipeline-designer.store';

/** The log of the current run: what each node said, oldest first. */
@Component({
  selector: 'sneat-datatug-pipeline-logs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.logsDropped()) {
      <p class="state">Older entries were dropped: the agent keeps the last 1000.</p>
    }
    <ol aria-label="Run log" data-testid="run-logs">
      @for (entry of store.logs(); track entry.seq) {
        <li [attr.data-level]="entry.level">
          <time>{{ time(entry.time) }}</time>
          <span class="lvl">{{ entry.level }}</span>
          @if (entry.node; as node) {
            <button type="button" (click)="reveal.emit(node)">{{ node }}</button>
          }
          <span class="msg">{{ entry.message }}</span>
        </li>
      } @empty {
        <li class="state">
          {{ store.run() ? 'This run has logged nothing.' : 'Run the pipeline to see its log here.' }}
        </li>
      }
    </ol>
  `,
  styles: `
    :host {
      display: block;
      overflow-y: auto;
      min-height: 0;
      color: var(--pl-text);
      font-size: 12px;
    }
    ol {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    li {
      display: flex;
      gap: 10px;
      padding: 5px 12px;
      border-bottom: 1px solid var(--pl-line);
    }
    time,
    .lvl {
      flex: none;
      color: var(--pl-muted);
      font-family: var(--ion-font-family-mono, ui-monospace, monospace);
    }
    .lvl {
      width: 36px;
      text-transform: uppercase;
    }
    [data-level='warn'] .lvl {
      color: var(--pl-text);
      font-weight: 700;
    }
    [data-level='error'] .lvl {
      color: var(--pl-danger-text);
      font-weight: 700;
    }
    button {
      flex: none;
      padding: 0;
      border: 0;
      background: none;
      color: var(--ion-color-primary);
      font: inherit;
      cursor: pointer;
    }
    .msg {
      overflow-wrap: anywhere;
    }
    .state {
      margin: 0;
      padding: 12px;
      color: var(--pl-muted);
      font-size: 13px;
    }
  `,
})
export class PipelineLogsComponent {
  protected readonly store = inject(PipelineDesignerStore);
  readonly reveal = output<string>();

  protected time(iso: string): string {
    const match = /T(\d\d:\d\d:\d\d)(\.\d{1,3})?/.exec(iso);
    return match ? match[1] + (match[2] ?? '') : iso;
  }
}
