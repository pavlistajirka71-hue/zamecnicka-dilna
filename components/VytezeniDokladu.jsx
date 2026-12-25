"use client";
// Vytěžení dokladů (PDF, ISDOC, fotky účtenek) přímo v aplikaci — zdarma, bez cizích služeb.
// Postup: seznam nových dokladů ve složce faktur na Disku -> vytěžení v prohlížeči ->
// kontrola a oprava každého dokladu -> uložení do přehledu faktur (stejně jako „Načíst
// z Disku“). Do zakázek se nic nezapisuje — to se dělá až v přehledu jako dosud.
import { useEffect, useMemo, useRef, useState } from "react";
import { ScanText, ExternalLink, Plus, Trash2, Merge, SkipForward, FolderInput, AlertTriangle, Check } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { C, FONTS, fmtCislo } from "@/lib/theme";
import { normalizovatFakturuZJson, idFaktury } from "@/lib/fakturyPrijate";
import { naFakturuProAplikaci, zkontrolovat } from "@/lib/vytezovani";
import { zaokr2 } from "@/lib/vytezovani/cisla";
import { Button, Select, TextInput } from "./ui";

async function hlavickyAuth() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return { Authorization: token ? `Bearer ${token}` : "" };
}

const kc = (n) => `${fmtCislo(Number(n) || 0, 2, 2)} Kč`;
const ZDROJ = { isdoc: "ISDOC (přesná data)", "isdoc-v-pdf": "ISDOC vložený v PDF (přesná data)", pdf: "text z PDF", ocr: "rozpoznaný text z fotky / skenu" };
const lbl = { fontSize: 12, color: C.inkSoft, marginBottom: 3, display: "block" };

async function aresNazev(ico, hlavicky) {
  if (!/^\d{8}$/.test(String(ico || ""))) return null;
  try {
    const res = await fetch(`/api/ares?ico=${ico}`, { headers: hlavicky });
    if (!res.ok) return null;
    const d = await res.json();
    return d?.nazev || null;
  } catch {
    return null;
  }
}

