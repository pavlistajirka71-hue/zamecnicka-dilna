-- =====================================================================
-- VŠECHNY NOVÉ ÚPRAVY DATABÁZE V JEDNOM (poptávky, odhad ceny, checklist
-- materiálu, adresa dílny, adresář dodavatelů)
-- =====================================================================
-- Spusť v Supabase: SQL Editor -> New query -> vlož celý soubor -> Run.
-- Jen PŘIDÁVÁ tabulky a sloupce. Nic nemaže a nic nepřepisuje.
-- Jde spustit klidně opakovaně — co už existuje, se přeskočí.
-- Ověřeno na kopii databáze s daty: zakázky, nastavení i číslování zůstaly beze změny.

create table if not exists poptavky (
  id uuid primary key default gen_random_uuid(),
  cislo text not null,
  stav text not null default 'nova',
  zakaznik text not null,
  ico text,
  "zakaznikIdentifikace" text,
  telefon text,
  email text,
  zdroj text,
  text text,
  "pozadovanyTermin" date,
  fotky jsonb not null default '[]'::jsonb,
  poznamky jsonb not null default '[]'::jsonb,
  "zakazkaId" text,
  "zakazkaCislo" text,
  vytvoril text,
  vytvoreno date default current_date,
  created_at timestamptz default now()
);

-- Realtime posílá celé řádky i s velkými jsonb poli (stejně jako u orders).
alter table poptavky replica identity full;

alter table poptavky enable row level security;

-- Číst, zakládat a upravovat smí každý přihlášený (sdílený tým, stejně jako zakázky).
drop policy if exists "authenticated read poptavky" on poptavky;
create policy "authenticated read poptavky" on poptavky
  for select using (auth.role() = 'authenticated');

drop policy if exists "authenticated insert poptavky" on poptavky;
create policy "authenticated insert poptavky" on poptavky
  for insert with check (auth.role() = 'authenticated');

drop policy if exists "authenticated update poptavky" on poptavky;
create policy "authenticated update poptavky" on poptavky
  for update using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- Smazat poptávku smí jen správce (sa) — vynucené přímo v databázi.
drop policy if exists "sa delete poptavky" on poptavky;
create policy "sa delete poptavky" on poptavky
  for delete using (exists (select 1 from uzivatele_role where user_id = auth.uid() and role = 'sa'));

-- Bezpečné číslování poptávek (P-2026-0001) — vlastní počítadlo, nezávislé na
-- číslování zakázek, takže čísla zakázek se tím nijak neposunou.
create table if not exists poptavky_pocitadlo (
  rok int primary key,
  posledni_cislo int not null default 0
);
alter table poptavky_pocitadlo enable row level security;
drop policy if exists "authenticated full access poptavky_pocitadlo" on poptavky_pocitadlo;
create policy "authenticated full access poptavky_pocitadlo" on poptavky_pocitadlo
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

create or replace function ziskat_dalsi_cislo_poptavky(p_rok int)
returns int
language plpgsql
security definer
as $$
declare
  vysledek int;
begin
  insert into poptavky_pocitadlo (rok, posledni_cislo)
  values (p_rok, 1)
  on conflict (rok) do update set posledni_cislo = poptavky_pocitadlo.posledni_cislo + 1
  returning posledni_cislo into vysledek;
  return vysledek;
end;
$$;

-- Živé sdílení změn mezi zařízeními.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'poptavky'
  ) then
    alter publication supabase_realtime add table poptavky;
  end if;
end $$;

-- Fotky poptávek se ukládají stejně jako fotky zakázek: na Google Drive (podsložka
-- "P-2026-0001 – zákazník"), záložně do už existujícího bucketu "fotky".
-- Žádný nový bucket není potřeba.

-- Odhad ceny poptávky (Kč bez DPH) — přidáno později; jen přidá sloupec, nic nemaže.
alter table poptavky add column if not exists "odhadCena" numeric;

-- Checklist objednání materiálu u zakázky
alter table orders add column if not exists "materialChecklist" jsonb not null default '{}'::jsonb;

-- Adresa dílny pro doručování materiálu
alter table nastaveni add column if not exists "adresaDilny" text;

