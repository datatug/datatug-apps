import { CheckDefinition, CheckStep, ValidatorDefinition } from './models';

/** What a check's step looks at: the saved query it runs, or the nested check it refers to. */
export function checkStepTarget(step: CheckStep): string {
  return step.kind === 'check'
    ? `check ${step.checkId ?? ''}`.trim()
    : (step.queryId ?? '');
}

/** One validator's expectation in words, derived only from its definition (kind, field, expected value). */
export function describeValidator(validator: ValidatorDefinition): string {
  const expected =
    validator.expected && 'value' in validator.expected
      ? String(validator.expected.value)
      : '';
  const field = validator.field ?? '';
  switch (validator.kind) {
    case 'row-count':
      return expected ? `row count = ${expected}` : 'row count';
    case 'non-null':
      return field ? `${field} is never empty` : 'no empty values';
    case 'unique':
      return field ? `${field} is unique` : 'values are unique';
    case 'equals-fields':
      return `${field} = ${validator.otherField ?? ''}`.trim();
    case 'sum-equals':
      return expected ? `sum(${field}) = ${expected}` : `sum(${field})`;
    case 'check':
      return `passes check ${validator.checkId ?? ''}`.trim();
    default:
      return validator.kind || validator.id;
  }
}

export interface CheckSummary {
  /** The queries (and nested checks) the check runs, de-duplicated, in step order. */
  readonly targets: string;
  /** What each of them is expected to satisfy; empty when the definition declares no expectation. */
  readonly expectations: string;
}

/** The "what does this check" subtitle of a check row, from the definition alone. */
export function summarizeCheck(
  check: Pick<CheckDefinition, 'steps'>,
): CheckSummary {
  const steps = check.steps ?? [];
  const targets = [...new Set(steps.map(checkStepTarget).filter(Boolean))];
  const expectations = [
    ...new Set(
      steps.flatMap((step) => (step.validators ?? []).map(describeValidator)),
    ),
  ];
  return {
    targets: targets.join(', '),
    expectations: expectations.join(' · '),
  };
}
