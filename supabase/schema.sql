-- Admin-Bereich der Modul-4-Wand: Tabellen, Rechte und Protokoll.
-- Einmal im SQL-Editor des Supabase-Projekts ausführen (Projekt in Region eu-central-1, Frankfurt).
-- Das Skript lässt sich gefahrlos mehrfach ausführen.
--
-- Sicherheitsidee: Die Datenbank entscheidet selbst, wer Admin ist (Row Level Security).
-- Die Vercel-Funktionen haben nur den öffentlichen Schlüssel und reichen das Login-Token der
-- angemeldeten Person durch. Selbst ein Fehler in den Funktionen kann also nicht mehr erlauben,
-- als die Regeln hier zulassen. Einen service_role-Schlüssel braucht das Projekt nicht.

-- ---------------------------------------------------------------------------
-- Wer Admin ist. Einträge nur hier im SQL-Editor oder im Table Editor anlegen:
--   insert into public.admins (email, name) values ('vorname@beispiel.de', 'Vorname');
-- Über die Website lässt sich diese Tabelle weder lesen (außer der eigenen Zeile) noch ändern.
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
  email       text primary key
              check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  name        text check (char_length(name) <= 80),
  angelegt_am timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Was Admins an der Wand ändern. Eine Zeile pro Kachel, Schlüssel ist der Name aus
