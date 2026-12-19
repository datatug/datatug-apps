import {
  ChangeDetectionStrategy,
  Component,
  inject,
  output,
} from '@angular/core';
import type { Problem } from '../pipelines.models';
import { PipelineDesignerStore } from './pipeline-designer.store';

/**
 * The findings of the live validation, each with its place and the server's hint. Where the hint names exactly
 * one replacement (`did you mean ...`), a button applies it.
 */
@Component({
  selector: 'sneat-datatug-pipeline-problems',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.validationError()) {
      <p class="state err" role="alert">
        Could not validate: {{ store.validationError() }}
        <button type="button" class="link" (click)="store.validateNow()">Retry</button>
      </p>
    }
    @if (store.saveRefused()) {
      <p class="state warn" role="status" data-testid="save-refused">
        Not saved as final: a pipeline is saved once it has no errors. Your edits are kept as a draft.
      </p>
    }
    <ul aria-label="Problems">
      @for (item of store.problems(); track $index) {
        <li [attr.data-severity]="item.problem.severity" data-testid="problem">
          <span class="sev" [attr.aria-label]="item.problem.severity">{{ item.problem.severity === 'error' ? '✕' : '!' }}</span>
          <div class="body">
            <p class="msg">{{ item.problem.message }}</p>
            <p class="meta">
              <code>{{ item.problem.code }}</code>
              @if (item.problem.node; as node) {
                <button type="button" class="link" (click)="reveal.emit(node)">
                  {{ node }}{{ item.problem.port ? '.' + item.problem.port : '' }}
                </button>
              }
              @if (item.problem.line) {
                <button type="button" class="link" (click)="showLine.emit(item.problem)">line {{ item.problem.line }}</button>
              }
            </p>
            @if (item.problem.hint) {
              <p class="hint">{{ item.problem.hint }}</p>
            }
          </div>
          @if (item.fixes.length) {
            <div class="fixes" role="group" [attr.aria-label]="'Fixes for: ' + item.problem.message">
              @for (fix of item.fixes; track fix.label; let first = $first) {
                <button type="button" class="fix" [class.alt]="!first" data-testid="problem-fix" (click)="store.applyFix(fix)">
                  {{ fix.label }}
                </button>
              }
            </div>
          }
        </li>
      } @empty {
        @if (!store.validationError()) {
          <li class="none" data-testid="no-problems">
            @if (store.validating() && !store.validation()) {
              Checking…
            } @else if (store.document().nodes.length) {
              No problems. This pipeline is ready to run.
            } @else {
              Nothing to check yet.
            }
          </li>
        }
      }
    </ul>
  `,
  styleUrl: './pipeline-problems.component.scss',
})
export class PipelineProblemsComponent {
  protected readonly store = inject(PipelineDesignerStore);
  readonly reveal = output<string>();
  readonly showLine = output<Problem>();
}
