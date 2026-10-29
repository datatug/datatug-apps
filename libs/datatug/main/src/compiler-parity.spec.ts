// @vitest-module-isolation
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CSSStyleSheet as HappyDOMCSSStyleSheet } from 'happy-dom';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COMPILER_PARITY_OPTION, CompilerParityChild, CompilerParityDependency,
  CompilerParityHost, CompilerParityInheritedService, CompilerParityService,
  compilerParityBranch, compilerParityThrow,
} from './compiler-parity.fixture';

// Failure-only observations: never serialize DOM, stylesheet text or caught errors.
function observeCanaryStyles(root: HTMLElement, button: HTMLButtonElement): void {
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const record: Record<string, number | boolean | string | unknown[]> = { v: 1, status: 0, incomplete: false };
  const incomplete = () => { record['incomplete'] = true; };
  const expected = (value: string) => /rgb\(12,\s*34,\s*56\)|#0c2238/i.test(value);
  try {
    record['connected'] = root.isConnected;
    record['buttonConnected'] = button.isConnected;
    record['inBody'] = document.body.contains(button);
    record['document'] = button.ownerDocument === document;
    const owner = button.ownerDocument.defaultView;
    record['window'] = owner === window;
    record['computedFunction'] = getComputedStyle === window.getComputedStyle;
    const colors = [getComputedStyle(button).color, window.getComputedStyle(button).color,
      owner?.getComputedStyle(button).color];
    record['colors'] = colors.map((color) => color === undefined ? [false] :
      [true, color === '', color === 'rgb(12, 34, 56)', hash(color.slice(0, 128))]);
    if (colors.some((color) => color !== undefined && color.length > 128)) incomplete();
    const inline = root.querySelector('p');
    if (!inline) throw new Error('Canary inline marker missing');
    record['inline700'] = getComputedStyle(inline).fontWeight === '700';
    record['compiled'] = [CompilerParityChild, CompilerParityHost].map((component) => {
      const styles = (component as unknown as { ɵcmp?: { styles?: unknown } }).ɵcmp?.styles;
      if (!Array.isArray(styles)) { incomplete(); return [false]; }
      if (styles.length > 2) incomplete();
      return [true, styles.length, ...styles.slice(0, 2).map((style: unknown) => {
        if (typeof style !== 'string') { incomplete(); return [false]; }
        if (style.length > 4096) { incomplete(); return [true, style.length, false]; }
        return [true, style.length, hash(style), style.includes('parity-resource'),
          expected(style), style.includes('$parity-color'), style.includes('parity-inline'),
          /font-weight:\s*700/.test(style)];
      })];
    });
    const nodes = document.head.querySelectorAll('style');
    record['headCount'] = nodes.length;
    if (nodes.length > 64) incomplete();
    const sheets: unknown[][] = [];
    for (const node of Array.from(nodes).slice(0, 64)) {
      const text = node.textContent ?? '';
      if (text.length > 4096) { incomplete(); continue; }
      if (!/parity-resource|parity-inline/.test(text)) continue;
      if (sheets.length === 2) { incomplete(); break; }
      const sheet = node.sheet;
      const observation: unknown[] = [hash(text), node.isConnected,
        node.ownerDocument === document, sheet !== null];
      sheets.push(observation);
      if (!sheet) continue;
      observation.push(Object.getPrototypeOf(sheet) === window.CSSStyleSheet.prototype,
        sheet.replaceSync === HappyDOMCSSStyleSheet.prototype.replaceSync);
      try {
        const rules = sheet.cssRules;
        if (rules.length > 8) incomplete();
        let matching = 0, declarations = 0, matchingColor = 0;
        for (const rule of Array.from(rules).slice(0, 8)) {
          if (!('selectorText' in rule) || !('style' in rule)) { incomplete(); continue; }
          const styleRule = rule as CSSStyleRule;
          const matches = button.matches(styleRule.selectorText);
          if (matches) matching++;
          if (expected(styleRule.style.color)) {
            declarations++;
            if (matches) matchingColor++;
          }
        }
        observation.push(rules.length, Math.min(rules.length, 8), matching, declarations, matchingColor);
      } catch { incomplete(); }
    }
    record['sheets'] = sheets;
  } catch { record['status'] = 1; incomplete(); }
  const output = JSON.stringify(record);
  // A fixed overflow record preserves the original assertion even with unusual metadata.
  console.info('compiler-parity-css-observation', Buffer.byteLength(output, 'utf8') <= 2048
    ? output : '{"v":1,"status":2,"incomplete":true}');
}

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
      try {
        expect(getComputedStyle(button).color).toBe('rgb(12, 34, 56)');
      } catch (error) {
        // Inspect only after the genuine failure: .sheet may lazily populate caches.
        try { observeCanaryStyles(fixture.nativeElement, button); } catch { /* Preserve the original failure. */ }
        throw error;
      }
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
