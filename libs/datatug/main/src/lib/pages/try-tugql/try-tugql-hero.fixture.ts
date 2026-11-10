// Test fixture: the tugql.org hero query as a /try link runs it (one joined query, no `with`).
export const HERO_DATABASES = `databases (
  chinook = 'https://cloud.openvaultdb.com/v1/databases/chinook'
  geo     = 'https://github.com/ingitdb/geo-ingitdb'
)
`;

/** The tugql.org hero query, written as one joined query. */
export const HERO_QUERY = `-- one query, two databases
${HERO_DATABASES}from chinook::Invoice as i
join geo::country_aliases as a
  on i.BillingCountry = a.alias
join geo::population_wb as p
  on a.country = p.country
group by i.BillingCountry, p.population
order by Total desc
select (
  i.BillingCountry as Country
  SUM(i.Total) as Total
  p.population as Population
)
`;
