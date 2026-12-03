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
} from './parameter-form';

const p = (extra: Partial<ParameterContract>): ParameterContract => ({
  name: 'x',
  type: 'string',
  required: false,
  ...extra,
});

describe('parameter form rules', () => {
  it('chooses a control from the type and constraints', () => {
    expect(parameterControl(p({}))).toBe('text');
    expect(parameterControl(p({ name: 'expr' }))).toBe('multiline');
    expect(parameterControl(p({ type: 'integer' }))).toBe('number');
    expect(parameterControl(p({ type: 'number' }))).toBe('number');
    expect(parameterControl(p({ type: 'boolean' }))).toBe('boolean');
    expect(parameterControl(p({ type: 'array' }))).toBe('json');
    expect(parameterControl(p({ type: 'object' }))).toBe('json');
    expect(parameterControl(p({ enum: ['a', 'b'] }))).toBe('enum');
  });

  it('tells a binding from a literal', () => {
    expect(parameterMode({ $param: 'country' })).toBe('$param');
    expect(parameterMode({ $env: 'HOME' })).toBe('$env');
    expect(parameterMode({ $expr: 'params["a"]' })).toBe('$expr');
    expect(parameterMode({ $param: 'a', other: 1 })).toBe('value');
    expect(parameterMode('text')).toBe('value');
    expect(bindingName({ $env: 'HOME' })).toBe('HOME');
    expect(bindingName(5)).toBe('');
    expect(makeBinding('$param', 'country')).toEqual({ $param: 'country' });
  });

  it('shows a value as text', () => {
    expect(parameterText(p({}), undefined)).toBe('');
    expect(parameterText(p({}), { $param: 'a' })).toBe('');
    expect(parameterText(p({ type: 'integer' }), 5)).toBe('5');
    expect(parameterText(p({ type: 'array' }), ['a'])).toBe('[\n  "a"\n]');
    expect(parameterText(p({ type: 'object' }), 'not json yet')).toBe('not json yet');
    expect(parameterText(p({}), { a: 1 })).toBe('{"a":1}');
  });

  it('turns typed text into a value of the type; empty leaves the parameter out', () => {
    expect(parseParameterText(p({}), '')).toEqual({ value: undefined, error: '' });
    expect(parseParameterText(p({}), ' keep spaces ')).toEqual({ value: ' keep spaces ', error: '' });
    expect(parseParameterText(p({ type: 'integer' }), ' 12 ')).toEqual({ value: 12, error: '' });
    expect(parseParameterText(p({ type: 'integer' }), '1.5')).toEqual({ value: 1.5, error: 'Enter a whole number.' });
    expect(parseParameterText(p({ type: 'number' }), '-1.5e3')).toEqual({ value: -1500, error: '' });
    expect(parseParameterText(p({ type: 'number' }), 'abc').error).toBe('Enter a number.');
    expect(parseParameterText(p({ type: 'number' }), '  ')).toEqual({ value: undefined, error: '' });
    expect(parseParameterText(p({ type: 'boolean' }), 'true').value).toBe(true);
    expect(parseParameterText(p({ type: 'boolean' }), 'false').value).toBe(false);
    expect(parseParameterText(p({ type: 'boolean' }), 'maybe').value).toBeUndefined();
    expect(parseParameterText(p({ type: 'integer', enum: [1, 2] }), '2')).toEqual({ value: 2, error: '' });
    expect(parseParameterText(p({ enum: ['a'] }), 'z').error).toBe('Choose one of the listed values.');
    expect(parseParameterText(p({ type: 'array' }), '["a"]')).toEqual({ value: ['a'], error: '' });
    expect(parseParameterText(p({ type: 'array' }), '[').error).toContain('JSON list');
    expect(parseParameterText(p({ type: 'object' }), '{').error).toContain('JSON object');
  });

  it('checks required, bounds, lengths, pattern and enum like the engine', () => {
    expect(parameterError(p({ required: true }), undefined)).toBe('Required.');
    expect(parameterError(p({ required: true, hasDefault: true }), undefined)).toBe('');
    expect(parameterError(p({}), undefined)).toBe('');
    const count = p({ type: 'integer', minimum: 0, maximum: 8 });
    expect(parameterError(count, 9)).toBe('Must be at most 8.');
    expect(parameterError(count, -1)).toBe('Must be at least 0.');
    expect(parameterError(count, 1.5)).toBe('Enter a whole number.');
    expect(parameterError(count, '3')).toBe('Enter a number.');
    expect(parameterError(count, 8)).toBe('');
    const one = p({ minLength: 1, maxLength: 1 });
    expect(parameterError(one, '**')).toBe('Must be at most 1 character.');
    expect(parameterError(p({ minLength: 3 }), 'ab')).toBe('Must be at least 3 characters.');
    expect(parameterError(one, '✱')).toBe('');
    expect(parameterError(p({ pattern: '^[a-z]+$' }), 'Abc')).toBe('Must match ^[a-z]+$.');
    expect(parameterError(p({ pattern: '(' }), 'anything')).toBe('');
    expect(parameterError(p({}), 5)).toBe('Enter text.');
    expect(parameterError(p({ enum: ['a', 'b'] }), 'c')).toBe('Must be one of: a, b.');
    expect(parameterError(p({ enum: ['a', 'b'] }), 'a')).toBe('');
    expect(parameterError(p({ type: 'boolean' }), 'yes')).toBe('Choose true or false.');
    expect(parameterError(p({ type: 'boolean' }), false)).toBe('');
    expect(parameterError(p({ type: 'array' }), {})).toBe('Enter a JSON list.');
    expect(parameterError(p({ type: 'array' }), [])).toBe('');
    expect(parameterError(p({ type: 'object' }), [])).toBe('Enter a JSON object.');
    expect(parameterError(p({ type: 'object' }), {})).toBe('');
  });

  it('accepts a named binding in place of any type and refuses an unnamed one', () => {
    const count = p({ type: 'integer', required: true });
    expect(parameterError(count, { $param: 'limit' })).toBe('');
    expect(parameterError(count, { $env: ' ' })).toBe('Name what this is bound to.');
  });

  it('describes the default and the constraints in words', () => {
    expect(defaultHint(p({ hasDefault: true, default: '*' }))).toBe('Default: *');
    expect(defaultHint(p({ hasDefault: true, default: [] }))).toBe('Default: []');
    expect(defaultHint(p({}))).toBe('');
    expect(constraintHint(p({ minimum: 0, maximum: 8 }))).toBe('0 to 8');
    expect(constraintHint(p({ minimum: 1 }))).toBe('at least 1');
    expect(constraintHint(p({ maximum: 9 }))).toBe('at most 9');
    expect(constraintHint(p({ minLength: 1, maxLength: 1 }))).toBe('exactly 1 character');
    expect(constraintHint(p({ minLength: 2, maxLength: 5 }))).toBe('at least 2 characters, at most 5 characters');
    expect(constraintHint(p({}))).toBe('');
  });
});
