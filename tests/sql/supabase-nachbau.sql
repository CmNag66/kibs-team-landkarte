-- Baut die Teile von Supabase nach, die supabase/schema.sql braucht, damit sich die Regeln
-- in einem normalen Postgres testen lassen: Rollen anon und authenticated, auth.jwt() und die
-- großzügigen Standardrechte, die Supabase neuen Tabellen gibt.
-- Rollen gelten für den ganzen Postgres-Server, darum nur anlegen, wenn sie fehlen.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $$;
create schema auth;
grant usage on schema auth to anon, authenticated;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
$$;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