-- id="karte-<name>". html ist leer für Karten aus karten/*.html und gefüllt für Kacheln,
-- die Admins angelegt haben. Gelöscht wird nie, nur ausgeblendet (geloescht = true).
-- ---------------------------------------------------------------------------
create table if not exists public.wand_karten (
  karte         text primary key check (karte ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  position      integer check (position between 0 and 100000),
  hervorgehoben boolean not null default false,
  geloescht     boolean not null default false,
  html          text check (html is null or char_length(html) <= 20000),
  geaendert_am  timestamptz not null default now(),
  geaendert_von text
);

-- ---------------------------------------------------------------------------
-- Protokoll jeder Änderung. Wird nur vom Trigger unten geschrieben, nie von außen.
-- ---------------------------------------------------------------------------
create table if not exists public.admin_protokoll (
  id      bigint generated always as identity primary key,
  wann    timestamptz not null default now(),
  wer     text,
  aktion  text not null,
  karte   text,
  vorher  jsonb,
  nachher jsonb
);
create index if not exists admin_protokoll_wann on public.admin_protokoll (wann desc);

-- ---------------------------------------------------------------------------
-- Ist die angemeldete Person Admin? Liest die E-Mail aus dem geprüften Login-Token.
-- security definer, damit die Prüfung die Tabelle admins lesen darf, ohne sie freizugeben.
-- ---------------------------------------------------------------------------
create or replace function public.ist_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'role', '') = 'authenticated'
     and exists (
       select 1 from public.admins a
       where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
     );
$$;

revoke all on function public.ist_admin() from public, anon;
grant execute on function public.ist_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Wer, wann: setzt der Server, nicht der Browser.
-- ---------------------------------------------------------------------------
create or replace function public.wand_karten_stempel()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Umbenennen ist nicht vorgesehen. PostgREST schreibt beim Upsert karte = karte, das ist erlaubt.
  if tg_op = 'UPDATE' and new.karte <> old.karte then
    raise exception 'Kacheln lassen sich nicht umbenennen';
  end if;
  new.geaendert_am := now();
  new.geaendert_von := lower(auth.jwt() ->> 'email');
  return new;
end;
$$;

drop trigger if exists wand_karten_stempel on public.wand_karten;
create trigger wand_karten_stempel
  before insert or update on public.wand_karten
  for each row execute function public.wand_karten_stempel();

-- ---------------------------------------------------------------------------
-- Protokoll schreiben. Reine Neusortierung ohne echte Änderung erzeugt keinen Eintrag.
-- ---------------------------------------------------------------------------
create or replace function public.wand_karten_protokollieren()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  aktionen text[] := '{}';
begin
  if tg_op = 'INSERT' then
    aktionen := array[case when new.html is not null then 'kachel_angelegt' else 'eingestellt' end];
    if new.geloescht then aktionen := array_append(aktionen, 'geloescht'); end if;
    if new.hervorgehoben then aktionen := array_append(aktionen, 'hervorgehoben'); end if;
  elsif tg_op = 'UPDATE' then
    if (new.position, new.hervorgehoben, new.geloescht, new.html)
       is not distinct from (old.position, old.hervorgehoben, old.geloescht, old.html) then
      return null;
    end if;
    if new.position is distinct from old.position then aktionen := array_append(aktionen, 'verschoben'); end if;
    if new.hervorgehoben and not old.hervorgehoben then aktionen := array_append(aktionen, 'hervorgehoben'); end if;
    if old.hervorgehoben and not new.hervorgehoben then aktionen := array_append(aktionen, 'nicht_mehr_hervorgehoben'); end if;
    if new.geloescht and not old.geloescht then aktionen := array_append(aktionen, 'geloescht'); end if;
    if old.geloescht and not new.geloescht then aktionen := array_append(aktionen, 'wiederhergestellt'); end if;
    if new.html is distinct from old.html then aktionen := array_append(aktionen, 'kachel_geaendert'); end if;
  else
    aktionen := array['entfernt'];
  end if;

  insert into public.admin_protokoll (wer, aktion, karte, vorher, nachher)
  values (
    lower(auth.jwt() ->> 'email'),
    array_to_string(aktionen, ','),
    coalesce(new.karte, old.karte),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end
  );
  return null;
end;
$$;

revoke all on function public.wand_karten_protokollieren() from public, anon, authenticated;

drop trigger if exists wand_karten_protokollieren on public.wand_karten;
create trigger wand_karten_protokollieren
  after insert or update or delete on public.wand_karten
  for each row execute function public.wand_karten_protokollieren();

-- ---------------------------------------------------------------------------
-- Row Level Security und Rechte.
-- Supabase gibt anon und authenticated auf neue Tabellen zunächst alle Rechte. Wir nehmen sie
-- weg und geben nur zurück, was gebraucht wird. RLS filtert dann zusätzlich zeilenweise.
-- ---------------------------------------------------------------------------
alter table public.admins          enable row level security;
alter table public.wand_karten     enable row level security;
alter table public.admin_protokoll enable row level security;

revoke all on public.admins, public.wand_karten, public.admin_protokoll from public, anon, authenticated;

grant select on public.admins to authenticated;
grant select on public.wand_karten to anon, authenticated;
grant insert (karte, position, hervorgehoben, geloescht, html),
      update (karte, position, hervorgehoben, geloescht, html)
  on public.wand_karten to authenticated;
grant select on public.admin_protokoll to authenticated;

-- admins: jede angemeldete Person sieht höchstens die eigene Zeile.
drop policy if exists admins_eigene_zeile on public.admins;
create policy admins_eigene_zeile on public.admins
  for select to authenticated
  using (email = lower(auth.jwt() ->> 'email'));

-- wand_karten: lesen darf die Wand (hinter dem Gruppen-Code), ändern nur Admins.
drop policy if exists wand_karten_lesen on public.wand_karten;
create policy wand_karten_lesen on public.wand_karten
  for select to anon, authenticated
  using (true);

drop policy if exists wand_karten_anlegen on public.wand_karten;
create policy wand_karten_anlegen on public.wand_karten
  for insert to authenticated
  with check (public.ist_admin());

drop policy if exists wand_karten_aendern on public.wand_karten;
create policy wand_karten_aendern on public.wand_karten
  for update to authenticated
  using (public.ist_admin())
  with check (public.ist_admin());

-- admin_protokoll: nur Admins lesen. Schreiben kann nur der Trigger.
drop policy if exists admin_protokoll_lesen on public.admin_protokoll;
create policy admin_protokoll_lesen on public.admin_protokoll
  for select to authenticated
  using (public.ist_admin());

-- ===========================================================================
-- Reaktionen (👏 💡 🔥) unter den Karten. Jede Person mit dem Gruppen-Code darf reagieren,
-- angemeldet oder nicht. Gespeichert wird keine Person, nur ein Gerät: ein Zufallswert aus einem
-- Cookie, den api/reaktionen.mjs erzeugt und hier nur als SHA-256-Hash ablegt. Er sorgt dafür,
-- dass jedes Gerät pro Karte und Art einmal zählt und die eigene Reaktion zurücknehmen kann.
--
-- Die Tabelle selbst ist für niemanden direkt les- oder schreibbar. Zugang gibt es nur über die
-- zwei Funktionen darunter, die jede Eingabe prüfen und Obergrenzen setzen. Wer einfach den
-- Cookie löscht, kann noch einmal reagieren. Das ist so gewollt einfach: Die Wand steht hinter
-- dem Gruppen-Code, es geht um Applaus unter Kolleginnen und Kollegen, nicht um eine Abstimmung.
-- ===========================================================================
create table if not exists public.wand_reaktionen (
  karte  text not null check (karte ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  art    text not null check (art in ('applaus', 'idee', 'feuer')),
  geraet text not null check (geraet ~ '^[0-9a-f]{64}$'),
  am     timestamptz not null default now(),
  primary key (karte, art, geraet)
);
create index if not exists wand_reaktionen_geraet on public.wand_reaktionen (geraet);

alter table public.wand_reaktionen enable row level security;
revoke all on public.wand_reaktionen from public, anon, authenticated;
-- Bewusst keine Policy: Ohne Policy und ohne Rechte kommt niemand direkt an die Tabelle.

-- Setzt (p_an = true) oder nimmt eine Reaktion zurück (p_an = false). Gibt die neue Anzahl zurück.
create or replace function public.reaktion_setzen(p_karte text, p_art text, p_geraet text, p_an boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  anzahl integer;
begin
  if p_karte is null or p_karte !~ '^[a-z0-9][a-z0-9-]{0,59}$' then
    raise exception 'ungültige Karte' using errcode = '22023';
  end if;
  if p_art is null or p_art not in ('applaus', 'idee', 'feuer') then
    raise exception 'ungültige Art' using errcode = '22023';
  end if;
  if p_geraet is null or p_geraet !~ '^[0-9a-f]{64}$' then
    raise exception 'ungültiges Gerät' using errcode = '22023';
  end if;
  if p_an is null then
    raise exception 'an fehlt' using errcode = '22023';
  end if;

  if p_an then
    -- Obergrenzen gegen Spielereien: 300 Reaktionen pro Gerät, 50.000 insgesamt.
    if not exists (select 1 from public.wand_reaktionen where karte = p_karte and art = p_art and geraet = p_geraet) then
      if (select count(*) from public.wand_reaktionen where geraet = p_geraet) >= 300
         or (select count(*) from public.wand_reaktionen) >= 50000 then
        raise exception 'grenze' using errcode = 'P0001', hint = 'Zu viele Reaktionen';
      end if;
      insert into public.wand_reaktionen (karte, art, geraet)
      values (p_karte, p_art, p_geraet)
      on conflict do nothing;
    end if;
  else
    delete from public.wand_reaktionen where karte = p_karte and art = p_art and geraet = p_geraet;
  end if;

  select count(*) into anzahl from public.wand_reaktionen where karte = p_karte and art = p_art;
  return anzahl;
end;
$$;

-- Alle Zähler. meine = true, wo das Gerät p_geraet selbst reagiert hat (p_geraet darf leer sein).
create or replace function public.reaktionen_lesen(p_geraet text default null)
returns table (karte text, art text, anzahl integer, meine boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.karte, r.art, count(*)::integer, coalesce(bool_or(r.geraet = p_geraet), false)
  from public.wand_reaktionen r
  group by r.karte, r.art
  order by r.karte, r.art;
$$;

revoke all on function public.reaktion_setzen(text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.reaktionen_lesen(text) from public, anon, authenticated;
grant execute on function public.reaktion_setzen(text, text, text, boolean) to anon, authenticated;
grant execute on function public.reaktionen_lesen(text) to anon, authenticated;
