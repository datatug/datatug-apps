// @vitest-module-isolation
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CSSStyleSheet as HappyDOMCSSStyleSheet } from 'happy-dom';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COMPILER_PARITY_OPTION, CompilerParityChild, CompilerParityDependency,
  CompilerParityHost, CompilerParityInheritedService, CompilerParityService,
  compilerParityBranch, compilerParityThrow,
} from './compiler-parity.fixture';

describe('main JIT compiler runtime parity', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('preserves constructor parameter properties, optional tokens, inject and inherited factories', () => {
    TestBed.configureTestingModule({ providers: [CompilerParityDependency, CompilerParityService, CompilerParityInheritedService] });
    const dependency = TestBed.inject(CompilerParityDependency);
    const service = TestBed.inject(CompilerParityService);
    const inherited = TestBed.inject(CompilerParityInheritedService);
    expect(service.dependency).toBe(dependency);
    expect(service.injected).toBe(dependency);
    expect(service.option).toBeNull();
    expect(inherited.dependency).toBe(dependency);
    expect(inherited.injected).toBe(dependency);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [CompilerParityDependency, CompilerParityService, { provide: COMPILER_PARITY_OPTION, useValue: 'Dock' }] });
    expect(TestBed.inject(CompilerParityService).option).toBe('Dock');
  });

  it('renders HTML and SCSS with required aliased inputs, transforms, outputs and signal queries', async () => {
    // Global setup stubs the window subclass's parser. This canary needs real
    // <style>.sheet rules; the exported HappyDOM base implementation is intact.
    const prototype = window.CSSStyleSheet.prototype;
    const previous = Object.getOwnPropertyDescriptor(prototype, 'replaceSync');
    let fixture: ComponentFixture<CompilerParityHost> | undefined;
    Object.defineProperty(prototype, 'replaceSync', { configurable: true, writable: true, value: HappyDOMCSSStyleSheet.prototype.replaceSync });
    try {
      TestBed.configureTestingModule({ imports: [CompilerParityHost] });
      fixture = TestBed.createComponent(CompilerParityHost);
      fixture.detectChanges();
      await fixture.whenStable();
      const child = fixture.componentInstance.child();
      expect(child).toBeInstanceOf(CompilerParityChild);
      expect(child.label()).toBe('Harbour');
      expect(child.count()).toBe(7);
      const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
      expect(button.textContent?.trim()).toBe('Harbour: 7');
      expect(getComputedStyle(button).color).toBe('rgb(12, 34, 56)');
      button.click();
      await fixture.whenStable();
      expect(fixture.componentInstance.selection()).toBe('Harbour');
      expect(fixture.nativeElement.querySelector('p').textContent.trim()).toBe('Harbour');
      expect(getComputedStyle(fixture.nativeElement.querySelector('p')).fontWeight).toBe('700');
      fixture.componentInstance.label.set('Dock');
      await fixture.whenStable();
      expect(button.textContent?.trim()).toBe('Dock: 7');
    } finally {
      try { fixture?.destroy(); }
      finally {
        if (previous) Object.defineProperty(prototype, 'replaceSync', previous);
        else Reflect.deleteProperty(prototype, 'replaceSync');
      }
    }
  });

  it('compiles a nested test-declared host in its own lexical scope', () => {
    @Component({ selector: 'sneat-compiler-parity-nested', changeDetection: ChangeDetectionStrategy.OnPush, template: '{{ dependency.name }}' })
    class NestedHost { readonly dependency = inject(CompilerParityDependency); }
    TestBed.configureTestingModule({ imports: [NestedHost], providers: [CompilerParityDependency] });
    const fixture = TestBed.createComponent(NestedHost);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toBe('Harbour');
    fixture.destroy();
  });

  it('executes both branches and maps a thrown stack to the original TS line', () => {
    expect(compilerParityBranch(1)).toBe('positive');
    expect(compilerParityBranch(0)).toBe('nonpositive');
    const testPath = expect.getState().testPath;
    if (!testPath || !isAbsolute(testPath)) throw new Error('Compiler parity requires the actual absolute Vitest test path');
    const source = readFileSync(join(dirname(testPath), 'compiler-parity.fixture.ts'), 'utf8');
    const line = source.split('\n').findIndex((text) => text.includes("throw new Error('compiler parity sentinel')")) + 1;
    expect(line).toBeGreaterThan(0);
    let thrown: unknown;
    try { compilerParityThrow(); } catch (error) { thrown = error; }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).stack).toMatch(new RegExp(`compiler-parity\\.fixture\\.ts:${line}:\\d+`));
  });
});
