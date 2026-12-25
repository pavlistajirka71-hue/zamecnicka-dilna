// Vytěžení faktury nebo účtenky z textu rozděleného do řádků a buněk (viz radky.js).
// Funguje stejně pro PDF s textem i pro rozpoznanou fotku — jen u fotky je víc překlepů.
//
// Princip: hodnoty se hledají u štítků („Datum splatnosti“, „Variabilní symbol“…) — ve stejné
// buňce, v buňce vpravo, nebo pod štítkem (tabulková hlavička). Součty se ověřují
// matematicky (základ × sazba = DPH, součet položek = základ), takže co nesedí, to se
// označí varováním a uživatel to opraví v kontrole před uložením.
import { parseCastka, jePenezniCastka, parseDatum, najitVsechnaData, jePlatneIco, zaokr2, MOJE_ICO } from "./cisla";

const MOJE_JMENO = /my\s?steel/i;

// ---------- práce s buňkami ----------

function castkyVBunce(s) {
  // jen "číselné" buňky ("1.290,00 21", "Kč 601,66", "3 490,00 Kč") — z textových buněk
  // se čísla neberou (kódy zboží, rozměry v popisu…)
  const t = String(s).replace(/[\u00a0\u202f]/g, " ").trim();
  if (/\d{1,2}\s*\.\s*\d{1,2}\s*\.\s*\d{2,4}/.test(t) || /\d:\d\d/.test(t)) return []; // datum / čas
  if (!/^(Kč|CZK)?\s*[-−]?[\d .,]+\s*(Kč|CZK|%|,-)?$/i.test(t)) return [];
  const celek = parseCastka(t.replace(/%$/, ""));
  if (celek !== null && !/%$/.test(t)) return [{ n: celek, penezni: jePenezniCastka(t), s: t }];
  const vysl = [];
  const re = /[-−]?\d{1,3}(?:[ .]\d{3})+(?:,\d{1,2})?(?!\d)|[-−]?\d+(?:[.,]\d{1,3})?(?!\d)/g;
  let m;
  while ((m = re.exec(t.replace(/(Kč|CZK)/gi, " ")))) {
    const n = parseCastka(m[0]);
    if (n !== null) vysl.push({ n, penezni: /[.,]\d{2}$/.test(m[0]) || /Kč/i.test(t), s: m[0] });
  }
  return vysl;
}

// Všechny peněžní částky v textu (i z textových buněk) — pro hledání součtů a DPH.
function castkyVTextu(s) {
  const t = String(s)
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/\d{1,2}\s*\.\s*\d{1,2}\s*\.\s*\d{2,4}/g, " ") // data pryč
    .replace(/\d{1,2}:\d{2}(:\d{2})?/g, " "); // časy pryč
  const vysl = [];
  const re = /[-−]?\d{1,3}(?:[ .]\d{3})+,\d{2}(?!\d)|[-−]?\d+[.,]\d{2}(?!\d)|[-−]?\d{1,3}(?:[ .]\d{3})+(?=\s*(?:Kč|CZK))|[-−]?\d+(?=\s*(?:Kč|CZK|,-))/g;
  let m;
  while ((m = re.exec(t))) {
    const n = parseCastka(m[0]);
    if (n !== null) vysl.push(n);
  }
  return vysl;
}

// Hledá hodnotu u štítku: zbytek buňky se štítkem -> buňky vpravo -> buňky pod štítkem.
function najitUStitku(radky, stitekRe, prevod, { maxPod = 3, jenPrvni = true, vpravoMax = 3 } = {}) {
  const nalezene = [];
  for (let i = 0; i < radky.length; i++) {
    const r = radky[i];
    for (let j = 0; j < r.bunky.length; j++) {
      const b = r.bunky[j];
      const m = b.s.match(stitekRe);
      if (!m) continue;
      const pred = b.s.slice(0, m.index);
      const za = b.s.slice(m.index + m[0].length);
      let v = prevod(za.replace(/^\s*[:.\-–]?\s*/, ""));
      if (v === null || v === undefined) {
        for (let k = j + 1; k < Math.min(r.bunky.length, j + 1 + vpravoMax) && (v === null || v === undefined); k++) v = prevod(r.bunky[k].s);
      }
      if (v === null || v === undefined) {
        for (let d = 1; d <= maxPod && i + d < radky.length && (v === null || v === undefined); d++) {
          const dalsi = radky[i + d];
          if (dalsi.strana !== r.strana) break;
          const pod = dalsi.bunky.filter((c) => c.x2 >= b.x - 15 && c.x <= b.x2 + 40);
          for (const c of pod) {
            v = prevod(c.s);
            if (v !== null && v !== undefined) break;
          }
        }
      }
      if ((v === null || v === undefined) && pred.trim()) v = prevod(pred);
      if (v !== null && v !== undefined) {
        if (jenPrvni) return v;
        nalezene.push({ v, radek: i });
      }
    }
  }
  return jenPrvni ? null : nalezene;
}

