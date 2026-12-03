import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
} from '@angular/core';
import { PipelineDesignerStore } from './pipeline-designer.store';

interface YamlLine {
  readonly number: number;
  readonly text: string;
  readonly severity?: 'error' | 'warning';
  readonly messages: string;
}

/**
 * The pipeline as the YAML the agent keeps, read-only, with a marker on every line a finding points at. It is
 * the saved text: the designer saves drafts as the person edits, so it trails the canvas by a moment.
 */
@Component({
  selector: 'sneat-datatug-pipeline-yaml-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (stale()) {
      <p class="state" role="status">
        {{ store.readOnly() ? 'This agent is read-only: the YAML below is the saved pipeline, without your edits.' : 'Saving your latest edits…' }}
      </p>
    }
    @if (lines().length) {
      <ol aria-label="pipeline.yaml" data-testid="yaml-view">
        @for (line of lines(); track line.number) {
          <li
            [attr.data-line]="line.number"
            [attr.data-severity]="line.severity"
            [attr.title]="line.messages || null"
          >
            <span class="no" aria-hidden="true">{{ line.number }}</span>
            <code>{{ line.text }}</code>
            @if (line.messages) {
              <span class="note">{{ line.messages }}</span>
            }
          </li>
        }
      </ol>
    } @else {
      <p class="state">No YAML yet: the pipeline has not been saved.</p>
    }
  `,
  styleUrl: './pipeline-yaml-view.component.scss',
})
export class PipelineYamlViewComponent {
  protected readonly store = inject(PipelineDesignerStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected readonly stale = computed(() => {
    const state = this.store.saveState();
    return state === 'unsaved' || state === 'saving' || state === 'read-only';
  });

  protected readonly lines = computed<readonly YamlLine[]>(() => {
    const yaml = this.store.yaml();
    if (!yaml) return [];
    // Line numbers of findings are those of the saved text; while edits wait to be saved they would point astray.
    const byLine = new Map<number, { severity: 'error' | 'warning'; messages: string[] }>();
    if (!this.stale())
      for (const { problem } of this.store.problems()) {
        if (!problem.line) continue;
        const at = byLine.get(problem.line) ?? {
          severity: problem.severity,
          messages: [],
        };
        if (problem.severity === 'error') at.severity = 'error';
        at.messages.push(problem.message);
        byLine.set(problem.line, at);
      }
    return yaml
      .replace(/\n$/, '')
      .split('\n')
      .map((text, index) => {
        const marker = byLine.get(index + 1);
        return {
          number: index + 1,
          text,
          severity: marker?.severity,
          messages: marker?.messages.join(' ') ?? '',
        };
      });
  });

  /** Scrolls a line into view (a finding's "line N" was clicked). */
  showLine(line: number): void {
    this.host
      .querySelector(`[data-line="${line}"]`)
      ?.scrollIntoView({ block: 'center' });
  }
}
