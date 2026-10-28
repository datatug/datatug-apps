-- Disposable PostgREST fixture, seeded by PostgreSQL's init hook so every row
-- is external to the browser adapter under test. PostgREST must never be used
-- to write: the reader role has SELECT and no INSERT/UPDATE/DELETE.
create schema app;

create role authenticator login password 'authenticator-pass' noinherit;
create role anon nologin;
create role app_reader nologin;
create role noaccess nologin;

grant anon to authenticator;
grant app_reader to authenticator;
grant noaccess to authenticator;

grant usage on schema app to anon, app_reader, noaccess;

-- 250 rows so the DataTug UI shows three 100-row pages. `amount` carries real
-- fractions, `nullable` has NULLs that must stay distinct from empty text, and
-- `payload` is native JSONB (an object), never a flattened envelope.
create table app.orders (
  id bigint primary key,
  title text not null,
  amount numeric(12, 2) not null,
  nullable text,
  payload jsonb not null,
  created_at timestamptz not null
);

alter table app.orders enable row level security;
create policy orders_reader on app.orders for select to app_reader using (true);
grant select on app.orders to app_reader;

insert into app.orders (id, title, amount, nullable, payload, created_at)
select
  g,
  'Order ' || g,
  (g::numeric) / 4,
  case when g % 5 = 0 then null else 'note-' || g end,
  jsonb_build_object('sequence', g, 'parity', case when g % 2 = 0 then 'even' else 'odd' end),
  timestamptz '2024-01-01T00:00:00Z' + (g || ' minutes')::interval
from generate_series(1, 250) as g;

-- A second readable relation proves discovery lists what the role can see and
-- does not invent an empty database. It is not selected by the journey query.
create table app.labels (
  id bigint primary key,
  name text
);

alter table app.labels enable row level security;
create policy labels_reader on app.labels for select to app_reader using (true);
grant select on app.labels to app_reader;

insert into app.labels (id, name) values (1, ''), (2, null), (3, 'value');