// ---------- jednotlivá pole ----------

const prevodDatum = (s) => parseDatum(s);
const prevodVs = (s) => {
  if (/^\s*\d{1,2}\s*\.\s*\d{1,2}\s*\./.test(String(s))) return null; // datum
  const m = String(s).match(/^\s*(\d{1,10})(?![\d.,/-])/);
  return m ? m[1] : null;
};
const prevodCislo = (s) => {
  const t = String(s).trim();
  if (parseDatum(t) && /\d{1,2}\.\d{1,2}\.\d{2,4}/.test(t)) return null;
  const m = t.match(/^[:#.]?\s*([A-Z]{0,5}[\d][\w/.\-]{2,24})/i);
  if (!m) return null;
  const c = m[1].replace(/[.\-/]+$/, "");
  if (!/\d/.test(c) || c.length < 3) return null;
  if (jePenezniCastka(c)) return null;
  return c;
};
const prevodCastkaPosledni = (s) => {
  const c = castkyVTextu(s);
  return c.length ? c[c.length - 1] : null;
};

function najitIco(radky, text) {
  const kandidati = [];
  const re = /I[ČCc][O0Oo]?\s*[:.]?\s*(?:DPH\s*)?(\d{8})(?!\d)/g;
  let m;
  while ((m = re.exec(text))) kandidati.push(m[1]);
  const uStitku = najitUStitku(radky, /\bI[ČCc][O0]?\b\s*:?/, (s) => {
    const x = String(s).match(/^\s*(\d{8})(?!\d)/);
    return x ? x[1] : null;
  }, { jenPrvni: false });
  (uStitku || []).forEach((x) => kandidati.push(x.v));
  const dic = text.match(/CZ\s?(\d{8})(?!\d)/gi) || [];
  dic.forEach((d) => kandidati.push(d.replace(/\D/g, "")));
  // rozpoznaná fotka: „|GO:05454891“, „1Č0 47117559“, „C247117559“
  const zkomolene = /(?:[I1l|\[][ČCG][O0]?|D[I1l][ČCG]|C[Z2])\s*[:.;]?\s*(?:C[Z2])?\s?(\d{8})(?!\d)/gi;
  while ((m = zkomolene.exec(text))) kandidati.push(m[1]);
  const platne = kandidati.filter((i) => i !== MOJE_ICO && jePlatneIco(i));
  return platne[0] || null;
}

function najitDic(text, ico) {
  const vse = (text.match(/CZ\s?\d{8,10}(?!\d)/gi) || []).map((d) => d.replace(/\s/g, "").toUpperCase());
  const cizi = vse.filter((d) => d !== "CZ" + MOJE_ICO);
  if (ico) {
    const presne = cizi.find((d) => d === "CZ" + ico);
    if (presne) return presne;
  }
  return cizi[0] || null;
}

const PRAVNI_FORMA = /(s\.\s?r\.\s?o\.?|spol\.\s?s\s?r\.\s?o\.?|a\.\s?s\.|v\.\s?o\.\s?s\.|k\.\s?s\.|z\.\s?s\.)/i;
const NE_JMENO = /dodavatel|odběratel|prodávající|kupující|příjemce|adresa|ič|dič|tel|e-?mail|www|http|banka|účet|datum|faktura|doklad|symbol|rejstř|zapsan|soud|oddíl|vložka/i;

function najitDodavatele(radky, ico, zFotky) {
  const ok = (s) => {
    const t = String(s || "").replace(/^[:\s]+/, "").trim();
    if (t.length < 3 || t.length > 90 || !/\p{L}{2}/u.test(t) || MOJE_JMENO.test(t)) return null;
    if (NE_JMENO.test(t.replace(PRAVNI_FORMA, ""))) return null;
    if (/^\d/.test(t) || /pracovník|podpis|razítko/i.test(t)) return null;
    if (zFotky && !PRAVNI_FORMA.test(t)) return null; // z fotky jen jistý název firmy, jinak ho doplní ARES podle IČO
    return t;
  };
  // 1) štítek Dodavatel / Prodávající (hodnota vedle nebo pod ním)
  const zeStitku = najitUStitku(radky, /(?<!\p{L})(dodavatel|prodávající|prodejce zboží)(?!\p{L})\s*:?/iu, ok, { maxPod: 2, vpravoMax: 1 });
  if (zeStitku) return zeStitku.replace(/\s{2,}.*$/, "");
  // 2) první buňka s právní formou (s.r.o., a.s.…), která není MySteel
  // (na fotce jen v horní polovině — dole bývá výrobce pokladního programu)
  for (const r of zFotky ? radky.slice(0, Math.ceil(radky.length / 2)) : radky) {
    for (const b of r.bunky) {
      const m = b.s.match(PRAVNI_FORMA);
      if (!m || MOJE_JMENO.test(b.s)) continue;
      const jmeno = b.s.slice(0, m.index + m[0].length).replace(/^(dodavatel|prodávající|adresa)\s*:\s*/i, "").trim();
      if (jmeno.length > 60 || pismen(jmeno.slice(0, m.index)) < 3) continue;
      if (jmeno.length >= 3 && !/^(ič|dič)/i.test(jmeno)) return jmeno.replace(/^.*?:\s*/, "");
    }
  }
  // 3) řádek nad IČO dodavatele
  if (ico) {
    const i = radky.findIndex((r) => r.text.includes(ico));
    for (let k = i - 1; k >= Math.max(0, i - 4); k--) {
      const j = ok(radky[k].bunky[0]?.s);
      if (j) return j;
    }
  }
  return null;
}

// U fotky se bere jen číslo přímo na řádku se štítkem a aspoň se 4 číslicemi — okolo bývá
// číslo terminálu, autorizační kód apod., které číslem dokladu nejsou.
function najitCisloUctenky(radky) {
  const stitky = [
    /(faktura|daňový doklad|doklad)[^\n]{0,25}?č\.?\s*[:.]?\s*/i,
    /číslo\s+(dokladu|faktury|účtenky)\s*:?\s*/i,
    /\bdoklad\s*:?\s*/i,
    /transakce\s*:?\s*/i,
    /variabilní\s+symbo\S*\s*:?\s*/i,
  ];
  for (const re of stitky)
    for (const r of radky) {
      if (/termin|autoriz|clerk|\bkarta|zákon/i.test(r.text)) continue;
      const m = r.text.match(re);
      if (!m) continue;
      const c = r.text.slice(m.index + m[0].length).match(/^[^\p{L}\d]{0,3}([A-Z]{0,4}\d[\d/-]{2,20})(?![\d.,])/u);
      if (c && (c[1].match(/\d/g) || []).length >= 4) return c[1].replace(/[/-]+$/, "");
    }
  return null;
}

function najitCisloDokladu(radky, text) {
  const stitky = [
    /číslo faktury\s*:?/i,
    /(faktura|daňový doklad|dobropis)(?:(?!zákon)[^\n]){0,30}?(?<!\p{L})(č\.|č|číslo)(?!\p{L})\s*[:.]?/iu,
    /číslo dokladu\s*:?|ev\.\s*číslo dokladu|evidenční číslo dokladu\s*:?/i,
    /(vs|variabilní symbol)\s*\/\s*číslo dokladu/i,
    /účtenka[^\n]{0,25}?č\.?/i,
    /\bfaktura\s*[-–:]\s*/i,
    /\b(doklad|stvrzenka|paragon)\s*(č\.?)?\s*:?/i,
    /(?<!\p{L})(číslo|č\.)\s*:?$/iu,
  ];
  for (const re of stitky) {
    const v = najitUStitku(radky, re, prevodCislo, { maxPod: 2 });
    if (v) return v;
  }
  const tr = text.match(/transakce\s*:?\s*(\d{4,})/i);
  if (tr) return tr[1];
  return null;
}

function najitUcet(radky, text) {
  const iban = (text.match(/CZ\d{2}(?:\s?\d{4}){5}/) || [])[0];
  const ibanCisty = iban ? iban.replace(/\s/g, "") : null;
  const zIban = ibanCisty
    ? (() => {
        const banka = ibanCisty.slice(4, 8);
        const predcisli = ibanCisty.slice(8, 14).replace(/^0+/, "");
        const cislo = ibanCisty.slice(14).replace(/^0+/, "");
        return { cislo: (predcisli ? predcisli + "-" : "") + cislo, banka };
      })()
    : null;
  const prevodUcet = (s) => {
    const t = String(s);
    const m = t.match(/(?:^|\s|:)((?:\d{1,6}\s?-\s?)?\d{2,10})\s*\/\s*(\d{4})(?!\d)/);
    if (m) return { cislo: m[1].replace(/\s/g, ""), banka: m[2] };
    const m2 = t.match(/^\s*((?:\d{1,6}-)?\d{5,10})\s+(\d{4})\s*$/); // "262984628 0300"
    if (m2) return { cislo: m2[1], banka: m2[2] };
    return null;
  };
  let ucet = najitUStitku(radky, /(číslo účtu|č\.\s*(bankov\.?\s*)?účtu|bankovní účet|bankovní spojení|účet)\s*:?/i, prevodUcet, { maxPod: 1 });
  if (!ucet) {
    for (const r of radky) {
      if (MOJE_JMENO.test(r.text)) continue;
      const u = prevodUcet(r.text);
      if (u && !/\d{1,2}\/\d{4}$/.test(u.cislo + "/" + u.banka) && u.cislo.length >= 4) {
        ucet = u;
        break;
      }
    }
  }
  if (!ucet && zIban) ucet = zIban;
  if (!ucet) return null;
  return { ...ucet, iban: ibanCisty || "" };
}

function najitUhradu(text) {
  if (/dobírk/i.test(text)) return "dobirka";
  if (/kart(ou|a)\b|platební kart|terminál|\bvisa\b|mastercard|maestro|contactless|bezkontakt/i.test(text)) return "kartou";
  if (/hotov/i.test(text)) return "kartou"; // pravidlo MySteel: v hotovosti se neplatí, účtenky jsou kartou
  if (/převod|příkaz|bankovním převodem/i.test(text)) return "prevodem";
  return "";
}

// ---------- DPH a součty ----------

const SAZBY = [21, 12]; // sazby DPH v ČR od 2024

function najitCelkem(radky, jeUctenka) {
  const stitky = [
    /celkem k úhradě|k úhradě|k zaplacení|celkem zaplaceno|zaplaceno celkem|vyfakturováno celkem|celková částka k úhradě/i,
    /cena celkem\s*:|celkem s dph|celkem vč\.?\s*dph|fakturovaná částka celkem/i,
    /\bcelkem\s*(czk|kč)?\s*:?|\bsoučet\b|\bsuma\b|fakt\.?\s*suma|brutto|zaplaceno|částka\s*(czk|kč)?\s*:/i,
  ];
  for (const re of stitky) {
    const kandidati = najitUStitku(radky, re, prevodCastkaPosledni, { jenPrvni: false, maxPod: 1 }) || [];
    const kladne = kandidati.map((k) => k.v).filter((v) => v > 0);
    if (kladne.length) return Math.max(...kladne);
  }
  if (jeUctenka) {
    // účtenka opakuje celkovou částku několikrát (Celkem, VISA, Částka…) — vezme se ta nejčastější
    const pocty = new Map();
    radky.forEach((r) => castkyVTextu(r.text).filter((n) => n > 0).forEach((n) => pocty.set(n, (pocty.get(n) || 0) + 1)));
    const opakovane = [...pocty.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    if (opakovane.length) return opakovane[0][0];
  }
  return null;
}

function najitDph(radky, celkem, text) {
  const pdp = /přenesen\p{L}*\s+daňov\p{L}*\s+povinnost|reverse charge|§\s*92a/iu.test(text);
  if (pdp && celkem) return { pdp: true, dph: [{ sazba: 21, zaklad: zaokr2(celkem), dph: 0 }], zaokrouhleni: 0 };
  // a) dvojice (základ, DPH) na jednom řádku, kde DPH = základ × sazba
  const dvojice = [];
  radky.forEach((r, i) => {
    const c = castkyVTextu(r.text).filter((n) => n > 0);
    for (let a = 0; a < c.length; a++)
      for (let b = 0; b < c.length; b++) {
        if (a === b) continue;
        for (const s of SAZBY) {
          const ocek = (c[a] * s) / 100;
          if (Math.abs(ocek - c[b]) <= Math.max(0.02, ocek * 0.0015) && c[a] >= 1) dvojice.push({ sazba: s, zaklad: c[a], dph: c[b], radek: i });
        }
      }
  });
  if (celkem) {
    const sedi = dvojice.filter((d) => Math.abs(d.zaklad + d.dph - celkem) <= 1.0);
    if (sedi.length) {
      const d = sedi.sort((x, y) => y.radek - x.radek)[0]; // rekapitulace bývá dole
      return { pdp: false, dph: [{ sazba: d.sazba, zaklad: zaokr2(d.zaklad), dph: zaokr2(d.dph) }], zaokrouhleni: zaokr2(celkem - d.zaklad - d.dph) };
    }
    // víc sazeb: dvě dvojice s různou sazbou, které dohromady dají celkem
    for (let a = 0; a < dvojice.length; a++)
      for (let b = a + 1; b < dvojice.length; b++) {
        const x = dvojice[a];
        const y = dvojice[b];
        if (x.sazba !== y.sazba && Math.abs(x.zaklad + x.dph + y.zaklad + y.dph - celkem) <= 1.0)
          return {
            pdp: false,
            dph: [x, y].map((d) => ({ sazba: d.sazba, zaklad: zaokr2(d.zaklad), dph: zaokr2(d.dph) })),
            zaokrouhleni: zaokr2(celkem - x.zaklad - x.dph - y.zaklad - y.dph),
          };
      }
    // b) částka v dokladu, která × (1 + sazba) dá celkem (rekapitulace rozházená po řádcích)
    const vse = [...new Set(castkyVTextu(text).filter((n) => n > 0 && n < celkem))];
    for (const s of SAZBY) {
      const z = vse.find((n) => Math.abs(n * (1 + s / 100) - celkem) <= 1.0);
      if (z !== undefined) {
        const d = zaokr2((z * s) / 100);
        return { pdp: false, dph: [{ sazba: s, zaklad: zaokr2(z), dph: d }], zaokrouhleni: zaokr2(celkem - z - d) };
      }
    }
    // c) v dokladu je jen částka DPH (základ chybí nebo je špatně přečtený): DPH = celkem × 21/121
    for (const s of SAZBY) {
      const ocekDph = (celkem * s) / (100 + s);
      const d = vse.find((n) => Math.abs(n - ocekDph) <= 0.03);
      if (d !== undefined) return { pdp: false, dph: [{ sazba: s, zaklad: zaokr2(celkem - d), dph: zaokr2(d) }], zaokrouhleni: 0 };
    }
    // d) neplátce DPH / bez DPH
    if (/neplátce|není plátce|nejsme plátci/i.test(text)) return { pdp: false, dph: [{ sazba: 0, zaklad: zaokr2(celkem), dph: 0 }], zaokrouhleni: 0, neplatce: true };
    return null;
  }
  if (dvojice.length) {
    const d = dvojice.sort((x, y) => y.zaklad - x.zaklad)[0];
    return { pdp: false, dph: [{ sazba: d.sazba, zaklad: zaokr2(d.zaklad), dph: zaokr2(d.dph) }], zaokrouhleni: 0, celkemDopocteno: zaokr2(d.zaklad + d.dph) };
  }
  return null;
}

// Trojice základ + DPH = celkem, kde DPH odpovídá sazbě. Když je v dokladu, je to prakticky
// jistota — použije se, když se celková částka u štítku přečetla špatně.
function najitTrojici(text) {
  const c = [...new Set(castkyVTextu(text).filter((n) => n >= 5))].sort((a, b) => b - a).slice(0, 80);
  const mnozina = [...new Set(castkyVTextu(text).filter((n) => n > 0))];
  for (const celkem of c)
    for (const zaklad of c) {
      if (zaklad >= celkem) continue;
      const dph = zaokr2(celkem - zaklad);
      if (!mnozina.some((n) => Math.abs(n - dph) < 0.006)) continue;
      const sazba = SAZBY.find((s) => Math.abs((zaklad * s) / 100 - dph) <= 0.02);
      if (sazba) return { celkem, dph: [{ sazba, zaklad: zaokr2(zaklad), dph }] };
    }
  return null;
}

// ---------- položky ----------

const SOUHRN = /celkem|součet|suma\b|(?<!\p{L})základ(?!n\p{L})|(?<!\p{L})dph(?!\p{L})|rekapitul|zaokrouhl|k úhradě|k zaplacení|vyčíslení|zaplaceno|záloh|přeplatek|dph\s*(celkem|czk)|vrátit|vráceno|netto|brutto|\bdaň\b|total/iu;
const HLAVICKOVE = /\bič\b|\bičo\b|\bdič\b|datum|symbol|účet|iban|swift|bic\b|splatnost|telefon|tel\.|e-?mail|www\.|http|objednávk|dodací list|vystavil|strana\s+\d|autoriz|terminál|transakce|karta|visa|pokladna|způsob platby|forma úhrady|platba\s*:/i;
const METADATA = /^(ian|s\.\s?kód|číslo alias|země původu|hmotnost|recyklační|celk\.\s*recykl|příspěvek|sn:|identifikace|kód zboží|ean|art\/ean)/i;
const JEDNOTKA = /^(-?\d+(?:[.,]\d+)?)\s*(ks|kus[ůy]?|m2|m²|m3|m³|bm|mb|m|kg|t|l|sada|sd|bal|hod|h|pár|role|pár)\.?$/i;

export function tokenyRadku(r) {
  const tokeny = [];
  let mnozstvi = null;
  let jednotka = "";
  const textove = [];
  r.bunky.forEach((b) => {
    const t = b.s.trim();
    const mj = t.match(JEDNOTKA);
    if (mj && mnozstvi === null) {
      mnozstvi = parseCastka(mj[1]);
      jednotka = mj[2].toLowerCase().replace("²", "2").replace("³", "3");
      return;
    }
    const cisla = castkyVBunce(t);
    if (cisla.length) cisla.forEach((c) => tokeny.push(c));
    else textove.push(t);
  });
  // množství na začátku textové buňky: "0,60 m3 C20/25 …"
  if (mnozstvi === null) {
    for (const t of textove) {
      const m = t.match(/^(-?\d+(?:[.,]\d+)?)\s*(ks|m2|m3|bm|m|kg|l|sada|bal)\b/i);
      if (m) {
        mnozstvi = parseCastka(m[1]);
        jednotka = m[2].toLowerCase();
        break;
      }
    }
  }
  const penezni = tokeny.filter((t) => t.penezni).map((t) => t.n);
  const popis = textove.join(" ").replace(/\s+/g, " ").trim();
  const sazba = (() => {
    const s = r.bunky.map((b) => b.s).join(" ").match(/\b(21|12|15|10|0)\s*%/);
    if (s) return Number(s[1]);
    const t = tokeny.find((x) => [21, 12].includes(x.n) && !/[.,]\d{2}$/.test(x.s));
    return t ? t.n : null;
  })();
  return { penezni, popis, mnozstvi, jednotka, sazba };
}

function pismen(s) {
  return (String(s).match(/\p{L}/gu) || []).length;
}

export function najitPolozky(radky, zaklad, celkemSDph, sazbaVychozi) {
  const kandidati = [];
  radky.forEach((r, i) => {
    if (SOUHRN.test(r.text) || HLAVICKOVE.test(r.text)) return;
    // řádek jen z čísel (rekapitulace DPH, mezisoučty) položkou není
    if (pismen(r.text.replace(/Kč|CZK|EUR/gi, "")) < 1) return;
    const t = tokenyRadku(r);
    if (!t.penezni.length) return;
    kandidati.push({ i, ...t });
  });
  if (!kandidati.length || !zaklad) return null;
  // řádky položek mají v tabulce podobný počet částek — odlehlé (poznámky, rekapitulace) pryč
  const pocty = {};
  kandidati.forEach((k) => (pocty[k.penezni.length] = (pocty[k.penezni.length] || 0) + 1));
  const nejcastejsi = Number(Object.keys(pocty).sort((a, b) => pocty[b] - pocty[a] || b - a)[0]);
  const varianty = [
    kandidati.filter((k) => k.penezni.length === nejcastejsi),
    kandidati.filter((k) => k.penezni.length >= nejcastejsi - 1 && k.penezni.length >= 1),
    kandidati,
  ];
  const tolerance = (n) => Math.max(0.05, 0.011 * n);
  // nejdřív sloupec, jehož součet = základ (bez DPH), pak sloupec = celkem s DPH
  for (const cil of ["zaklad", "sdph"]) {
   for (const seznam of varianty) {
    if (!seznam.length) continue;
    const maxK = Math.max(...seznam.map((k) => k.penezni.length));
    {
      const hledany = cil === "zaklad" ? zaklad : celkemSDph;
      if (!hledany) continue;
      for (let k = 1; k <= maxK; k++) {
        const hodnoty = seznam.map((x) => (x.penezni.length >= k ? x.penezni[x.penezni.length - k] : null));
        if (hodnoty.some((h) => h === null)) continue;
        const soucet = hodnoty.reduce((s, h) => s + h, 0);
        if (Math.abs(soucet - hledany) > tolerance(seznam.length)) continue;
        const polozky = seznam.map((x, idx) => {
          const sazba = x.sazba ?? sazbaVychozi ?? 21;
          const bez = cil === "zaklad" ? hodnoty[idx] : hodnoty[idx] / (1 + sazba / 100);
          return { radek: x.i, popis: x.popis, mnozstvi: x.mnozstvi, jednotka: x.jednotka, bezDph: zaokr2(bez), sazba };
        });
        // dorovnat haléře, ať součet přesně sedí se základem
        const rozdil = zaokr2(zaklad - polozky.reduce((s, p) => s + p.bezDph, 0));
        if (rozdil && polozky.length) {
          const nejvetsi = polozky.reduce((a, b) => (Math.abs(b.bezDph) > Math.abs(a.bezDph) ? b : a));
          nejvetsi.bezDph = zaokr2(nejvetsi.bezDph + rozdil);
        }
        return polozky.filter((p) => p.bezDph !== 0);
      }
    }
   }
  }
  return null;
}

// Popis položky — když je na řádku s cenami málo textu, vezme se z řádků pod ním.
function doplnitPopisy(polozky, radky) {
  const radkyPolozek = new Set(polozky.map((p) => p.radek));
  polozky.forEach((p) => {
    const dalsi = [];
    for (let i = p.radek + 1; i < radky.length && dalsi.length < 3; i++) {
      if (radkyPolozek.has(i)) break;
      const t = radky[i].text;
      if (SOUHRN.test(t) || HLAVICKOVE.test(t) || METADATA.test(t.trim()) || castkyVTextu(t).length) break;
      if (pismen(t) < 3) break;
      dalsi.push(t.replace(/\s{2,}/g, " ").trim());
    }
    const vlastni = String(p.popis || "").replace(/^[\d\s.:/-]+(?=\p{L})/u, "").trim();
    if (pismen(vlastni) < 4 && dalsi.length) p.popis = dalsi.join(" ");
    else if (dalsi.length && pismen(vlastni) < 25) p.popis = [vlastni, ...dalsi].join(" ");
    else p.popis = vlastni || p.popis;
    p.popis = p.popis.replace(/\s+/g, " ").replace(/^[-–:\s]+/, "").replace(/\s\d{1,2}\s[A-Z]{2,3}$/, "").slice(0, 200) || "(bez popisu)";
    delete p.radek;
  });
  return polozky;
}

// ---------- hlavní funkce ----------

export function vytezitZRadku(radky, { jeUctenka = false, zFotky = jeUctenka, cisloZakazkyZeSlozky = null } = {}) {
  const text = radky.map((r) => r.text).join("\n");
  const varovani = [];

  const ico = najitIco(radky, text);
  const dic = najitDic(text, ico);
  const dodavatel = najitDodavatele(radky, ico, zFotky);
  let cislo = zFotky && jeUctenka ? najitCisloUctenky(radky) : najitCisloDokladu(radky, text);
  const vs = najitUStitku(radky, zFotky ? /variabilní symbol?|var\.\s*symbol/i : /variabilní symbol|var\.\s*symbol|\bv\.?\s?s\.?(?=\s|:|$)/i, zFotky ? (s) => { const v = prevodVs(s); return v && v.length >= 4 ? v : null; } : prevodVs);

  let datum = najitUStitku(radky, /datum vystavení|den vyst|vystaveno|datum fakturace|\bfakturace\b|datum dokladu|datum vyst|datum a čas|datum prodeje|den prodeje/i, prevodDatum);
  let duzp = najitUStitku(radky, /\bDUZP\b|uskutečn|zdaniteln|zdaň\.?\s*pln/i, prevodDatum);
  let splatnost = najitUStitku(radky, /splatnost|splatné|platba do/i, prevodDatum);
  // rozpoznaná fotka může přečíst rok špatně (2026 -> 2020) — datum daleko od dneška se nahradí
  // jiným datem z dokladu, které dává smysl, a jinak se na něj upozorní
  const dnes = new Date();
  const rozumne = (d) => {
    if (!d) return false;
    const t = new Date(d + "T12:00:00");
    return t > new Date(dnes.getTime() - 500 * 864e5) && t < new Date(dnes.getTime() + 120 * 864e5);
  };
  const vsechnaData = najitVsechnaData(text).filter(rozumne);
  if (datum && !rozumne(datum)) datum = null;
  if (duzp && !rozumne(duzp)) duzp = null;
  if (splatnost && !rozumne(splatnost)) splatnost = null;
  if (!datum) datum = duzp || vsechnaData[0] || null;
  if (!duzp) duzp = datum;
  if (!splatnost) splatnost = jeUctenka ? datum : vsechnaData.filter((d) => d >= (datum || "")).sort().pop() || datum;

  let celkemSDph = najitCelkem(radky, jeUctenka);
  let dphInfo = najitDph(radky, celkemSDph, text);
  const trojice = zFotky && !dphInfo?.pdp ? najitTrojici(text) : null;
  if (trojice) {
    celkemSDph = trojice.celkem;
    dphInfo = { pdp: false, dph: trojice.dph, zaokrouhleni: 0 };
  }
  if (!celkemSDph && dphInfo?.celkemDopocteno) celkemSDph = dphInfo.celkemDopocteno;
  const dph = dphInfo?.dph || [];
  const zaklad = dph.length ? zaokr2(dph.reduce((s, d) => s + d.zaklad, 0)) : null;
  const rezim = dphInfo?.pdp ? "pdp" : "bezny";

  const ucet = jeUctenka ? null : najitUcet(radky, text);
  let uhrada = najitUhradu(text);
  if (!uhrada) uhrada = jeUctenka ? "kartou" : ucet ? "prevodem" : "";

  let polozky = zaklad ? najitPolozky(radky, zaklad, celkemSDph, dph[0]?.sazba) : null;
  if (polozky && polozky.length) polozky = doplnitPopisy(polozky, radky);
  else {
    if (zaklad) varovani.push("Položky se nepodařilo spolehlivě rozpoznat — je tam jedna souhrnná položka, rozepiš ji případně ručně.");
    polozky = zaklad ? [{ popis: jeUctenka ? "Nákup dle účtenky" : `Dle dokladu ${cislo || ""}`.trim(), mnozstvi: null, jednotka: "", bezDph: zaklad, sazba: dph[0]?.sazba ?? 21 }] : [];
  }

  if (!cislo && vs) cislo = vs;
  if (!cislo && jeUctenka && datum) cislo = `účtenka ${datum}${celkemSDph ? " " + celkemSDph : ""}`;

  // číslo zakázky na dokladu („dle Vaší objednávky: Z-2026-0010-7“) nebo ze složky na Disku
  const zakazkyVTextu = [...new Set((text.match(/\bZ-\d{4}-\d{3,4}(?:-\d+)?\b/gi) || []).map((z) => z.toUpperCase()))];
  const cisloZakazky = cisloZakazkyZeSlozky || (zakazkyVTextu.length === 1 ? zakazkyVTextu[0] : null);

  if (zFotky && !trojice && celkemSDph) varovani.push("Částky z fotky se nepodařilo ověřit výpočtem — porovnej je s dokladem.");
  if (/^účtenka /.test(cislo)) varovani.push("Číslo dokladu se nepodařilo přečíst, je tam náhradní — doplň ho podle dokladu.");
  if (zFotky && !dodavatel && !ico) varovani.push("Dodavatele doplň podle dokladu.");
  if (!ico) varovani.push("Nenašel jsem IČO dodavatele.");
  if (!cislo) varovani.push("Nenašel jsem číslo dokladu.");
  if (!datum) varovani.push("Nenašel jsem datum vystavení.");
  if (!celkemSDph) varovani.push("Nenašel jsem celkovou částku.");
  if (celkemSDph && !dph.length) varovani.push("Nepodařilo se ověřit DPH (základ × sazba neodpovídá celkové částce) — zkontroluj částky.");
  if (/odběratel/i.test(text) && !MOJE_JMENO.test(text) && !text.includes(MOJE_ICO)) varovani.push("Na dokladu chybí MySteel jako odběratel — zkontroluj, na koho je vystavený.");

  return {
    zdrojVytezeni: jeUctenka ? "ocr" : "pdf",
    dodavatel: dodavatel || "",
    ico: ico || "",
    dic: dic || "",
    cislo: cislo || "",
    vs: vs || "",
    datum,
    duzp,
    splatnost,
    mena: /\bEUR\b|€/.test(text) && !/CZK|Kč/.test(text) ? "EUR" : "CZK",
    celkemBezDph: zaklad,
    celkemSDph: celkemSDph ? zaokr2(celkemSDph) : null,
    zaokrouhleni: dphInfo?.zaokrouhleni || 0,
    dph,
    rezim,
    uhrada,
    ucet,
    polozky,
    cisloZakazky,
    varovani,
    overeno: Boolean(trojice),
    text,
  };
}
