import {
  isBinding,
  type ParameterBinding,
  type ParameterContract,
} from '../pipelines.models';

/**
 * The rules of the generated parameter form: how a parameter's type and constraints become a control, how what
 * the person typed becomes a value of the document, and what is wrong with it. Pure, so it is tested without a
 * component.
 */
export type ParameterMode = 'value' | '$param' | '$env' | '$expr';

export type ParameterControl =
  'text' | 'multiline' | 'number' | 'boolean' | 'enum' | 'json';

const MULTILINE_NAMES = ['expr', 'sql', 'tugql', 'script', 'template'];

export function parameterControl(parameter: ParameterContract): ParameterControl {
  if (parameter.enum?.length) return 'enum';
  switch (parameter.type) {
    case 'integer':
    case 'number':
      return 'number';
    case 'boolean':
      return 'boolean';
    case 'array':
    case 'object':
      return 'json';
    default:
      return MULTILINE_NAMES.includes(parameter.name) ? 'multiline' : 'text';
  }
}

export function parameterMode(value: unknown): ParameterMode {
  if (!isBinding(value)) return 'value';
  return Object.keys(value)[0] as ParameterMode;
}

export function bindingName(value: unknown): string {
  return isBinding(value) ? String(Object.values(value)[0] ?? '') : '';
}

export function makeBinding(
  mode: Exclude<ParameterMode, 'value'>,
  name: string,
): ParameterBinding {
  return { [mode]: name } as unknown as ParameterBinding;
}

/** What the control shows for a value of the document. */
export function parameterText(
  parameter: ParameterContract,
  value: unknown,
): string {
  if (value === undefined || value === null || isBinding(value)) return '';
  if (parameterControl(parameter) === 'json')
    return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

export interface ParsedParameter {
  /** `undefined` leaves the parameter out, so the pipe's default applies. */
  readonly value: unknown;
  readonly error: string;
}

/** Turns what was typed into a value of the parameter's type; an empty field leaves the parameter out. */
export function parseParameterText(
  parameter: ParameterContract,
  text: string,
): ParsedParameter {
  const control = parameterControl(parameter);
  if (control === 'text' || control === 'multiline')
    return text === ''
      ? { value: undefined, error: '' }
      : { value: text, error: '' };
  const trimmed = text.trim();
  if (trimmed === '') return { value: undefined, error: '' };
  switch (control) {
    case 'number': {
      // Keep the digits as typed where JavaScript would round them: the agent reads numbers losslessly.
      if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(trimmed))
        return { value: trimmed, error: 'Enter a number.' };
      const number = Number(trimmed);
      if (parameter.type === 'integer' && !Number.isInteger(number))
        return { value: number, error: 'Enter a whole number.' };
      return { value: number, error: '' };
    }
    case 'boolean':
      return trimmed === 'true'
        ? { value: true, error: '' }
        : trimmed === 'false'
          ? { value: false, error: '' }
          : { value: undefined, error: '' };
    case 'enum': {
      const match = (parameter.enum ?? []).find(
        (option) => String(option) === trimmed,
      );
      return match === undefined
        ? { value: trimmed, error: 'Choose one of the listed values.' }
        : { value: match, error: '' };
    }
    case 'json':
      try {
        return { value: JSON.parse(trimmed), error: '' };
      } catch {
        return {
          value: trimmed,
          error:
            parameter.type === 'array'
              ? 'Enter a JSON list, for example ["a", "b"].'
              : 'Enter a JSON object, for example {"a": 1}.',
        };
      }
  }
}

/** What is wrong with a value of the document for this parameter, or `''`. Mirrors the engine's `E_PARAM` checks. */
export function parameterError(
  parameter: ParameterContract,
  value: unknown,
): string {
  if (isBinding(value))
    return bindingName(value).trim() ? '' : 'Name what this is bound to.';
  if (value === undefined || value === null || value === '')
    return parameter.required && !parameter.hasDefault ? 'Required.' : '';
  if (parameter.enum?.length) {
    return parameter.enum.some(
      (option) => JSON.stringify(option) === JSON.stringify(value),
    )
      ? ''
      : `Must be one of: ${parameter.enum.map(String).join(', ')}.`;
  }
  switch (parameter.type) {
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || Number.isNaN(value))
        return 'Enter a number.';
      if (parameter.type === 'integer' && !Number.isInteger(value))
        return 'Enter a whole number.';
      if (typeof parameter.minimum === 'number' && value < parameter.minimum)
        return `Must be at least ${parameter.minimum}.`;
      if (typeof parameter.maximum === 'number' && value > parameter.maximum)
        return `Must be at most ${parameter.maximum}.`;
      return '';
    }
    case 'boolean':
      return typeof value === 'boolean' ? '' : 'Choose true or false.';
    case 'array':
      return Array.isArray(value) ? '' : 'Enter a JSON list.';
    case 'object':
      return typeof value === 'object' && !Array.isArray(value)
        ? ''
        : 'Enter a JSON object.';
    default: {
      if (typeof value !== 'string') return 'Enter text.';
      const length = [...value].length;
      if (typeof parameter.minLength === 'number' && length < parameter.minLength)
        return `Must be at least ${parameter.minLength} character${parameter.minLength === 1 ? '' : 's'}.`;
      if (typeof parameter.maxLength === 'number' && length > parameter.maxLength)
        return `Must be at most ${parameter.maxLength} character${parameter.maxLength === 1 ? '' : 's'}.`;
      if (parameter.pattern) {
        try {
          if (!new RegExp(parameter.pattern).test(value))
            return `Must match ${parameter.pattern}.`;
        } catch {
          // A pattern this browser cannot read is left to the agent.
        }
      }
      return '';
    }
  }
}

/** The default, as the placeholder of an empty field. */
export function defaultHint(parameter: ParameterContract): string {
  if (!parameter.hasDefault || parameter.default === undefined) return '';
  const text =
    typeof parameter.default === 'object'
      ? JSON.stringify(parameter.default)
      : String(parameter.default);
  return `Default: ${text}`;
}

/** The constraints in words, under the field. */
export function constraintHint(parameter: ParameterContract): string {
  const parts: string[] = [];
  const { minimum, maximum, minLength, maxLength } = parameter;
  if (typeof minimum === 'number' && typeof maximum === 'number')
    parts.push(`${minimum} to ${maximum}`);
  else if (typeof minimum === 'number') parts.push(`at least ${minimum}`);
  else if (typeof maximum === 'number') parts.push(`at most ${maximum}`);
  if (typeof minLength === 'number' && minLength === maxLength)
    parts.push(`exactly ${minLength} character${minLength === 1 ? '' : 's'}`);
  else {
    if (typeof minLength === 'number') parts.push(`at least ${minLength} characters`);
    if (typeof maxLength === 'number') parts.push(`at most ${maxLength} characters`);
  }
  return parts.join(', ');
}
