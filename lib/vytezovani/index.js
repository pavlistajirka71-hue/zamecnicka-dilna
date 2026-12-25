// Společná část vytěžování (prohlížeč i server): převod vytěženého dokladu na fakturu
// ve stejném tvaru, jaký aplikace zná z JSON souborů od Clauda (viz lib/fakturyPrijate.js),
// a kontrola, jestli čísla sedí.
import { zaokr2 } from "./cisla";

export { vytezitIsdoc, jeIsdoc } from "./isdoc";
export { vytezitZRadku } from "./text";
export { sestavitRadky } from "./radky";

const NAZEV_UHRADY = { prevodem: "převodem", kartou: "kartou", dobirka: "dobírkou", zapoctem: "zápočtem" };

// Doplňující údaje, pro které tabulka faktur nemá sloupce — uloží se do poznámky.
export function poznamkaZVytezeni(v) {
  const casti = [];
  if (v.vs) casti.push(`VS ${v.vs}`);
  if (v.duzp && v.duzp !== v.datum) casti.push(`DUZP ${v.duzp.split("-").reverse().join(". ")}`);
  if (v.uhrada) casti.push(`úhrada ${NAZEV_UHRADY[v.uhrada] || v.uhrada}`);
  if (v.ucet?.cislo) casti.push(`účet ${v.ucet.cislo}${v.ucet.banka ? "/" + v.ucet.banka : ""}`);
  if (v.rezim === "pdp") casti.push("přenesená daňová povinnost");
  if (v.dph?.length) casti.push(v.dph.map((d) => `DPH ${d.sazba} %: základ ${d.zaklad.toFixed(2)}, daň ${d.dph.toFixed(2)}`).join("; "));
  if (v.poznamka) casti.push(v.poznamka);
  return casti.join(" · ");
}

// Kontroly, které se ukazují v kontrole před uložením (a brání uložení, když chybí základ).
export function zkontrolovat(f) {
  const chyby = [];
  const upozorneni = [];
  if (!String(f.dodavatel || "").trim()) chyby.push("Vyplň dodavatele.");
  if (!String(f.cislo || "").trim()) chyby.push("Vyplň číslo dokladu.");
  if (!f.datum) upozorneni.push("Chybí datum vystavení.");
  const zaklad = Number(f.celkemBezDph);
  if (!Number.isFinite(zaklad) || f.celkemBezDph === "" || f.celkemBezDph === null) chyby.push("Vyplň celkovou částku bez DPH.");
  const soucet = zaokr2((f.polozky || []).reduce((s, p) => s + (Number(p.bezDph) || 0), 0));
  if (Number.isFinite(zaklad) && Math.abs(soucet - zaklad) > 0.009)
    chyby.push(`Součet položek (${soucet.toFixed(2)} Kč) nesedí s celkem bez DPH (${zaklad.toFixed(2)} Kč) — rozdíl ${(zaklad - soucet).toFixed(2)} Kč.`);
  if (!(f.polozky || []).length) chyby.push("Faktura musí mít aspoň jednu položku.");
  if (f.ico && !/^\d{8}$/.test(String(f.ico))) upozorneni.push("IČO má mít 8 číslic.");
  return { chyby, upozorneni };
}

// Výsledek vytěžení -> faktura pro aplikaci (stejný formát jako vytezene-faktury-*.json).
export function naFakturuProAplikaci(v, { soubory = [], cisloZakazky = null } = {}) {
  const zakazka = cisloZakazky || v.cisloZakazky || null;
  return {
    dodavatel: v.dodavatel || "",
    ico: v.ico || "",
    cislo: v.cislo || "",
    datum: v.datum || "",
    splatnost: v.splatnost || "",
    mena: v.mena || "CZK",
    celkemBezDph: v.celkemBezDph ?? "",
    celkemSDph: v.celkemSDph ?? "",
    poznamka: poznamkaZVytezeni(v),
    soubory,
    polozky: (v.polozky || []).map((p) => ({
      popis: p.popis || "",
      mnozstvi: p.mnozstvi ?? "",
      jednotka: p.jednotka || "",
      bezDph: p.bezDph ?? 0,
      navrh: zakazka
        ? { typ: "zakazky", zakazky: [zakazka], duvod: cisloZakazky ? "Doklad je ve složce zakázky na Disku" : `Na dokladu je uvedena zakázka ${zakazka}` }
        : { typ: "nevim", duvod: "" },
    })),
    varovani: v.varovani || [],
    zdrojVytezeni: v.zdrojVytezeni || "",
  };
}
