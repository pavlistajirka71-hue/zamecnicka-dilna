// Faktury přijaté vytěžené Claudem (přes Google Disk) — čistá logika bez UI a databáze.
//
// Tok: Claude přečte faktury ve složce "Faktury přijaté – ke zpracování" a uloží tam
// soubor *.json (formát viz normalizovatFakturuZJson). Aplikace ho tlačítkem "Načíst
// z Disku" převezme do tabulky faktury_prijate. Uživatel u každé položky zvolí
// zakázku (případně víc zakázek = rozpočítat) nebo "Nepřiřazovat" a potvrdí zápis.
// Náklady do zakázek zapisuje až aplikace, Claude do databáze nesahá.
import { uid, todayISO, rozpocitatNaklad } from "./theme";

const zaokr = (n) => Math.round((Number(n) || 0) * 100) / 100;

function cislo(v) {
  if (typeof v === "number") return v;
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(String(v).replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export function idFaktury(f) {
  const kdo = String(f.ico || f.dodavatel || "neznamy").trim().toLowerCase().replace(/\s+/g, "-");
  const c = String(f.cislo || "").trim().toLowerCase().replace(/\s+/g, "");
  return `${kdo}|${c}`;
}

export function najitZakazkuPodleCisla(orders, c) {
  if (!c) return null;
  const hledane = String(c).trim().toUpperCase();
  return (orders || []).find((o) => String(o.cislo || "").trim().toUpperCase() === hledane) || null;
}

// Převede fakturu z JSON souboru od Clauda na řádek tabulky faktury_prijate.
// Návrh přiřazení (čísla zakázek) se tady převede na id zakázek — když některou
// zakázku aplikace nezná, položka zůstane nerozhodnutá a uživatel ji roztřídí sám.
export function normalizovatFakturuZJson(f, orders, zdrojSoubor = null) {
  const polozky = (Array.isArray(f.polozky) ? f.polozky : []).map((p) => {
    const navrh = p.navrh && typeof p.navrh === "object" ? p.navrh : { typ: "nevim" };
    let prirazeni = { typ: null, zakazkaIds: [] };
    if (navrh.typ === "neprirazovat") prirazeni = { typ: "neprirazovat", zakazkaIds: [] };
    if (navrh.typ === "zakazky" && Array.isArray(navrh.zakazky) && navrh.zakazky.length) {
      const nalezene = navrh.zakazky.map((c) => najitZakazkuPodleCisla(orders, c));
      if (nalezene.every(Boolean)) prirazeni = { typ: "zakazky", zakazkaIds: nalezene.map((o) => o.id) };
    }
    return {
      popis: String(p.popis || "").trim() || "(bez popisu)",
      mnozstvi: p.mnozstvi === undefined || p.mnozstvi === null || p.mnozstvi === "" ? null : cislo(p.mnozstvi),
      jednotka: p.jednotka || "",
      bezDph: zaokr(cislo(p.bezDph)),
      sDph: p.sDph === undefined ? null : zaokr(cislo(p.sDph)),
      navrh: { typ: navrh.typ || "nevim", zakazky: Array.isArray(navrh.zakazky) ? navrh.zakazky : [], duvod: navrh.duvod || "" },
      prirazeni,
      zapsano: null,
    };
  });
  const radek = {
    id: idFaktury(f),
    dodavatel: String(f.dodavatel || "").trim() || "(dodavatel neznámý)",
    ico: f.ico ? String(f.ico).trim() : null,
    cislo: String(f.cislo || "").trim(),
    datum: /^\d{4}-\d{2}-\d{2}$/.test(f.datum || "") ? f.datum : null,
    splatnost: /^\d{4}-\d{2}-\d{2}$/.test(f.splatnost || "") ? f.splatnost : null,
    mena: f.mena || "CZK",
    celkem_bez_dph: zaokr(f.celkemBezDph !== undefined ? cislo(f.celkemBezDph) : polozky.reduce((s, p) => s + p.bezDph, 0)),
    celkem_s_dph: f.celkemSDph === undefined ? null : zaokr(cislo(f.celkemSDph)),
    polozky,
    soubory: Array.isArray(f.soubory) ? f.soubory.filter((s) => s && s.driveId).map((s) => ({ nazev: s.nazev || "", driveId: s.driveId })) : [],
    poznamka: f.poznamka || "",
    zdroj_soubor: zdrojSoubor,
  };
  radek.stav = stavFaktury(radek);
  return radek;
}

export function jePolozkaVyresena(p) {
  return !!p.zapsano || p.prirazeni?.typ === "neprirazovat";
}

export function stavFaktury(f) {
  const polozky = f.polozky || [];
  return polozky.length > 0 && polozky.every(jePolozkaVyresena) ? "zpracovano" : "ke_zpracovani";
}

// Položky, které jdou teď zapsat: mají vybranou aspoň jednu zakázku a ještě nejsou zapsané.
export function polozkyKZapisu(f) {
  return (f.polozky || []).map((p, i) => ({ p, i })).filter(({ p }) => !p.zapsano && p.prirazeni?.typ === "zakazky" && p.prirazeni.zakazkaIds?.length);
}

export function odkazNaDoklad(f) {
  const pdf = (f.soubory || []).find((s) => /\.pdf$/i.test(s.nazev || "")) || (f.soubory || [])[0];
  return pdf ? `https://drive.google.com/file/d/${pdf.driveId}/view` : null;
}

// Indexy položek faktury, které už v nějaké zakázce jako náklad jsou — pojistka proti
// dvojímu zápisu (např. když se po zápisu nákladů nepovedlo uložit stav faktury).
export function uzZapsanePolozkyVZakazkach(fakturaId, orders) {
  const vysledek = new Set();
  (orders || []).forEach((o) =>
    (o.naklady || []).forEach((n) => {
      if (n.fakturaId === fakturaId && Array.isArray(n.fakturaPolozky)) n.fakturaPolozky.forEach((i) => vysledek.add(i));
    })
  );
  return vysledek;
}

function zkratitPopis(polozky) {
  const nazvy = polozky.map((p) => p.popis);
  let text = nazvy.join(", ");
  if (text.length > 110) text = text.slice(0, 107).replace(/,?\s*[^,]*$/, "") + " …";
  return text;
}

// Sestaví náklady k zápisu. Položky jedné faktury se v každé zakázce SEČTOU do
// jednoho nákladu (ať Vyhodnocení není zaplavené dvaceti řádky jedné faktury) —
// díky tomu se správně odečtou i záporné položky (vratky, dobropisové řádky).
// Položka rozdělená mezi víc zakázek se rozpočítá podle ceny zakázek (rozpocitatNaklad).
// Vrací { zapisy: [{order, naklad}], novePolozky, varovani: [text] }.
export function sestavitZapisFaktury(f, orders, { dnes = todayISO(), novyId = uid } = {}) {
  const varovani = [];
  const uzVZakazkach = uzZapsanePolozkyVZakazkach(f.id, orders);
  const novePolozky = (f.polozky || []).map((p) => ({ ...p }));
  const podleZakazky = new Map(); // orderId -> { order, castka, indexy:Set, polozky:[] }

  const bezPodilu = new Set(); // "index položky|id zakázky" s nulovým podílem
  polozkyKZapisu({ polozky: novePolozky }).forEach(({ p, i }) => {
    if (uzVZakazkach.has(i)) {
      novePolozky[i] = { ...p, zapsano: { kdy: dnes, poznamka: "už byla v zakázce" } };
      return;
    }
    const zakazky = p.prirazeni.zakazkaIds.map((id) => orders.find((o) => o.id === id)).filter(Boolean);
    if (zakazky.length !== p.prirazeni.zakazkaIds.length) {
      varovani.push(`Položka „${p.popis}“: některá vybraná zakázka už neexistuje — vyber ji znovu.`);
      return;
    }
    rozpocitatNaklad(zakazky, p.bezDph).forEach(({ order, castka }) => {
      // Zakázka bez vyplněné ceny má při poměrném rozdělení podíl 0 Kč — nemá se co zapsat.
      if (castka === 0 && zakazky.length > 1) {
        bezPodilu.add(`${i}|${order.id}`);
        varovani.push(`Zakázka ${order.cislo} nemá vyplněnou cenu, z položky „${p.popis}“ na ni nic nepřipadlo.`);
        return;
      }
      if (!podleZakazky.has(order.id)) podleZakazky.set(order.id, { order, castka: 0, indexy: new Set(), polozky: [] });
      const s = podleZakazky.get(order.id);
      s.castka += castka;
      s.indexy.add(i);
      if (!s.polozky.includes(p)) s.polozky.push(p);
    });
  });

  // Zakázka, které by vyšel nulový nebo záporný součet (např. jen vratka), se nezapíše —
  // náklad zakázky musí být kladný. Její položky zůstanou nezapsané, ať je jde přeřadit.
  const platne = [];
  podleZakazky.forEach((s) => {
    s.castka = zaokr(s.castka);
    if (s.castka <= 0) {
      varovani.push(`Zakázka ${s.order.cislo}: součet vybraných položek je ${s.castka} Kč — nezapíše se. Přiřaď k ní i kladné položky, nebo vratku přeřaď jinam.`);
      return;
    }
    platne.push(s);
  });

  const rozpocetId = platne.length > 1 ? novyId() : null;
  const zapisy = platne.map((s) => ({
    order: s.order,
    naklad: {
      id: novyId(),
      popis: `Faktura ${f.cislo} — ${f.dodavatel}: ${zkratitPopis(s.polozky)}`,
      castka: s.castka,
      datum: f.datum || dnes,
      zdroj: "faktura",
      fakturaId: f.id,
      fakturaPolozky: Array.from(s.indexy).sort((a, b) => a - b),
      ...(odkazNaDoklad(f) ? { odkaz: odkazNaDoklad(f) } : {}),
      ...(rozpocetId ? { rozpocetId } : {}),
    },
  }));

  // Položka je zapsaná, jen když se zapsaly VŠECHNY její zakázky.
  const zapsaneZakazky = new Set(platne.map((s) => s.order.id));
  novePolozky.forEach((p, i) => {
    if (p.zapsano || p.prirazeni?.typ !== "zakazky" || !p.prirazeni.zakazkaIds?.length) return;
    if (p.prirazeni.zakazkaIds.every((id) => zapsaneZakazky.has(id) || bezPodilu.has(`${i}|${id}`)) && platne.some((s) => s.indexy.has(i))) {
      novePolozky[i] = {
        ...p,
        zapsano: {
          kdy: dnes,
          zakazky: p.prirazeni.zakazkaIds,
          nakladIds: zapisy.filter((z) => z.naklad.fakturaPolozky.includes(i)).map((z) => z.naklad.id),
        },
      };
    }
  });

  return { zapisy, novePolozky, varovani };
}
