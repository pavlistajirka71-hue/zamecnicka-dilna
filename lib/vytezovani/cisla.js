// Pomocníci pro čtení českých dokladů: částky, data, IČO, oprava rozsypaného kódování.
// Čistý JavaScript bez závislostí — běží v prohlížeči i na serveru (a v testech).

export const MOJE_ICO = "21751625"; // MySteel s.r.o. — odběratel, ne dodavatel

export const zaokr2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Částka v českém zápisu: "1 234,56", "1.234,56", "2.150,00", "108 482 Kč", "-57,02", "1069.00".
// Vrací číslo, nebo null, když to částka není.
export function parseCastka(vstup) {
  if (vstup === null || vstup === undefined) return null;
  let s = String(vstup)
    .replace(/[\u00a0\u202f\u2009]/g, " ")
    .replace(/(Kč|CZK|Kc|,-|,--|\.-)\s*$/i, "")
    .replace(/^\s*(Kč|CZK)\s*/i, "")
    .trim();
  if (!s) return null;
  const minus = /^[-−–]/.test(s) || /[-−]$/.test(s);
  s = s.replace(/^[-−–]\s*/, "").replace(/[-−]$/, "").trim();
  if (!/^\d[\d .,]*$/.test(s)) return null;
  // mezery jsou jen oddělovače tisíců: "1 234,56" — ale "1 2" (dvě čísla) částka není
  if (/ /.test(s) && !/^\d{1,3}( \d{3})+([.,]\d{1,2})?$/.test(s)) return null;
  s = s.replace(/ /g, "");
  const posledniCarka = s.lastIndexOf(",");
  const posledniTecka = s.lastIndexOf(".");
  if (posledniCarka >= 0 && posledniTecka >= 0) {
    // obě — desetinný oddělovač je ten poslední
    if (posledniCarka > posledniTecka) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (posledniCarka >= 0) {
    if (!/^\d+,\d{1,3}$/.test(s)) return null; // "1,234,567" nebo jiný nesmysl
    s = s.replace(",", ".");
  } else if (posledniTecka >= 0) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ""); // 2.150 = tisíce
    else if (!/^\d+\.\d{1,3}$/.test(s)) return null;
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return minus ? -n : n;
}

// "Peněžní" částka — s haléři (,dd / .dd) nebo s Kč. Odliší ceny od kódů zboží, IČO, počtů kusů…
export function jePenezniCastka(vstup) {
  const s = String(vstup || "").replace(/[\u00a0\u202f\u2009]/g, " ").trim();
  if (parseCastka(s) === null) return false;
  return /[.,]\d{2}\s*(Kč|CZK)?$/i.test(s) || /\d\s*(Kč|CZK|,-)$/i.test(s);
}

// Datum "14.12.2026", "4. 1. 2027", "07.12.26", "2026-12-14" -> "2026-12-14" (nebo null).
const RE_DATUM = /(?<![\d.])(\d{1,2})\s*\.\s*(\d{1,2})\s*(?:\.\s*(\d{4}|\d{2})|\s+(\d{4}))(?![\d,])/;
export function parseDatum(vstup) {
  const s = String(vstup || "");
  const iso = s.match(/(20\d{2})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const m = s.match(RE_DATUM);
  if (!m) return null;
  const d = Number(m[1]);
  const mes = Number(m[2]);
  let r = Number(m[3] || m[4]);
  if (r < 100) r += 2000;
  if (d < 1 || d > 31 || mes < 1 || mes > 12 || r < 2000 || r > 2100) return null;
  return `${r}-${String(mes).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function najitVsechnaData(text) {
  const vysledek = [];
  const re = new RegExp(RE_DATUM.source, "g");
  let m;
  while ((m = re.exec(String(text || "")))) {
    const d = parseDatum(m[0]);
    if (d) vysledek.push(d);
  }
  return vysledek;
}

// Kontrolní součet IČO (modulo 11) — odfiltruje osmimístná čísla, která IČO nejsou.
export function jePlatneIco(ico) {
  const s = String(ico || "");
  if (!/^\d{8}$/.test(s)) return false;
  let soucet = 0;
  for (let i = 0; i < 7; i++) soucet += Number(s[i]) * (8 - i);
  const zbytek = soucet % 11;
  const kontrola = zbytek === 0 ? 1 : zbytek === 1 ? 0 : 11 - zbytek;
  return kontrola === Number(s[7]);
}

// Některá PDF (starší účetní systémy) mají české znaky v jiném kódování — z "Č" je "È",
// z "ř" je "ø"… Oprava se použije jen tehdy, když takových znaků je víc než správných.
const MOJIBAKE = { "È": "Č", "è": "č", "Ø": "Ř", "ø": "ř", "Ì": "Ě", "ì": "ě", "Ò": "Ň", "ò": "ň", "Ù": "Ů", "ù": "ů", "¹": "š", "©": "Š", "»": "ť", "«": "Ť", "¾": "ž", "®": "Ž", "ï": "ď", "Ï": "Ď" };
export function opravitKodovani(text) {
  const s = String(text || "");
  const spatne = (s.match(/[ÈèØøÌìÒòÙù]/g) || []).length;
  const dobre = (s.match(/[ČčŘřĚěŇňŮů]/g) || []).length;
  if (spatne < 3 || spatne <= dobre) return s;
  return prevestKodovani(s);
}
export function prevestKodovani(text) {
  return String(text || "").replace(/[ÈèØøÌìÒòÙù¹©»«¾®ïÏ]/g, (z) => MOJIBAKE[z] || z);
}

// "K A È Í R K O V A" (proložené písmo) -> "KAÈÍRKOVA"
export function slepitProlozene(s) {
  return String(s || "").replace(/\b(?:\p{L} ){3,}\p{L}\b/gu, (m) => m.replace(/ /g, ""));
}
