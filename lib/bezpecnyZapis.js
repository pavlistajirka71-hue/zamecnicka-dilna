import { supabase } from "./supabaseClient";

// Změna řádku nad AKTUÁLNÍM stavem z databáze, bezpečná i když dva lidé ukládají ve
// stejnou vteřinu: řádek má číslo verze (supabase/bezpecne-zapisy.sql), zápis projde jen
// když se verze od načtení nezměnila — jinak se načte znovu a změna se provede nad novým
// stavem. Bez spuštěného SQL funguje jako dřív (načíst → upravit → uložit).
//
// zmena(radek) vrací pole k uložení, nebo null (= nic neukládat, vrátí se aktuální řádek).
let maVerzi = true;

export async function upravitRadekBezpecne(tabulka, id, sloupce, zmena) {
  for (let pokus = 0; pokus < 8; pokus++) {
    const { data: radek, error } = await supabase.from(tabulka).select(maVerzi ? `${sloupce}, verze` : sloupce).eq("id", id).single();
    if (error) {
      if (maVerzi && /verze/.test(error.message || "")) {
        maVerzi = false;
        continue;
      }
      return { data: null, error };
    }
    const patch = zmena(radek);
    if (!patch) return supabase.from(tabulka).select("*").eq("id", id).single();
    let dotaz = supabase.from(tabulka).update(patch).eq("id", id);
    if (maVerzi) dotaz = dotaz.eq("verze", radek.verze);
    const { data, error: chybaZapisu } = await dotaz.select();
    if (chybaZapisu) return { data: null, error: chybaZapisu };
    if (data && data.length) return { data: data[0], error: null };
    // Mezitím zapsal někdo jiný — chvilku počkat a zkusit znovu nad jeho verzí.
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 120 * (pokus + 1)));
  }
  return { data: null, error: new Error("Zakázku teď ukládá víc lidí najednou, zkus to prosím znovu.") };
}