export default function VytezeniDokladu({ orders, faktury, onKonec }) {
  const [faze, setFaze] = useState("nacitam"); // nacitam | seznam | vytezuji | kontrola
  const [doklady, setDoklady] = useState([]);
  const [vybrane, setVybrane] = useState(new Set());
  const [chyba, setChyba] = useState("");
  const [prubeh, setPrubeh] = useState({ i: 0, n: 0, text: "" });
  const [vysledky, setVysledky] = useState([]); // [{ doklad, faktura, chyba }]
  const [index, setIndex] = useState(0);
  const [souhrn, setSouhrn] = useState({ ulozeno: 0, pripojeno: 0, preskoceno: 0, presunuto: 0 });
  const [pridane, setPridane] = useState([]); // faktury uložené v tomhle kole (PDF + ISDOC jedné faktury se spojí)
  const zrusit = useRef(false);

  // soubory, které už u nějaké faktury v přehledu jsou (vytěžil je Claude nebo aplikace dřív)
  const znameSoubory = useMemo(() => new Set((faktury || []).flatMap((f) => (f.soubory || []).map((s) => s.driveId))), [faktury]);

  useEffect(() => {
    zrusit.current = false;
    (async () => {
      try {
        const res = await fetch("/api/faktury-prijate/doklady", { headers: await hlavickyAuth() });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "Načtení seznamu se nepovedlo.");
        if (!data.slozkaNalezena) throw new Error("Na Disku chybí složka „Faktury přijaté – ke zpracování“.");
        const nove = data.doklady.filter((d) => !znameSoubory.has(d.driveId));
        setDoklady(nove);
        setVybrane(new Set(nove.map((d) => d.driveId)));
        setFaze("seznam");
      } catch (e) {
        setChyba(e.message);
        setFaze("seznam");
      }
    })();
    return () => {
      zrusit.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen jednou při otevření
  }, []);

  const vytezit = async () => {
    const vybraneDoklady = doklady.filter((d) => vybrane.has(d.driveId));
    if (!vybraneDoklady.length) return;
    setFaze("vytezuji");
    setChyba("");
    const { stahnoutDoklad, vytezitDoklad, ukoncitOcr } = await import("@/lib/vytezovani/prohlizec");
    const hlavicky = await hlavickyAuth();
    const vysl = [];
    for (let i = 0; i < vybraneDoklady.length; i++) {
      if (zrusit.current) break;
      const d = vybraneDoklady[i];
      const nastav = (text) => setPrubeh({ i: i + 1, n: vybraneDoklady.length, text: `${d.nazev}: ${text}` });
      try {
        nastav("stahuji z Disku…");
        const bytes = await stahnoutDoklad(d.driveId, hlavicky, (p) => p !== null && nastav(`stahuji z Disku… ${Math.round(p * 100)} %`));
        const v = await vytezitDoklad(bytes, { nazev: d.nazev, mime: d.mime, cisloZakazkyZeSlozky: d.cisloZakazky, onStav: nastav });
        if (v.ico && v.zdrojVytezeni !== "isdoc" && v.zdrojVytezeni !== "isdoc-v-pdf") {
          nastav("ověřuji dodavatele v ARES…");
          const nazev = await aresNazev(v.ico, hlavicky);
          if (nazev) v.dodavatel = nazev;
        }
        vysl.push({ doklad: d, faktura: naFakturuProAplikaci(v, { soubory: [{ nazev: d.nazev, driveId: d.driveId }], cisloZakazky: d.cisloZakazky }), zdroj: v.zdrojVytezeni });
      } catch (e) {
        console.error(d.nazev, e);
        vysl.push({ doklad: d, faktura: null, chyba: e.message || "Vytěžení se nepovedlo." });
      }
    }
    ukoncitOcr();
    if (zrusit.current) return; // okno se mezitím zavřelo
    setVysledky(vysl);
    setIndex(0);
    setFaze("kontrola");
  };

  const dalsi = (zmena, radek) => {
    setSouhrn((s) => ({ ...s, [zmena]: s[zmena] + 1 }));
    if (radek) setPridane((p) => [...p.filter((x) => x.id !== radek.id), radek]);
    if (index + 1 < vysledky.length) setIndex(index + 1);
    else setFaze("hotovo");
  };

  useEffect(() => {
    if (faze !== "hotovo") return;
    const casti = [];
    if (souhrn.ulozeno) casti.push(`uloženo ${souhrn.ulozeno}`);
    if (souhrn.pripojeno) casti.push(`připojeno k existující faktuře ${souhrn.pripojeno}`);
    if (souhrn.presunuto) casti.push(`přesunuto do Zpracované ${souhrn.presunuto}`);
    if (souhrn.preskoceno) casti.push(`přeskočeno ${souhrn.preskoceno}`);
    onKonec({ typ: "ok", text: `Vytěžení hotové — ${casti.join(", ") || "nic se neuložilo"}.` }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jen při dokončení
  }, [faze]);

  if (faze === "nacitam") return <div style={{ fontSize: 13, color: C.inkSoft }}>Hledám nové doklady na Disku…</div>;

  if (faze === "seznam") {
    return (
      <div>
        <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10, lineHeight: 1.45 }}>
          Aplikace přečte doklady sama: ISDOC a PDF z e-mailu přesně, fotky účtenek a skeny rozpoznáním textu (zabere pár vteřin na fotku). Každý doklad pak zkontroluješ, než se uloží.
        </div>
        {chyba && <Hlaska typ="chyba">{chyba}</Hlaska>}
        {!chyba && doklady.length === 0 && <Hlaska typ="ok">Ve složce faktur není žádný nový doklad — všechny už v přehledu jsou.</Hlaska>}
        {doklady.length > 0 && (
          <div style={{ border: `1px solid ${C.line}`, borderRadius: 8, marginBottom: 12, maxHeight: 360, overflowY: "auto" }}>
            <label style={{ display: "flex", gap: 8, padding: "8px 12px", borderBottom: `1px solid ${C.line}`, fontSize: 13, cursor: "pointer", background: C.paper }}>
              <input
                type="checkbox"
                checked={vybrane.size === doklady.length}
                onChange={(e) => setVybrane(e.target.checked ? new Set(doklady.map((d) => d.driveId)) : new Set())}
              />
              Vybrat vše ({doklady.length})
            </label>
            {doklady.map((d) => (
              <label key={d.driveId} style={{ display: "flex", gap: 8, padding: "8px 12px", borderBottom: `1px solid ${C.line}`, fontSize: 14, cursor: "pointer", alignItems: "flex-start" }}>
                <input
                  type="checkbox"
                  checked={vybrane.has(d.driveId)}
                  onChange={(e) => {
                    const n = new Set(vybrane);
                    e.target.checked ? n.add(d.driveId) : n.delete(d.driveId);
                    setVybrane(n);
                  }}
                  style={{ marginTop: 3 }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ wordBreak: "break-word" }}>{d.nazev}</span>
                  <span style={{ display: "block", fontSize: 12, color: C.inkSoft }}>
                    {d.slozka ? `složka ${d.slozka}` : "hlavní složka"} · {d.vytvoreno ? new Date(d.vytvoreno).toLocaleDateString("cs-CZ") : ""}
                  </span>
                </span>
              </label>
            ))}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {doklady.length > 0 && (
            <Button variant="primary" type="button" disabled={!vybrane.size} onClick={vytezit}>
              <ScanText size={15} /> Vytěžit vybrané ({vybrane.size})
            </Button>
          )}
          <Button variant="ghost" type="button" onClick={() => onKonec(null, false)}>
            Zpět
          </Button>
        </div>
      </div>
    );
  }

  if (faze === "vytezuji") {
    return (
      <div>
        <div style={{ fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 13, marginBottom: 8 }}>
          Vytěžuji {prubeh.i} / {prubeh.n}
        </div>
        <div style={{ height: 6, background: C.line, borderRadius: 3, overflow: "hidden", marginBottom: 8 }}>
          <div style={{ height: "100%", width: `${prubeh.n ? ((prubeh.i - 1) / prubeh.n) * 100 : 0}%`, background: C.steel, transition: "width .3s" }} />
        </div>
        <div style={{ fontSize: 13, color: C.inkSoft, wordBreak: "break-word" }}>{prubeh.text}</div>
        <div style={{ fontSize: 12, color: C.inkSoft, marginTop: 10 }}>Nech okno otevřené. Poprvé se stahují česká data pro rozpoznávání textu (cca 2 MB).</div>
      </div>
    );
  }

  if (faze === "kontrola") {
    const v = vysledky[index];
    return (
      <KontrolaDokladu
        key={v.doklad.driveId}
        vysledek={v}
        poradi={`${index + 1} / ${vysledky.length}`}
        orders={orders}
        faktury={[...(faktury || []).filter((x) => !pridane.some((p) => p.id === x.id)), ...pridane]}
        onDalsi={dalsi}
      />
    );
  }
  return <div style={{ fontSize: 13, color: C.inkSoft }}>Ukládám…</div>;
}

