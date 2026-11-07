import { describe, expect, it } from 'vitest';
import { registerAgGridEnterprise } from './ag-grid-enterprise-loader.distribution';

describe('distribution AG Grid Enterprise loader', () => {
  it('registers nothing and says so', () => {
    expect(() => registerAgGridEnterprise()).toThrow('not part of this build');
  });
});
