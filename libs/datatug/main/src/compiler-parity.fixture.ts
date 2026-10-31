import {
  ChangeDetectionStrategy, Component, Inject, Injectable, InjectionToken, Optional,
  inject, input, numberAttribute, output, signal, viewChild,
} from '@angular/core';

export const COMPILER_PARITY_OPTION = new InjectionToken<string>('compiler-parity-option');

@Injectable()
export class CompilerParityDependency {
  readonly name = 'Harbour';
}

@Injectable()
export class CompilerParityService {
  readonly injected = inject(CompilerParityDependency);
  // Parameter properties and explicit DI metadata are the compiler behavior under test.
  constructor(
    // eslint-disable-next-line @angular-eslint/prefer-inject
    readonly dependency: CompilerParityDependency,
    // eslint-disable-next-line @angular-eslint/prefer-inject -- This compiler canary requires decorator-based parameter DI.
    @Optional() @Inject(COMPILER_PARITY_OPTION)
    readonly option: string | null,
  ) {}
}

@Injectable()
export class CompilerParityInheritedService extends CompilerParityService {}

@Component({
  selector: 'sneat-compiler-parity-child',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './compiler-parity.fixture.html',
  styleUrls: ['./compiler-parity.fixture.scss'],
})
export class CompilerParityChild {
  // eslint-disable-next-line @angular-eslint/no-input-rename -- This compiler canary verifies required-input alias metadata.
  readonly label = input.required<string>({ alias: 'dockLabel' });
  readonly count = input(0, { transform: numberAttribute });
  readonly selected = output<string>();
}

@Component({
  selector: 'sneat-compiler-parity-host',
  imports: [CompilerParityChild],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: ['.parity-inline { font-weight: 700; }'],
  template: `<sneat-compiler-parity-child [dockLabel]="label()" count="7"
    (selected)="selection.set($event)" />
    <p class="parity-inline">{{ selection() }}</p>`,
})
export class CompilerParityHost {
  readonly label = signal('Harbour');
  readonly selection = signal('');
  readonly child = viewChild.required(CompilerParityChild);
}

// The CI guard verifies both executed returns and their original TS coordinates.
export function compilerParityBranch(value: number): string {
  if (value > 0) {
    return 'positive';
  } else {
    return 'nonpositive';
  }
}

export function compilerParityThrow(): never {
  throw new Error('compiler parity sentinel');
}
