import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { QueryParamsService } from './QueryParamsService';

describe('QueryParamsService', () => {
  const service = (href: string) => {
    TestBed.configureTestingModule({
      providers: [
        QueryParamsService,
        { provide: DOCUMENT, useValue: { location: { href } } },
      ],
    });
    return TestBed.inject(QueryParamsService);
  };

  afterEach(() => vi.restoreAllMocks());

  it('should be created', () => {
    expect(service('https://x.test/')).toBeTruthy();
  });

  // dashboards#ac:env-write-keeps-parameters
  it('replaces one value and keeps the other parameters', () => {
    const replace = vi.spyOn(history, 'replaceState').mockImplementation(() => undefined);
    service('https://x.test/b?env=dev&projectId=p1&myenv=x').setQueryParameter('env', 'prod');
    expect(replace.mock.calls[0]?.[2]).toBe('https://x.test/b?env=prod&projectId=p1&myenv=x');
  });
});
