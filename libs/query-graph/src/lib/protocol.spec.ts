import { expect, it } from 'vitest';
import fixturesText from './protocol/query-graph.conformance.json?raw';
import {
  parseQueryGraphText,
  queryGraphText,
  validateQueryGraph,
} from './protocol/query-graph';

// Preserve the intentional lone surrogate without passing it through Vite's JSON transform.
const fixtures = JSON.parse(fixturesText) as Record<
  'valid' | 'invalid',
  { name: string; graph: unknown }[]
>;

it.each(fixtures.valid)(
  'accepts the receiver shared vector: $name',
  ({ graph }) => {
    expect(parseQueryGraphText(queryGraphText(graph))).toEqual(
      validateQueryGraph(graph),
    );
  },
);

it.each(fixtures.invalid)(
  'rejects the receiver shared vector: $name',
  ({ graph }) => {
    expect(() => validateQueryGraph(graph)).toThrow(
      'Invalid query relationship graph.',
    );
  },
);
