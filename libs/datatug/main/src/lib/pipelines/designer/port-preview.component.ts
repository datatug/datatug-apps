import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { PipelineRowsGridComponent } from './pipeline-rows-grid.component';
import { PipelineDesignerStore } from './pipeline-designer.store';

/**
 * What passed through one port in the current run, in the results grid, with what the agent says about it:
 * whether the stream has ended, whether more items were seen than are kept, whether any were withheld. Rows are
 * never sent to an agent acting through the API; that refusal is shown as such, not as an error.
 */
@Component({
  selector: 'sneat-datatug-port-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PipelineRowsGridComponent],
  template: `
    @if (store.preview(); as state) {
      <div class="bar" data-testid="preview-bar">
        <b>{{ title() }}</b>
        @if (state.preview; as preview) {
          <span class="k">{{ preview.kind }}</span>
          <span data-testid="preview-count">{{ countText() }}</span>
          @if (preview.truncated) {
            <span class="flag" data-testid="preview-truncated">Truncated</span>
          }
          <span class="flag" [class.live]="!preview.complete" data-testid="preview-complete">
            {{ preview.complete ? 'Complete' : 'Stream still open' }}
          </span>
          @if (preview.redacted) {
            <span class="flag warn">{{ preview.redacted }} withheld (held a secret)</span>
          }
        }
        <span class="grow"></span>
        <button type="button" (click)="store.openPreview(state.target)" [disabled]="state.loading">
          {{ state.loading ? 'Reading…' : 'Refresh' }}
        </button>
      </div>
      @if (state.refused) {
        <div class="state" role="note" data-testid="preview-refused">
          <b>Rows are not shown to an agent</b>
          <p>
            This session acts as an AI agent, and the local agent never sends rows to one. Counts and states above
            stay available. Open the project as a person to see the items.
          </p>
        </div>
      } @else if (state.error) {
        <p class="state err" role="alert">{{ state.error }}</p>
      } @else if (state.preview; as preview) {
        @if (preview.items?.length) {
          @defer {
            <sneat-datatug-pipeline-rows-grid
              class="grid"
              [columns]="preview.columns ?? []"
              [items]="preview.items"
              [exportName]="exportName()"
              [snapshotKey]="preview.runId + title()"
            />
          } @placeholder {
            <p class="state">Loading the grid…</p>
          }
        } @else {
          <p class="state">
            {{ preview.complete ? 'Nothing passed through this port.' : 'Nothing has passed through this port yet.' }}
          </p>
        }
      } @else {
        <p class="state" aria-busy="true">Reading the preview…</p>
      }
    } @else {
      <p class="state">
        {{
          store.run()
            ? 'Choose a port: click a record counter on the canvas, or a preview in the Run tab.'
            : 'Run the pipeline, then choose a port to see what passed through it.'
        }}
      </p>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      color: var(--pl-text);
      font-size: 13px;
    }
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 12px;
      padding: 6px 12px;
      border-bottom: 1px solid var(--pl-line);
    }
    .k {
      color: var(--pl-muted);
    }
    .flag {
      padding: 0 8px;
      border-radius: 10px;
      background: var(--pl-chip);
      font-size: 12px;
    }
    .flag.live {
      background: var(--ion-color-primary);
      color: var(--ion-color-primary-contrast);
    }
    .flag.warn {
      background: var(--ion-color-warning);
      color: var(--ion-color-warning-contrast);
    }
    .grow {
      flex: 1;
    }
    button {
      min-height: 28px;
      padding: 0 10px;
      border: 1px solid var(--pl-line-strong);
      border-radius: 6px;
      background: none;
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .grid {
      flex: 1;
      min-height: 0;
    }
    .state {
      margin: 0;
      padding: 12px;
      color: var(--pl-muted);
    }
    .state b {
      color: var(--pl-text);
    }
    .state p {
      margin: 4px 0 0;
    }
    .err {
      color: var(--pl-danger-text);
    }
  `,
})
export class PortPreviewComponent {
  protected readonly store = inject(PipelineDesignerStore);

  protected readonly title = computed(() => {
    const target = this.store.preview()?.target;
    if (!target) return '';
    return target.node
      ? `${target.node}.${target.direction}.${target.port}`
      : `${target.direction}.${target.port}`;
  });

  protected readonly countText = computed(() => {
    const preview = this.store.preview()?.preview;
    if (!preview) return '';
    const shown = preview.items?.length ?? 0;
    const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
    return preview.records > shown
      ? `First ${shown} of ${items(preview.records)}`
      : items(preview.records);
  });

  protected readonly exportName = computed(() =>
    this.title().replace(/[^A-Za-z0-9_-]+/g, '-'),
  );
}
