-- Prüft die Regeln aus supabase/schema.sql. Bricht beim ersten Fehler ab (ON_ERROR_STOP).
-- Aufruf: tests/sql/pruefen.sh
\set ON_ERROR_STOP on
set client_min_messages = warning;

insert into public.admins (email, name) values ('admin@beispiel.de', 'Admin');

-- Hilfsfunktion: erwartet, dass ein Befehl scheitert.
create or replace function pg_temp.muss_scheitern(befehl text, wer text) returns void language plpgsql as $$
begin
  begin
    execute befehl;
  exception when others then
    return;
  end;
  raise exception 'Hätte scheitern müssen (%): %', wer, befehl;
end;
$$;
grant execute on function pg_temp.muss_scheitern(text, text) to anon, authenticated;

-- 1. anon (die Wand ohne Login) darf lesen, aber nichts schreiben und keine Admins sehen.
set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
select count(*) from public.wand_karten;
select pg_temp.muss_scheitern($$insert into public.wand_karten (karte, position) values ('x', 1)$$, 'anon insert');
select pg_temp.muss_scheitern($$update public.wand_karten set geloescht = true$$, 'anon update');
select pg_temp.muss_scheitern($$select * from public.admins$$, 'anon admins lesen');
select pg_temp.muss_scheitern($$select * from public.admin_protokoll$$, 'anon protokoll lesen');
select pg_temp.muss_scheitern($$select public.ist_admin()$$, 'anon ist_admin');
reset role;

-- 2. Angemeldet, aber kein Admin: darf nichts ändern, sieht keine fremden Admins.
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"fremd@beispiel.de"}', false);
do $$ begin
  if public.ist_admin() then raise exception 'fremd darf nicht Admin sein'; end if;
  if (select count(*) from public.admins) <> 0 then raise exception 'fremd sieht Admins'; end if;
  if (select count(*) from public.admin_protokoll) <> 0 then raise exception 'fremd sieht Protokoll'; end if;
end $$;
select pg_temp.muss_scheitern($$insert into public.wand_karten (karte, position) values ('x', 1)$$, 'fremd insert');
select pg_temp.muss_scheitern($$insert into public.admins (email) values ('fremd@beispiel.de')$$, 'fremd macht sich zum Admin');
reset role;

-- 3. Admin: darf anlegen, sortieren, hervorheben, ausblenden. Groß-/Kleinschreibung egal.
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"Admin@Beispiel.de"}', false);
do $$ begin
  if not public.ist_admin() then raise exception 'Admin wird nicht erkannt'; end if;
  if (select count(*) from public.admins) <> 1 then raise exception 'Admin sieht eigene Zeile nicht'; end if;
end $$;
-- Upsert so, wie PostgREST ihn für die Reihenfolge schickt.
insert into public.wand_karten (karte, position) values ('anna', 1), ('ben', 2)
  on conflict (karte) do update set karte = excluded.karte, position = excluded.position;
insert into public.wand_karten (karte, position) values ('anna', 2), ('ben', 1)
  on conflict (karte) do update set karte = excluded.karte, position = excluded.position;
update public.wand_karten set hervorgehoben = true where karte = 'anna';
update public.wand_karten set geloescht = true where karte = 'ben';
insert into public.wand_karten (karte, html) values ('neu', '<article id="karte-neu"><h2>Neu</h2></article>');
-- Unveränderter Upsert darf kein Protokoll erzeugen.
insert into public.wand_karten (karte, position) values ('anna', 2)
  on conflict (karte) do update set karte = excluded.karte, position = excluded.position;
select pg_temp.muss_scheitern($$update public.wand_karten set karte = 'anders' where karte = 'anna'$$, 'admin benennt um');
-- Wer/wann darf der Browser nicht fälschen (keine Spaltenrechte).
select pg_temp.muss_scheitern($$update public.wand_karten set geaendert_von = 'jemand' where karte = 'anna'$$, 'admin fälscht geaendert_von');
-- Löschen ist nicht vorgesehen, Protokoll ist nicht änderbar, Admins-Tabelle auch nicht.
select pg_temp.muss_scheitern($$delete from public.wand_karten where karte = 'anna'$$, 'admin delete');
select pg_temp.muss_scheitern($$delete from public.admin_protokoll$$, 'admin löscht Protokoll');
select pg_temp.muss_scheitern($$insert into public.admin_protokoll (aktion) values ('gefälscht')$$, 'admin fälscht Protokoll');
select pg_temp.muss_scheitern($$insert into public.admins (email) values ('freund@beispiel.de')$$, 'admin legt Admin an');
-- Ungültige Namen und zu lange Kacheln lehnt die Datenbank ab.
select pg_temp.muss_scheitern($$insert into public.wand_karten (karte) values ('Böse Karte')$$, 'ungültiger Name');
select pg_temp.muss_scheitern($$insert into public.wand_karten (karte, html) values ('lang', repeat('x', 20001))$$, 'zu lang');
-- Gefälschte Rolle im Token: role muss authenticated sein.
select set_config('request.jwt.claims', '{"role":"anon","email":"admin@beispiel.de"}', false);
do $$ begin
  if public.ist_admin() then raise exception 'ist_admin ohne role=authenticated'; end if;
end $$;
reset role;

-- 4. Ergebnis prüfen.
do $$
declare
  r record;
  n int;
begin
  select * into r from public.wand_karten where karte = 'anna';
  if r.position <> 2 or not r.hervorgehoben or r.geaendert_von <> 'admin@beispiel.de' then
    raise exception 'anna falsch: %', row_to_json(r);
  end if;
  select * into r from public.wand_karten where karte = 'ben';
  if not r.geloescht then raise exception 'ben nicht ausgeblendet'; end if;
  select count(*) into n from public.admin_protokoll;
  -- anna eingestellt, ben eingestellt, anna verschoben, ben verschoben, anna hervorgehoben,
  -- ben gelöscht, neu angelegt = 7. Der unveränderte Upsert zählt nicht.
  if n <> 7 then raise exception 'Protokoll hat % statt 7 Einträge', n; end if;
  if exists (select 1 from public.admin_protokoll where wer is distinct from 'admin@beispiel.de') then
    raise exception 'Protokoll ohne richtige Person';
  end if;
  if not exists (select 1 from public.admin_protokoll where karte = 'neu' and aktion = 'kachel_angelegt') then
    raise exception 'Anlegen nicht protokolliert';
  end if;
end $$;

-- 5. Admin wieder entfernen: Rechte sind sofort weg.
delete from public.admins;
set role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated","email":"admin@beispiel.de"}', false);
select pg_temp.muss_scheitern($$insert into public.wand_karten (karte) values ('spaet')$$, 'entfernter Admin');
do $$ begin
  if (select count(*) from public.wand_karten where karte = 'anna' and hervorgehoben) <> 1 then
    raise exception 'Lesen kaputt';
  end if;
end $$;
update public.wand_karten set geloescht = false;  -- trifft dank RLS keine Zeile
reset role;
do $$ begin
  if not (select geloescht from public.wand_karten where karte = 'ben') then
    raise exception 'entfernter Admin konnte ändern';
  end if;
end $$;

select 'ALLE REGELN OK' as ergebnis;
