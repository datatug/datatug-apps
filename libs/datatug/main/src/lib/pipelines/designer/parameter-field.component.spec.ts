import { TestBed } from '@angular/core/testing';
import type { ParameterContract } from '../pipelines.models';
import { ParameterFieldComponent } from './parameter-field.component';

async function setup(parameter: Partial<ParameterContract>, value?: unknown, extra: Record<string, unknown> = {}) {
  await TestBed.configureTestingModule({ imports: [ParameterFieldComponent] }).compileComponents();
  const fixture = TestBed.createComponent(ParameterFieldComponent);
  fixture.componentRef.setInput('parameter', { name: 'count', type: 'integer', required: false, ...parameter });
  fixture.componentRef.setInput('value', value);
  for (const [name, input] of Object.entries(extra)) fixture.componentRef.setInput(name, input);
  const changes: unknown[] = [];
  fixture.componentInstance.changed.subscribe((change) => changes.push(change));
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const field = () => el.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[id^="pl-param-"]:not(p)')!;
  const type = async (text: string, event = 'input') => {
    field().value = text;
    field().dispatchEvent(new Event(event));
    await fixture.whenStable();
  };
  /** The parent writes the document, and the document comes back as the value. */
  const accept = async () => {
    fixture.componentRef.setInput('value', changes.at(-1));
    await fixture.whenStable();
  };
  return { fixture, el, field, type, accept, changes };
}

describe('ParameterFieldComponent', () => {
  it('labels the field, shows the default as placeholder and the constraints as help', async () => {
    const { el, field } = await setup({ hasDefault: true, default: 1, minimum: 0, maximum: 8, description: 'How many to keep' });
    expect(el.querySelector('label')?.textContent).toContain('count');
    expect(el.querySelector('label')?.getAttribute('for')).toBe(field().id);
    expect((field() as HTMLInputElement).placeholder).toBe('Default: 1');
    expect(el.querySelector('.help')?.textContent).toContain('How many to keep · 0 to 8');
    expect(field().getAttribute('aria-describedby')).toBe(el.querySelector('.help')?.id);
  });

  it('emits a number for a numeric field, and an inline error without emitting for text that is not one', async () => {
    const { el, type, changes, field } = await setup({});
    await type('12');
    expect(changes).toEqual([12]);
    await type('abc');
    expect(changes).toEqual([12]);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Enter a number.');
    expect(field().getAttribute('aria-invalid')).toBe('true');
  });

  it('shows a constraint the value breaks as the person types, while still writing the value', async () => {
    const { el, type, accept, changes } = await setup({ minimum: 0, maximum: 8 });
    await type('9');
    await accept();
    expect(changes).toEqual([9]);
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Must be at most 8.');
  });

  it('marks a required parameter and says so when it is empty', async () => {
    const { el } = await setup({ name: 'expr', type: 'string', required: true });
    expect(el.querySelector('.req')).not.toBeNull();
    expect(el.querySelector('textarea')).not.toBeNull();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Required.');
  });

  it('leaves the parameter out when the field is emptied', async () => {
    const { type, changes } = await setup({ name: 'character', type: 'string' }, '*');
    await type('');
    expect(changes).toEqual([undefined]);
  });

  it('does not rewrite what is being typed when the document echoes the same value', async () => {
    const { type, accept, field } = await setup({ type: 'number' });
    await type('1.');
    await accept();
    expect(field().value).toBe('1.');
  });

  it('follows the document when it changes from elsewhere (undo)', async () => {
    const { fixture, field } = await setup({}, 3);
    expect(field().value).toBe('3');
    fixture.componentRef.setInput('value', 7);
    await fixture.whenStable();
    expect(field().value).toBe('7');
  });

  it('offers true and false for a boolean and the listed values for an enum', async () => {
    const boolean = await setup({ name: 'header', type: 'boolean' }, true);
    expect([...boolean.el.querySelectorAll('select:not(.mode) option')].map((o) => o.textContent?.trim())).toEqual(['Not set', 'true', 'false']);
    await boolean.type('false', 'change');
    expect(boolean.changes).toEqual([false]);
    TestBed.resetTestingModule();
    const choice = await setup({ name: 'mode', type: 'string', enum: ['fast', 'safe'] }, 'fast');
    await choice.type('safe', 'change');
    expect(choice.changes).toEqual(['safe']);
  });

  it('edits a list as JSON', async () => {
    const { type, changes, el } = await setup({ name: 'fields', type: 'array' });
    await type('["a"');
    expect(changes).toEqual([]);
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('JSON list');
    await type('["a"]');
    expect(changes).toEqual([['a']]);
  });

  it('binds to a pipeline parameter: the mode switch writes a $param binding, chosen from the declared ones', async () => {
    const { el, fixture, changes, accept, type } = await setup({}, 5, { pipelineParameters: ['limit', 'country'] });
    const mode = el.querySelector<HTMLSelectElement>('select.mode')!;
    mode.value = '$param';
    mode.dispatchEvent(new Event('change'));
    expect(changes).toEqual([{ $param: '' }]);
    await accept();
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Name what this is bound to.');
    expect([...el.querySelectorAll('.bind option')].map((o) => o.textContent?.trim())).toEqual(['Choose a pipeline parameter', 'limit', 'country']);
    await type('limit', 'change');
    expect(changes.at(-1)).toEqual({ $param: 'limit' });
    await accept();
    expect(el.querySelector('[role="alert"]')).toBeNull();
    mode.value = 'value';
    mode.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(changes.at(-1)).toBeUndefined();
  });

  it('binds to an environment variable by name', async () => {
    const { el, type, changes } = await setup({}, { $env: 'ROWS' });
    expect(el.querySelector('.bind code')?.textContent).toBe('$env');
    expect((el.querySelector('.bind input') as HTMLInputElement).value).toBe('ROWS');
    await type(' LIMIT ');
    expect(changes).toEqual([{ $env: 'LIMIT' }]);
  });

  it('shows what the server found wrong with the parameter', async () => {
    const { el } = await setup({}, 5, { serverError: 'parameter count: 5 is above the maximum' });
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('parameter count: 5 is above the maximum');
  });
});
