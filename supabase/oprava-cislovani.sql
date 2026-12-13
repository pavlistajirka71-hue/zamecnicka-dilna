-- =====================================================================
-- OPRAVA ČÍSLOVÁNÍ — počítadlo nikdy nepřidělí číslo, které už existuje
-- =====================================================================
-- Spusť JEDNOU v Supabase: SQL Editor -> New query -> vlož celý soubor -> Run.
-- Nic nemaže a na data nesahá — jen přepíše dvě funkce, které přidělují čísla.
-- Jde spustit i opakovaně.
--
-- Proč: počítadlo dřív vědělo jen o číslech, která samo vydalo. Zakázka, která
-- číslo dostala jinak (záložní výpočet bez připojení apod.), ho "předběhla" a
-- počítadlo pak mohlo vydat číslo, které už existovalo (vznikly dvě Z-2026-0022).
-- Teď funkce vezme vždy vyšší z: (počítadlo, nejvyšší existující číslo) + 1.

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
