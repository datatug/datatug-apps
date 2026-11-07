import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import type { ITextQueryRequest } from '../../models/definition/query-def';
import { bindTryTarget, planTryTugql } from './try-tugql-sources';
import { HERO_DATABASES, HERO_QUERY } from './try-tugql-hero.fixture';

const databases = HERO_DATABASES;

const chinookOnly = `databases (\n  chinook = 'https://cloud.openvaultdb.com/v1/databases/chinook'\n)\n`;

const failures = (source: string) => {
  const plan = planTryTugql(source);
  if (plan.ok) throw new Error('expected diagnostics');
  return plan.diagnostics.map((d) => `${d.span.start.line}: ${d.code}: ${d.message}`);
};

describe('binding a TugQL link to the public demo sources', () => {
  it('binds the hero query to OVDB Chinook and geo-ingitdb on GitHub', () => {
    const plan = planTryTugql(HERO_QUERY);
    if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
    const federation = plan.definition.federation;
    if (!federation) throw new Error('no federation');
    expect(federation.ovdbBaseUrl).toBe('https://cloud.openvaultdb.com');
    expect(federation.expectedServerIdentity).toEqual({ baseUrl: 'https://cloud.openvaultdb.com', serverId: 'https://demodb.dev/ovdb' });
    expect(federation.ingitdbSources).toEqual([{ database: 'geo', descriptor: expect.stringMatching(/^https:\/\/raw\.githubusercontent\.com\/datatug\/datatug-demo-project\/[0-9a-f]{40}\//) }]);
    expect(federation.tables).toEqual([
      { database: 'chinook', name: 'Invoice', fields: ['BillingCountry', 'Total'] },
      { database: 'geo', name: 'country_aliases', fields: ['alias', 'country'] },
      { database: 'geo', name: 'population_wb', fields: ['country', 'population'] },
    ]);
    const query = parse((plan.definition.request as ITextQueryRequest).text);
    expect(query.columns[1]).toEqual({ aggregate: { function: 'sum', args: [{ field: 'Total', source: 'i' }] }, as: 'Total' });
  });

  it('uses the declared target, not the alias name, as the database', () => {
    const plan = planTryTugql(HERO_QUERY.replaceAll('chinook', 'music').replace("databases/music'", "databases/chinook'").replaceAll('geo', 'world').replace('ingitdb/world-ingitdb', 'ingitdb/geo-ingitdb'));
    if (!plan.ok) throw new Error(JSON.stringify(plan.diagnostics));
    expect(plan.definition.federation?.tables.map((t) => t.database)).toEqual(['chinook', 'geo', 'geo']);
  });

  it('names the alias of an unknown target, and of an alias without one', () => {
    const unknown = failures(HERO_QUERY.replace('https://github.com/ingitdb/geo-ingitdb', 'https://evil.example/geo'));
    expect(unknown).toEqual([expect.stringMatching(/^4: unknown_database_target: The database "geo" points to a source this page cannot open/)]);
    const missing = failures(HERO_QUERY.replace("geo     = 'https://github.com/ingitdb/geo-ingitdb'", 'geo'));
    expect(missing).toEqual([expect.stringMatching(/^4: unbound_database: The database "geo" has no target/)]);
  });

  it('allows only exact demo targets', () => {
    expect(bindTryTarget('https://cloud.openvaultdb.com/v1/databases/chinook')).toEqual({ kind: 'ovdb', id: 'chinook' });
    expect(bindTryTarget('https://cloud.openvaultdb.com/v1/databases/northwind/')).toEqual({ kind: 'ovdb', id: 'northwind' });
    for (const target of [
      'https://cloud.openvaultdb.com/v1/databases/private',
      'https://cloud.openvaultdb.com/v1/databases/chinook/tugql',
      'https://cloud.openvaultdb.com.evil.example/v1/databases/chinook',
      'http://cloud.openvaultdb.com/v1/databases/chinook',
      'https://chinookdb.com/ovdb/dbs/chinook',
      'https://github.com/ingitdb/other',
      'https://github.com/ingitdb/geo-ingitdb/tree/main',
    ])
      expect(bindTryTarget(target), target).toBeUndefined();
  });

  it('reports a "with ... as" query on its definition line', () => {
    const cte = `${databases}with Sales as (
  from chinook::Invoice as i
  group by i.BillingCountry
  select (
    i.BillingCountry as Country
    SUM(i.Total) as Total
  )
)
from Sales as s
join geo::country_aliases as a
  on s.Country = a.alias
select s.Country
`;
    expect(failures(cte)).toEqual([expect.stringMatching(/^5: unsupported_definitions: A query run from this page cannot use "with/)]);
  });

  it('passes parse diagnostics through with their line numbers', () => {
    const [problem] = failures(`${chinookOnly}from chinook::Invoice as i\nwhere i.Total >\nselect i.BillingCountry\n`);
    expect(problem).toMatch(/^5: invalid_/);
  });

  it('needs a join and qualified sources', () => {
    expect(failures(`${chinookOnly}from chinook::Invoice as i\nselect i.Total\n`)).toEqual([expect.stringMatching(/single_source/)]);
    expect(failures(`${chinookOnly}from Invoice as i\njoin chinook::Customer as c\n  on i.CustomerId = c.CustomerId\nselect i.Total\n`)).toEqual([expect.stringMatching(/^4: unqualified_source: The source "Invoice"/)]);
  });
});