create table if not exists dodavatele (
  nazev text primary key,
  email text,
  telefon text,
  kontakt text,
  poznamka text,
  created_at timestamptz default now()
);
alter table dodavatele enable row level security;
drop policy if exists "authenticated all dodavatele" on dodavatele;
create policy "authenticated all dodavatele" on dodavatele
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ---- Odběratelé (viz i supabase/odberatele.sql) ----
create table if not exists odberatele (
  id text primary key,
  nazev text not null,
  ico text,
  "zakaznikIdentifikace" text,
  telefon text,
  email text,
  poznamka text,
  skryto boolean not null default false,
  "posledniPouziti" timestamptz default now(),
  created_at timestamptz default now()
);
alter table odberatele enable row level security;
drop policy if exists "authenticated all odberatele" on odberatele;
create policy "authenticated all odberatele" on odberatele
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ---- Faktury přijaté (viz i supabase/faktury-prijate.sql) ----
create table if not exists faktury_prijate (
  id text primary key,                 -- "ičo|číslo faktury" — stejná faktura se nenačte dvakrát
  dodavatel text not null,
  ico text,
  cislo text not null,
  datum date,
  splatnost date,
  mena text default 'CZK',
  celkem_bez_dph numeric,
  celkem_s_dph numeric,
  polozky jsonb not null default '[]'::jsonb,   -- položky + přiřazení k zakázkám
  soubory jsonb not null default '[]'::jsonb,   -- PDF/ISDOC na Google Disku
  poznamka text,
  stav text not null default 'ke_zpracovani',   -- ke_zpracovani | zpracovano
  zdroj_soubor text,
  zpracovano_at timestamptz,
  created_at timestamptz default now()
);
alter table faktury_prijate enable row level security;
drop policy if exists "authenticated all faktury_prijate" on faktury_prijate;
create policy "authenticated all faktury_prijate" on faktury_prijate
  for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');

-- ---- Oprava číslování (viz i supabase/oprava-cislovani.sql) ----
create or replace function ziskat_dalsi_cislo_zakazky(p_rok int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  max_existujici int;
  vysledek int;
begin
  select coalesce(max((regexp_match(cislo, '^Z-' || p_rok || '-(\d+)$'))[1]::int), 0)
    into max_existujici
    from orders
   where cislo like 'Z-' || p_rok || '-%';
  insert into cislo_pocitadlo (rok, posledni_cislo)
  values (p_rok, max_existujici + 1)
  on conflict (rok) do update set posledni_cislo = greatest(cislo_pocitadlo.posledni_cislo, max_existujici) + 1
  returning posledni_cislo into vysledek;
  return vysledek;
end;
$$;

create or replace function ziskat_dalsi_cislo_poptavky(p_rok int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  max_existujici int;
  vysledek int;
begin
  select coalesce(max((regexp_match(cislo, '^P-' || p_rok || '-(\d+)$'))[1]::int), 0)
    into max_existujici
    from poptavky
   where cislo like 'P-' || p_rok || '-%';
  insert into poptavky_pocitadlo (rok, posledni_cislo)
  values (p_rok, max_existujici + 1)
  on conflict (rok) do update set posledni_cislo = greatest(poptavky_pocitadlo.posledni_cislo, max_existujici) + 1
  returning posledni_cislo into vysledek;
  return vysledek;
end;
$$;

-- ==== bezpecne-zapisy.sql ====
-- Bezpečné souběžné zápisy + čísla zakázek jen pro přihlášené + nastavení mění jen správce.
-- Spusť jednou v Supabase → SQL Editor. Jen PŘIDÁVÁ sloupec a upravuje práva, NIC NEMAŽE.
-- Jde spustit i opakovaně.

-- 1) Číslo verze řádku: zvýší se při každém uložení. Aplikace podle něj pozná, že mezi
--    načtením a uložením zapsal někdo jiný, a svůj zápis zopakuje nad čerstvými daty.
alter table orders add column if not exists verze bigint not null default 0;
alter table poptavky add column if not exists verze bigint not null default 0;

create or replace function zvysit_verzi()
returns trigger
language plpgsql
as $$
begin
  NEW.verze := coalesce(OLD.verze, 0) + 1;
  return NEW;
end;
$$;

drop trigger if exists zvysit_verzi_trigger on orders;
create trigger zvysit_verzi_trigger before update on orders for each row execute function zvysit_verzi();
drop trigger if exists zvysit_verzi_trigger on poptavky;
create trigger zvysit_verzi_trigger before update on poptavky for each row execute function zvysit_verzi();

-- 2) Čísla zakázek a poptávek smí přidělovat jen přihlášený uživatel.
revoke execute on function ziskat_dalsi_cislo_zakazky(int) from public, anon;
revoke execute on function ziskat_dalsi_cislo_poptavky(int) from public, anon;
grant execute on function ziskat_dalsi_cislo_zakazky(int) to authenticated, service_role;
grant execute on function ziskat_dalsi_cislo_poptavky(int) to authenticated, service_role;

-- 3) Nastavení (sazby, údaje firmy, pracovníci) čte každý přihlášený, měnit ho smí jen správce.
drop policy if exists "authenticated full access nastaveni" on nastaveni;
drop policy if exists "authenticated read nastaveni" on nastaveni;
create policy "authenticated read nastaveni" on nastaveni
  for select using (auth.role() = 'authenticated');
drop policy if exists "sa insert nastaveni" on nastaveni;
create policy "sa insert nastaveni" on nastaveni
  for insert with check (exists (select 1 from uzivatele_role where user_id = auth.uid() and role = 'sa'));
drop policy if exists "sa update nastaveni" on nastaveni;
create policy "sa update nastaveni" on nastaveni
  for update using (exists (select 1 from uzivatele_role where user_id = auth.uid() and role = 'sa'))
  with check (exists (select 1 from uzivatele_role where user_id = auth.uid() and role = 'sa'));

notify pgrst, 'reload schema';
