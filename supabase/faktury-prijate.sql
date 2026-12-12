-- =====================================================================
-- FAKTURY PŘIJATÉ — faktury vytěžené Claudem z Google Disku, k roztřídění
-- =====================================================================
-- Spusť JEDNOU v Supabase: SQL Editor -> New query -> vlož celý soubor -> Run.
-- Jen PŘIDÁ novou tabulku, na existující data nesahá a nic nemaže.
-- Jde spustit i opakovaně.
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
