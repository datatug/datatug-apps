-- Disposable PostgREST fixture, seeded by PostgreSQL's init hook so every row
-- is external to the browser adapter under test. PostgREST must never be used
-- to write: the reader role has SELECT and no INSERT/UPDATE/DELETE.
create schema app;

create role authenticator login password 'authenticator-pass' noinherit;
create role anon nologin;
create role app_reader nologin;
create role noaccess nologin;
-- The least-privilege role a signed fixture user's JWT names. It has no write
-- grant anywhere and sees only rows whose owner_sub matches the JWT `sub`.
create role authenticated nologin;

grant anon to authenticator;
grant app_reader to authenticator;
grant noaccess to authenticator;
grant authenticated to authenticator;

grant usage on schema app to anon, app_reader, noaccess, authenticated;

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

-- ---------------------------------------------------------------------------
-- Supabase-style configured relation (Kong + dedicated PostgREST, cap 37)
-- ---------------------------------------------------------------------------
-- The identity is deliberately NOT named `id`: the configured provider must
-- restore the owner-guaranteed column from the adapter's key, not from an
-- assumed name. 250 rows belong to `fixture-user`; the extra rows belong to
-- another owner and are genuinely present, but RLS must hide them from the
-- journey's token.
create table app.browser_provider_records (
  record_id bigint primary key,
  title text not null,
  amount numeric(12, 3) not null,
  nullable text,
  payload jsonb not null,
  owner_sub text not null,
  created_at timestamptz not null
);

alter table app.browser_provider_records enable row level security;
create policy browser_provider_records_owner
  on app.browser_provider_records
  for select to authenticated
  using (owner_sub = current_setting('request.jwt.claims', true)::jsonb ->> 'sub');
grant select on app.browser_provider_records to authenticated;

insert into app.browser_provider_records
  (record_id, title, amount, nullable, payload, owner_sub, created_at)
select
  g,
  'Record ' || g,
  (g::numeric) / 8,
  case
    when g % 5 = 0 then null
    when g % 7 = 0 then ''
    else 'note-' || g
  end,
  jsonb_build_object(
    'sequence', g,
    'parity', case when g % 2 = 0 then 'even' else 'odd' end,
    'type', 'value',
    '__proto__', 'own-proto-' || g,
    'nested', jsonb_build_object('type', 'value')
  ),
  'fixture-user',
  timestamptz '2024-02-01T00:00:00Z' + (g || ' minutes')::interval
from generate_series(1, 250) as g;

-- Present in the table, never visible through the fixture user's token.
insert into app.browser_provider_records
  (record_id, title, amount, nullable, payload, owner_sub, created_at)
select
  9000 + g,
  'Hidden record ' || g,
  (g::numeric) / 8,
  'hidden',
  jsonb_build_object('sequence', g, 'hidden', true),
  'other-user',
  timestamptz '2024-03-01T00:00:00Z' + (g || ' minutes')::interval
from generate_series(1, 20) as g;

-- Bounded real negative relations. They exist so the acceptance can observe a
-- native refusal or an unsafe value instead of inventing a mock response.

-- Selecting a non-existent column is a real PostgREST 400.
create table app.negative_missing_column (
  record_id bigint primary key,
  title text not null
);
alter table app.negative_missing_column enable row level security;
create policy negative_missing_column_reader
  on app.negative_missing_column for select to authenticated using (true);
grant select on app.negative_missing_column to authenticated;
insert into app.negative_missing_column (record_id, title) values (1, 'one'), (2, 'two');

-- No UNIQUE constraint: paging really observes the same identity twice.
create table app.negative_duplicate_identity (
  record_id bigint not null,
  title text not null
);
alter table app.negative_duplicate_identity enable row level security;
create policy negative_duplicate_identity_reader
  on app.negative_duplicate_identity for select to authenticated using (true);
grant select on app.negative_duplicate_identity to authenticated;
insert into app.negative_duplicate_identity (record_id, title)
values (1, 'first'), (1, 'duplicate'), (2, 'second');

-- A real NULL identity exists after the first ordered row.
create table app.negative_null_identity (
  record_id bigint,
  title text not null
);
alter table app.negative_null_identity enable row level security;
create policy negative_null_identity_reader
  on app.negative_null_identity for select to authenticated using (true);
grant select on app.negative_null_identity to authenticated;
insert into app.negative_null_identity (record_id, title)
values (1, 'safe'), (null, 'null identity');

-- 2^53 + 1 cannot round-trip through a JavaScript number; the adapter must
-- refuse the page instead of rounding or dropping the row.
create table app.negative_unsafe_identity (
  record_id bigint not null,
  title text not null
);
alter table app.negative_unsafe_identity enable row level security;
create policy negative_unsafe_identity_reader
  on app.negative_unsafe_identity for select to authenticated using (true);
grant select on app.negative_unsafe_identity to authenticated;
insert into app.negative_unsafe_identity (record_id, title)
values (1, 'safe'), (9007199254740993, 'unsafe identity');
