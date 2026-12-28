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
