import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import type { ParameterContract } from '../pipelines.models';
import {
  bindingName,
  constraintHint,
  defaultHint,
  makeBinding,
  parameterControl,
  parameterError,
  parameterMode,
  parameterText,
  parseParameterText,
  type ParameterMode,
} from './parameter-form';

let nextId = 0;

/**
 * One parameter of a node, as a form field generated from its contract: a control for its type, its
 * constraints checked as the person types, and a switch between a literal value and a binding to a parameter of
 * the pipeline (`$param`) or to the environment of the runner (`$env`).
 */
@Component({
  selector: 'sneat-datatug-parameter-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-testid]': "'param-' + parameter().name" },
  template: `
    <div class="top">
      <label [attr.for]="id">
        {{ parameter().name }}
        @if (parameter().required && !parameter().hasDefault) {
          <span class="req" aria-hidden="true">*</span>
        }
        <small>{{ parameter().type }}</small>
      </label>
      <select
        class="mode"
        [attr.aria-label]="'How ' + parameter().name + ' is given'"
        [value]="mode()"
        (change)="setMode($any($event.target).value)"
      >
        <option value="value">Value</option>
        <option value="$param">$param</option>
        <option value="$env">$env</option>
        @if (mode() === '$expr') {
          <option value="$expr">$expr</option>
        }
      </select>
    </div>
    @switch (shown()) {
      @case ('binding') {
        <div class="bind">
          <code>{{ mode() }}</code>
          @if (mode() === '$param' && pipelineParameters().length) {
            <select
              [id]="id"
              [value]="binding()"
              [attr.aria-invalid]="!!error()"
              [attr.aria-describedby]="id + '-help'"
              (change)="setBinding($any($event.target).value)"
            >
              <option value="">Choose a pipeline parameter</option>
              @for (name of pipelineParameters(); track name) {
                <option [value]="name" [selected]="name === binding()">{{ name }}</option>
              }
            </select>
          } @else {
            <input
              type="text"
              [id]="id"
              [value]="binding()"
              [placeholder]="bindingPlaceholder()"
              [attr.aria-invalid]="!!error()"
              [attr.aria-describedby]="id + '-help'"
              autocomplete="off"
              spellcheck="false"
              (input)="setBinding($any($event.target).value)"
            />
          }
        </div>
      }
      @case ('boolean') {
        <select [id]="id" [value]="text()" [attr.aria-describedby]="id + '-help'" (change)="type($any($event.target).value)">
          <option value="">{{ placeholder() || 'Not set' }}</option>
          <option value="true" [selected]="text() === 'true'">true</option>
          <option value="false" [selected]="text() === 'false'">false</option>
        </select>
      }
      @case ('enum') {
        <select
          [id]="id"
          [value]="text()"
          [attr.aria-invalid]="!!error()"
          [attr.aria-describedby]="id + '-help'"
          (change)="type($any($event.target).value)"
        >
          <option value="">{{ placeholder() || 'Not set' }}</option>
          @for (option of parameter().enum ?? []; track option) {
            <option [value]="option" [selected]="text() === '' + option">{{ option }}</option>
          }
        </select>
      }
      @case ('multiline') {
        <textarea
          [id]="id"
          rows="3"
          spellcheck="false"
          [value]="text()"
          [placeholder]="placeholder()"
          [attr.aria-invalid]="!!error()"
          [attr.aria-describedby]="id + '-help'"
          (input)="type($any($event.target).value)"
        ></textarea>
      }
      @case ('json') {
        <textarea
          [id]="id"
          rows="3"
          spellcheck="false"
          [value]="text()"
          [placeholder]="placeholder()"
          [attr.aria-invalid]="!!error()"
          [attr.aria-describedby]="id + '-help'"
          (input)="type($any($event.target).value)"
        ></textarea>
      }
      @default {
        <input
          type="text"
          [id]="id"
          [attr.inputmode]="shown() === 'number' ? 'decimal' : null"
          [value]="text()"
          [placeholder]="placeholder()"
          [attr.aria-invalid]="!!error()"
          [attr.aria-describedby]="id + '-help'"
          autocomplete="off"
          spellcheck="false"
          (input)="type($any($event.target).value)"
        />
      }
    }
    <p class="help" [id]="id + '-help'">
      @if (error()) {
        <span class="err" role="alert">{{ error() }}</span>
      }
      @if (serverError(); as said) {
        <span class="err" role="alert">{{ said }}</span>
      }
      {{ help() }}
    </p>
  `,
  styleUrl: './parameter-field.component.scss',
})
export class ParameterFieldComponent {
  readonly parameter = input.required<ParameterContract>();
  readonly value = input<unknown>(undefined);
  /** The names of the parameters of the pipeline, for `$param`. */
  readonly pipelineParameters = input<readonly string[]>([]);
  /** What the server found wrong with this parameter. */
  readonly serverError = input('');
  /** The new value of the document; `undefined` leaves the parameter out. */
  readonly changed = output<unknown>();

  protected readonly id = `pl-param-${nextId++}`;
  private readonly parseError = signal('');

  protected readonly mode = computed<ParameterMode>(() =>
    parameterMode(this.value()),
  );
  protected readonly binding = computed(() => bindingName(this.value()));
  protected readonly shown = computed(() =>
    this.mode() === 'value' ? parameterControl(this.parameter()) : 'binding',
  );

  /**
   * What the field shows. It follows the document, except while what was typed already means the document's
   * value: `1.` stays `1.` instead of snapping to `1` under the cursor.
   */
  protected readonly text = linkedSignal<
    { value: unknown; parameter: ParameterContract },
    string
  >({
    source: () => ({ value: this.value(), parameter: this.parameter() }),
    computation: (source, previous) => {
      if (previous && previous.source.parameter.name === source.parameter.name) {
        const parsed = parseParameterText(source.parameter, previous.value);
        if (
          JSON.stringify(parsed.value) === JSON.stringify(source.value) ||
          (parsed.error && previous.source.value === source.value)
        )
          return previous.value;
      }
      return parameterText(source.parameter, source.value);
    },
  });

  protected readonly error = computed(
    () => this.parseError() || parameterError(this.parameter(), this.value()),
  );

  protected readonly placeholder = computed(() => defaultHint(this.parameter()));

  protected readonly bindingPlaceholder = computed(() =>
    this.mode() === '$env'
      ? 'NAME of an environment variable'
      : this.mode() === '$expr'
        ? 'Starlark expression over params'
        : 'name of a pipeline parameter',
  );

  protected readonly help = computed(() => {
    const parameter = this.parameter();
    return [parameter.description, constraintHint(parameter)]
      .filter(Boolean)
      .join(' · ');
  });

  protected type(text: string): void {
    this.text.set(text);
    const parsed = parseParameterText(this.parameter(), text);
    this.parseError.set(parsed.error);
    if (!parsed.error) this.changed.emit(parsed.value);
  }

  protected setMode(mode: ParameterMode): void {
    this.parseError.set('');
    if (mode === this.mode()) return;
    this.changed.emit(mode === 'value' ? undefined : makeBinding(mode, ''));
  }

  protected setBinding(name: string): void {
    const mode = this.mode();
    if (mode !== 'value') this.changed.emit(makeBinding(mode, name.trim()));
  }
}
