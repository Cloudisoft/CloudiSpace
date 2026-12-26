#!/usr/bin/env bash
# Rebuilds a throwaway test database from every migration, with stand-ins for
# the parts Supabase provides (auth schema and the API roles).
# Usage: TEST_DB_ADMIN_URL=postgresql://postgres@localhost:5432/postgres scripts/test-db.sh cloudios_test
set -euo pipefail
name="${1:-cloudios_test}"
[[ "$name" == *_test ]] || { echo "Refusing: the database name must end in _test." >&2; exit 1; }
admin="${TEST_DB_ADMIN_URL:?Set TEST_DB_ADMIN_URL}"
url="${admin%/*}/$name"
cd "$(dirname "$0")/../../.."
psql "$admin" -qv ON_ERROR_STOP=1 -c "drop database if exists $name" -c "create database $name"
{
  cat <<'SQL'
do $$ declare r text; begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
alter role service_role bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create function auth.uid() returns uuid language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
       nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
SQL
  # One transaction per file, as Supabase applies them.
  for file in supabase/migrations/*.sql; do echo 'begin;'; cat "$file"; echo; echo 'commit;'; done
} | psql "$url" -qv ON_ERROR_STOP=1 >/dev/null
echo "Ready: $url"