function Hlaska({ typ, children }) {
  return (
    <div
      style={{
        fontSize: 13,
        padding: "10px 12px",
        borderRadius: 8,
        marginBottom: 12,
        border: `1px solid ${typ === "ok" ? C.moss : typ === "pozor" ? C.brass : C.danger}`,
        color: typ === "chyba" ? C.danger : C.ink,
        lineHeight: 1.45,
      }}
    >
      {children}
    </div>
  );
}

function KontrolaDokladu({ vysledek, poradi, orders, faktury, onDalsi }) {
  const { doklad, chyba: chybaVytezeni } = vysledek;
  const vychozi = vysledek.faktura || naFakturuProAplikaci({ polozky: [] }, { soubory: [{ nazev: doklad.nazev, driveId: doklad.driveId }], cisloZakazky: doklad.cisloZakazky });
  const [f, setF] = useState(vychozi);
  const [pracuji, setPracuji] = useState(false);
  const [hlaska, setHlaska] = useState(null);

  const zakazkyNabidka = useMemo(
    () =>
      (orders || [])
        .filter((o) => !["hotovo", "fakturovano", "neuspesnaNabidka"].includes(o.stav))
        .sort((a, b) => String(b.cislo || "").localeCompare(String(a.cislo || ""), "cs", { numeric: true })),
    [orders]
  );
  const zakazkaVsech = (() => {
    const z = f.polozky.map((p) => (p.navrh?.typ === "zakazky" ? p.navrh.zakazky?.[0] : "")).filter((x) => x !== undefined);
    return z.length && z.every((x) => x === z[0]) ? z[0] : "";
  })();

  const kontrola = zkontrolovat(f);
  const soucet = zaokr2(f.polozky.reduce((s, p) => s + (Number(p.bezDph) || 0), 0));
  const rozdil = zaokr2((Number(f.celkemBezDph) || 0) - soucet);
  const existujici = (faktury || []).find((x) => x.id === idFaktury(f));

  const zmenit = (pole, hodnota) => setF((x) => ({ ...x, [pole]: hodnota }));
  const zmenitPolozku = (i, pole, hodnota) => setF((x) => ({ ...x, polozky: x.polozky.map((p, j) => (j === i ? { ...p, [pole]: hodnota } : p)) }));
  const nastavitZakazku = (cislo) =>
    setF((x) => ({
      ...x,
      polozky: x.polozky.map((p) => ({ ...p, navrh: cislo ? { typ: "zakazky", zakazky: [cislo], duvod: "Vybráno při kontrole vytěžení" } : { typ: "nevim", duvod: "" } })),
    }));

  const ulozit = async () => {
    if (kontrola.chyby.length) return;
    setPracuji(true);
    setHlaska(null);
    try {
      const cista = {
        ...f,
        celkemBezDph: Number(f.celkemBezDph),
        celkemSDph: f.celkemSDph === "" || f.celkemSDph === null ? undefined : Number(f.celkemSDph),
        polozky: f.polozky.map((p) => ({ ...p, bezDph: Number(p.bezDph) || 0, mnozstvi: p.mnozstvi === "" ? null : p.mnozstvi })),
      };
      const radek = normalizovatFakturuZJson(cista, orders, "vytěženo v aplikaci");
      if (existujici) {
        // stejná faktura už v přehledu je (třeba PDF i ISDOC od jedné faktury) — jen se připojí soubor
        const soubory = [...(existujici.soubory || [])];
        radek.soubory.forEach((s) => {
          if (!soubory.some((x) => x.driveId === s.driveId)) soubory.push(s);
        });
        const { error } = await supabase.from("faktury_prijate").update({ soubory }).eq("id", existujici.id);
        if (error) throw new Error(error.message);
        onDalsi("pripojeno", { ...existujici, soubory });
      } else {
        // ignoreDuplicates: existující fakturu aplikace nikdy nepřepíše
        const { error } = await supabase.from("faktury_prijate").upsert([radek], { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
        onDalsi("ulozeno", radek);
      }
    } catch (e) {
      setHlaska({ typ: "chyba", text: `Uložení se nepovedlo: ${e.message}` });
    }
    setPracuji(false);
  };

  const presunoutDoZpracovanych = async () => {
    setPracuji(true);
    try {
      const res = await fetch("/api/faktury-prijate/zpracovane", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await hlavickyAuth()) },
        body: JSON.stringify({ fileIds: [doklad.driveId] }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Přesun se nepovedl.");
      onDalsi("presunuto");
    } catch (e) {
      setHlaska({ typ: "chyba", text: e.message });
    }
    setPracuji(false);
  };

  const pole = (nazev, klic, props = {}) => (
    <div style={{ minWidth: 0 }}>
      <label style={lbl}>{nazev}</label>
      <TextInput value={f[klic] ?? ""} onChange={(e) => zmenit(klic, e.target.value)} style={{ fontSize: 15, padding: "8px 9px" }} {...props} />
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <div style={{ fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 13 }}>Kontrola dokladu {poradi}</div>
        <a href={`https://drive.google.com/file/d/${doklad.driveId}/view`} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: C.steel, display: "inline-flex", gap: 4, alignItems: "center" }}>
          <ExternalLink size={13} /> {doklad.nazev}
        </a>
      </div>
      <div style={{ fontSize: 12, color: C.inkSoft, marginBottom: 10 }}>
        {vysledek.zdroj ? `Vytěženo: ${ZDROJ[vysledek.zdroj] || vysledek.zdroj}` : ""}
        {doklad.slozka ? ` · ze složky ${doklad.slozka}` : ""}
      </div>

      {chybaVytezeni && <Hlaska typ="chyba">Doklad se nepodařilo přečíst: {chybaVytezeni} Údaje můžeš vyplnit ručně, nebo doklad přeskočit.</Hlaska>}
      {(f.varovani || []).length > 0 && (
        <Hlaska typ="pozor">
          <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
          {f.varovani.join(" ")}
        </Hlaska>
      )}
      {existujici && (
        <Hlaska typ="ok">
          Faktura {existujici.cislo} od {existujici.dodavatel} už v přehledu je — tlačítko Uložit k ní jen připojí tenhle soubor (nic nepřepíše).
        </Hlaska>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 12 }}>
        <div style={{ gridColumn: "1 / -1" }}>{pole("Dodavatel", "dodavatel")}</div>
        {pole("IČO", "ico", { inputMode: "numeric" })}
        {pole("Číslo dokladu", "cislo")}
        {pole("Vystaveno", "datum", { type: "date" })}
        {pole("Splatnost", "splatnost", { type: "date" })}
        {pole("Celkem bez DPH", "celkemBezDph", { type: "number", step: "0.01", inputMode: "decimal" })}
        {pole("Celkem s DPH", "celkemSDph", { type: "number", step: "0.01", inputMode: "decimal" })}
        <div style={{ gridColumn: "1 / -1" }}>{pole("Poznámka", "poznamka")}</div>
        <div style={{ gridColumn: "1 / -1" }}>
          <label style={lbl}>Zakázka pro všechny položky (jednotlivě jde rozdělit až v přehledu)</label>
          <Select value={zakazkaVsech || ""} onChange={(e) => nastavitZakazku(e.target.value)} style={{ fontSize: 15, padding: "8px 9px" }}>
            <option value="">— nerozhodnuto, roztřídím v přehledu —</option>
            {zakazkaVsech && !zakazkyNabidka.some((o) => o.cislo === zakazkaVsech) && <option value={zakazkaVsech}>{zakazkaVsech}</option>}
            {zakazkyNabidka.map((o) => (
              <option key={o.id} value={o.cislo}>
                {o.cislo} – {o.zakaznik}
              </option>
            ))}
          </Select>
        </div>
      </div>

      <div style={{ fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 12, color: C.inkSoft, marginBottom: 6 }}>Položky (ceny bez DPH)</div>
      <div style={{ border: `1px solid ${C.line}`, borderRadius: 8, marginBottom: 8 }}>
        {f.polozky.map((p, i) => (
          <div key={i} style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: 8, borderBottom: `1px solid ${C.line}`, alignItems: "center" }}>
            <TextInput value={p.popis} onChange={(e) => zmenitPolozku(i, "popis", e.target.value)} style={{ fontSize: 14, padding: "7px 8px", flex: "1 1 220px", width: "auto", minWidth: 0 }} aria-label="Popis" />
            <TextInput value={p.mnozstvi ?? ""} onChange={(e) => zmenitPolozku(i, "mnozstvi", e.target.value)} style={{ fontSize: 14, padding: "7px 6px", width: 70 }} placeholder="množ." aria-label="Množství" />
            <TextInput value={p.jednotka ?? ""} onChange={(e) => zmenitPolozku(i, "jednotka", e.target.value)} style={{ fontSize: 14, padding: "7px 6px", width: 56 }} placeholder="MJ" aria-label="Jednotka" />
            <TextInput
              type="number"
              step="0.01"
              value={p.bezDph}
              onChange={(e) => zmenitPolozku(i, "bezDph", e.target.value)}
              style={{ fontSize: 14, padding: "7px 6px", textAlign: "right", width: 110, flex: "1 0 110px" }}
              aria-label="Cena bez DPH"
            />
            <button
              type="button"
              title="Smazat položku"
              onClick={() => setF((x) => ({ ...x, polozky: x.polozky.filter((_, j) => j !== i) }))}
              style={{ background: "none", border: "none", cursor: "pointer", color: C.inkSoft, padding: 4 }}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 10px", fontSize: 13, flexWrap: "wrap", gap: 6 }}>
          <span>
            Součet položek: <b>{kc(soucet)}</b>
          </span>
          {Math.abs(rozdil) > 0.009 && <span style={{ color: C.danger }}>rozdíl proti celku {kc(rozdil)}</span>}
        </div>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        <Button
          variant="ghost"
          type="button"
          onClick={() => setF((x) => ({ ...x, polozky: [...x.polozky, { popis: "", mnozstvi: "", jednotka: "", bezDph: Math.max(0, rozdil), navrh: x.polozky[0]?.navrh || { typ: "nevim" } }] }))}
        >
          <Plus size={14} /> Přidat položku
        </Button>
        {Math.abs(rozdil) > 0.009 && f.polozky.length > 0 && (
          <Button
            variant="ghost"
            type="button"
            onClick={() =>
              setF((x) => ({ ...x, polozky: x.polozky.map((p, j) => (j === x.polozky.length - 1 ? { ...p, bezDph: zaokr2((Number(p.bezDph) || 0) + rozdil) } : p)) }))
            }
          >
            Dorovnat rozdíl do poslední
          </Button>
        )}
        {f.polozky.length !== 1 && (
          <Button
            variant="ghost"
            type="button"
            onClick={() =>
              setF((x) => ({
                ...x,
                polozky: [{ popis: x.polozky.map((p) => p.popis).filter(Boolean).join("; ").slice(0, 200) || `Dle dokladu ${x.cislo}`, mnozstvi: "", jednotka: "", bezDph: Number(x.celkemBezDph) || 0, navrh: x.polozky[0]?.navrh || { typ: "nevim" } }],
              }))
            }
          >
            <Merge size={14} /> Jedna souhrnná položka
          </Button>
        )}
      </div>

      {kontrola.chyby.length > 0 && <Hlaska typ="chyba">{kontrola.chyby.join(" ")}</Hlaska>}
      {kontrola.upozorneni.length > 0 && <Hlaska typ="pozor">{kontrola.upozorneni.join(" ")}</Hlaska>}
      {hlaska && <Hlaska typ={hlaska.typ}>{hlaska.text}</Hlaska>}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button variant="primary" type="button" disabled={pracuji || kontrola.chyby.length > 0} onClick={ulozit}>
          <Check size={15} /> {existujici ? "Připojit k faktuře" : "Uložit do přehledu"}
        </Button>
        <Button variant="ghost" type="button" disabled={pracuji} onClick={() => onDalsi("preskoceno")}>
          <SkipForward size={14} /> Přeskočit
        </Button>
        <Button variant="ghost" type="button" disabled={pracuji} onClick={presunoutDoZpracovanych} title="Např. dodací list nebo duplicita — soubor se jen přesune, nic se nemaže">
          <FolderInput size={14} /> Není faktura → Zpracované
        </Button>
      </div>
    </div>
  );
}
