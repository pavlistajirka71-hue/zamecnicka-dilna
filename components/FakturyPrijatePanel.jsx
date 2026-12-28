"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CloudDownload, ChevronDown, ChevronRight, ExternalLink, Check, AlertTriangle, Ban, X, ScanText } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { C, FONTS, fmtDate, fmtCislo } from "@/lib/theme";
import { normalizovatFakturuZJson, sestavitZapisFaktury, stavFaktury, polozkyKZapisu, odkazNaDoklad, jePolozkaVyresena } from "@/lib/fakturyPrijate";
import { Button, Select } from "./ui";
import VytezeniDokladu from "./VytezeniDokladu";

const kc = (n) => `${fmtCislo(n, 2, 2)} Kč`;

async function hlavickyAuth() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return { Authorization: token ? `Bearer ${token}` : "" };
}

// Přesune soubory na Disku do podsložky „Zpracované“ (nic nemaže). Vrací seznam ID, které
// jsou hotové, nebo null při chybě (zkusí se příště znovu).
async function presunoutNaDiskuDoZpracovanych(fileIds) {
  if (!fileIds.length) return [];
  try {
    const res = await fetch("/api/faktury-prijate/zpracovane", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await hlavickyAuth()) },
      body: JSON.stringify({ fileIds }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error || "Přesun se nepovedl.");
    return data.hotovo || [];
  } catch (e) {
    console.error("Přesun souborů faktur do Zpracované:", e);
    return null;
  }
}

// Faktury přijaté vytěžené Claudem z Google Disku. U každé faktury jde zaškrtnout
// celou fakturu nebo jednotlivé položky a zaškrtnuté poslat na zakázku, rozdělit
// mezi víc zakázek, nebo označit "Nepřiřazovat" (režie, sklad…). Náklady do zakázek
// se zapíšou až tlačítkem "Zapsat do zakázek".
export default function FakturyPrijatePanel({ orders, onZapsat }) {
  const [faktury, setFaktury] = useState([]);
  const [nacitani, setNacitani] = useState(true);
  const [tabulkaChybi, setTabulkaChybi] = useState(false);
  const [filtr, setFiltr] = useState("ke_zpracovani");
  const [otevrenaId, setOtevrenaId] = useState(null);
  const [zprava, setZprava] = useState(null); // { typ: "ok"|"chyba", text }
  const [stahuji, setStahuji] = useState(false);
  const [vytezovani, setVytezovani] = useState(false);

  const nacist = async () => {
    setNacitani(true);
    const { data, error } = await supabase.from("faktury_prijate").select("*").order("datum", { ascending: false });
    if (error) {
      console.error(error);
      setTabulkaChybi(true);
    } else {
      setTabulkaChybi(false);
      setFaktury(data || []);
    }
    setNacitani(false);
    return error ? [] : data || [];
  };

  // Soubory vyřízených faktur přesune na Disku do „Zpracované“ a u faktury si to poznamená
  // (soubory[].presunuto), aby se to nedělalo znovu. Běží na pozadí, chyba nic neblokuje.
  const uklidit = async (seznam) => {
    const kUklidu = (seznam || []).filter((f) => f.stav === "zpracovano" && (f.soubory || []).some((s) => !s.presunuto));
    if (!kUklidu.length) return;
    const hotovo = await presunoutNaDiskuDoZpracovanych(kUklidu.flatMap((f) => f.soubory.filter((s) => !s.presunuto).map((s) => s.driveId)));
    if (!hotovo) return;
    const hotoveSet = new Set(hotovo);
    for (const f of kUklidu) {
      const soubory = f.soubory.map((s) => (hotoveSet.has(s.driveId) ? { ...s, presunuto: true } : s));
      if (JSON.stringify(soubory) === JSON.stringify(f.soubory)) continue;
      const { data } = await supabase.from("faktury_prijate").update({ soubory }).eq("id", f.id).select().single();
      if (data) setFaktury((prev) => prev.map((x) => (x.id === data.id ? data : x)));
    }
  };

  useEffect(() => {
    nacist().then((seznam) => uklidit(seznam));
  }, []);

  const nacistZDisku = async () => {
    setStahuji(true);
    setZprava(null);
    try {
      const res = await fetch("/api/faktury-prijate", { headers: await hlavickyAuth() });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Načtení z Disku se nepovedlo.");
      if (!data.slozkaNalezena) throw new Error("Na Disku chybí složka „Faktury přijaté – ke zpracování“.");
      const existujici = new Set(faktury.map((f) => f.id));
      const radky = data.faktury.map((f) => normalizovatFakturuZJson(f, orders, f._zdroj));
      const nove = radky.filter((r) => !existujici.has(r.id));
      if (nove.length) {
        // ignoreDuplicates: už načtenou (třeba i zpracovanou) fakturu aplikace NIKDY nepřepíše
        const { error } = await supabase.from("faktury_prijate").upsert(nove, { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
      }
      await nacist();
      // Načtené soubory s vytěženými daty už nejsou potřeba ve frontě — přesunou se do „Zpracované“.
      presunoutNaDiskuDoZpracovanych(data.jsonSoubory || []);
      const vadne = data.vadne?.length ? ` Nepřečtené soubory: ${data.vadne.join(", ")}.` : "";
      setZprava({
        typ: "ok",
        text: nove.length
          ? `Načteno ${nove.length} ${nove.length === 1 ? "nová faktura" : nove.length < 5 ? "nové faktury" : "nových faktur"}.${vadne}`
          : `Žádné nové faktury — všechny už v přehledu jsou.${vadne}`,
      });
      setFiltr("ke_zpracovani");
    } catch (e) {
      setZprava({ typ: "chyba", text: e.message });
    }
    setStahuji(false);
  };

  // Po uložení: když je faktura celá vyřízená (vše zapsané nebo „nepřiřazovat“), zavře
  // se a ze seznamu „Ke zpracování“ zmizí — seznam tak postupně ubývá.
  const ulozitFakturu = (upravena, text) => {
    setFaktury((prev) => prev.map((f) => (f.id === upravena.id ? upravena : f)));
    if (upravena.stav === "zpracovano") {
      setOtevrenaId(null);
      uklidit([upravena]);
      setZprava({ typ: "ok", text: `${text ? text + " " : ""}Faktura ${upravena.cislo} (${upravena.dodavatel}) je vyřízená — najdeš ji ve filtru Zpracované.` });
      return true;
    }
    return false;
  };

  // Otevřená faktura zůstane vidět, i když po zápisu změní stav (ať je vidět výsledek).
  const zobrazene = faktury.filter((f) => filtr === "vse" || f.stav === filtr || f.id === otevrenaId);
  const pocetKeZpracovani = faktury.filter((f) => f.stav !== "zpracovano").length;

  if (tabulkaChybi) {
    return (
      <div style={{ fontSize: 14, lineHeight: 1.5 }}>
        <AlertTriangle size={16} style={{ verticalAlign: "middle", marginRight: 6, color: C.danger }} />
        V databázi ještě není tabulka faktur. V Supabase spusť jednou soubor <b>supabase/faktury-prijate.sql</b> (jen přidá novou tabulku, nic nemaže) a otevři tohle okno znovu.
      </div>
    );
  }

  if (vytezovani) {
    return (
      <VytezeniDokladu
        orders={orders}
        faktury={faktury}
        onKonec={async (hlaska, obnovit) => {
          setVytezovani(false);
          if (hlaska) setZprava(hlaska);
          if (obnovit) {
            await nacist();
            setFiltr("ke_zpracovani");
          }
        }}
      />
    );
  }

  return (
    <div>
      <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 12, lineHeight: 1.45 }}>
        Faktury vložené na Disk do složky „Faktury přijaté – ke zpracování“ vytěží aplikace sama (tlačítko Vytěžit doklady) nebo Claude (napiš mu „zpracuj faktury“ a pak dej Načíst z Disku). Tady je pak roztřídíš a zapíšeš do zakázek.
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
        <Button variant="primary" onClick={nacistZDisku} disabled={stahuji} type="button">
          <CloudDownload size={16} style={{ verticalAlign: "middle", marginRight: 6 }} />
          {stahuji ? "Načítám…" : "Načíst z Disku"}
        </Button>
        <Button variant="ghost" onClick={() => setVytezovani(true)} disabled={stahuji} type="button">
          <ScanText size={16} style={{ verticalAlign: "middle", marginRight: 2 }} />
          Vytěžit doklady
        </Button>
        <Select value={filtr} onChange={(e) => setFiltr(e.target.value)} style={{ width: "auto", fontSize: 14, padding: "8px 10px" }}>
          <option value="ke_zpracovani">Ke zpracování ({pocetKeZpracovani})</option>
          <option value="zpracovano">Zpracované ({faktury.length - pocetKeZpracovani})</option>
          <option value="vse">Všechny ({faktury.length})</option>
        </Select>
      </div>
      {zprava && (
        <div
          style={{
            fontSize: 13,
            padding: "10px 12px",
            borderRadius: 8,
            marginBottom: 12,
            border: `1px solid ${zprava.typ === "ok" ? C.moss : C.danger}`,
            color: zprava.typ === "ok" ? C.ink : C.danger,
          }}
        >
          {zprava.text}
        </div>
      )}
      {nacitani ? (
        <div style={{ fontSize: 13, color: C.inkSoft }}>Načítám…</div>
      ) : zobrazene.length === 0 ? (
        <div style={{ fontSize: 13, color: C.inkSoft, padding: "16px 0" }}>{filtr === "ke_zpracovani" ? "Nic nečeká na zpracování." : "Žádné faktury."}</div>
      ) : (
        zobrazene.map((f) => (
          <FakturaKarta
            key={f.id}
            faktura={f}
            orders={orders}
            otevrena={otevrenaId === f.id}
            onPrepnout={() => setOtevrenaId(otevrenaId === f.id ? null : f.id)}
            onUlozeno={ulozitFakturu}
            onZapsat={onZapsat}
          />
        ))
      )}
    </div>
  );
}

function FakturaKarta({ faktura, orders, otevrena, onPrepnout, onUlozeno, onZapsat }) {
  const [polozky, setPolozky] = useState(faktura.polozky || []);
  const [vybrane, setVybrane] = useState(new Set());
  const [pracuji, setPracuji] = useState(false);
  const [hlaska, setHlaska] = useState(null);

  useEffect(() => {
    setPolozky(faktura.polozky || []);
    // Výběr zůstane i po průběžném uložení (rozdělování na víc zakázek jde klikat za sebou),
    // odznačí se jen položky, které už jsou zapsané.
    setVybrane((prev) => new Set([...prev].filter((i) => faktura.polozky?.[i] && !faktura.polozky[i].zapsano)));
  }, [faktura]);

  // Ve výběru zakázek jsou jen rozpracované; hotové a fakturované jdou přidat zaškrtnutím.
  const [iUzavrene, setIUzavrene] = useState(false);
  const zakazkyRazene = useMemo(
    () =>
      (orders || [])
        .filter((o) => o.stav === "probiha" || (iUzavrene && (o.stav === "hotovo" || o.stav === "fakturovano")))
        .sort((a, b) => String(b.cislo || "").localeCompare(String(a.cislo || ""), "cs", { numeric: true })),
    [orders, iUzavrene]
  );
  const popisZakazky = (o) => `${o.cislo} — ${o.zakaznik}${o.stav === "hotovo" ? " (hotovo)" : o.stav === "fakturovano" ? " (fakturováno)" : ""}`;
  const zakazkaPodleId = (id) => (orders || []).find((o) => o.id === id);
  // Položka je „zapsaná“, ale žádný z jejích nákladů už v zakázkách není (někdo ho
  // smazal, nebo byla smazaná celá zakázka) — jde ji uvolnit a přiřadit znovu.
  const vsechnyNakladIds = useMemo(() => new Set((orders || []).flatMap((o) => (o.naklady || []).map((n) => n.id))), [orders]);
  const jeNakladSmazany = (p) => !!p.zapsano && Array.isArray(p.zapsano.nakladIds) && p.zapsano.nakladIds.length > 0 && !p.zapsano.nakladIds.some((id) => vsechnyNakladIds.has(id));
  const uvolnitPolozku = (i) =>
    zmenitAUlozit(polozky.map((p, j) => (j === i ? { ...p, zapsano: null, prirazeni: { typ: null, zakazkaIds: [] }, uvolnit: true } : p)), false);

  const volneIndexy = polozky.map((p, i) => (p.zapsano ? null : i)).filter((i) => i !== null);
  const celaVybrana = volneIndexy.length > 0 && volneIndexy.every((i) => vybrane.has(i));
  const kZapisu = polozkyKZapisu({ polozky });
  const castkaKZapisu = kZapisu.reduce((s, { p }) => s + (Number(p.bezDph) || 0), 0);
  const nerozhodnuto = polozky.filter((p) => !jePolozkaVyresena(p) && !(p.prirazeni?.typ === "zakazky" && p.prirazeni.zakazkaIds?.length)).length;

  const prepnoutPolozku = (i) =>
    setVybrane((prev) => {
      const n = new Set(prev);
      n.has(i) ? n.delete(i) : n.add(i);
      return n;
    });
  const prepnoutCelou = () => setVybrane(celaVybrana ? new Set() : new Set(volneIndexy));

  // Každá změna přiřazení se hned uloží do databáze (bez zápisu nákladů) — po zavření
  // okna nic nezmizí a nerozhodnuté položky na fakturu počkají.
  const zmenitAUlozit = (nove, zrusitVyber = true) => {
    setPolozky(nove);
    if (zrusitVyber) setVybrane(new Set());
    ulozit(false, nove);
  };
  const upravitVybrane = (fn) =>
    polozky.map((p, i) => (vybrane.has(i) && !p.zapsano ? { ...p, prirazeni: fn(p.prirazeni || { typ: null, zakazkaIds: [] }) } : p));
  const priradit = (orderId) => {
    if (!orderId) return;
    zmenitAUlozit(upravitVybrane(() => ({ typ: "zakazky", zakazkaIds: [orderId] })));
  };
  const pridatRozdeleni = (orderId) => {
    if (!orderId) return;
    zmenitAUlozit(
      upravitVybrane((pr) => ({ typ: "zakazky", zakazkaIds: pr.typ === "zakazky" ? Array.from(new Set([...(pr.zakazkaIds || []), orderId])) : [orderId] })),
      false
    );
  };
  // „Nepřiřazovat“ — když tím je faktura celá vyřízená, ze seznamu zmizí.
  const neprirazovat = () => zmenitAUlozit(upravitVybrane(() => ({ typ: "neprirazovat", zakazkaIds: [] })));
  const zrusitPrirazeni = () => zmenitAUlozit(upravitVybrane(() => ({ typ: null, zakazkaIds: [] })));
  const odebratZakazku = (i, orderId) =>
    zmenitAUlozit(
      polozky.map((p, j) => {
        if (j !== i) return p;
        const ids = (p.prirazeni?.zakazkaIds || []).filter((id) => id !== orderId);
        return { ...p, prirazeni: ids.length ? { typ: "zakazky", zakazkaIds: ids } : { typ: null, zakazkaIds: [] } };
      }),
      false
    );

  // Uloží přiřazení. Před uložením si vždy přečte aktuální stav faktury z databáze —
  // položky, které mezitím někdo jiný zapsal, zůstanou zapsané (nepřepíší se).
  // Ukládání jde postupně za sebou — rychlé klikání tak nemůže starší stav uložit přes novější.
  const frontaUlozeni = useRef(Promise.resolve());
  const ulozit = (sZapisem, polozkyVstup = polozky) => {
    frontaUlozeni.current = frontaUlozeni.current.then(() => ulozitTed(sZapisem, polozkyVstup));
    return frontaUlozeni.current;
  };
  const ulozitTed = async (sZapisem, polozkyVstup) => {
    setPracuji(true);
    setHlaska(null);
    try {
      const { data: cerstva, error: chybaCteni } = await supabase.from("faktury_prijate").select("*").eq("id", faktura.id).single();
      if (chybaCteni) throw new Error(chybaCteni.message);
      const sloucene = (cerstva.polozky || []).map((p, i) => {
        const vstup = polozkyVstup[i];
        // Uvolnění položky, jejíž náklad byl v zakázce smazán (jen když opravdu nikde není).
        if (vstup?.uvolnit && p.zapsano && jeNakladSmazany(p)) return { ...p, zapsano: null, prirazeni: { typ: null, zakazkaIds: [] } };
        return p.zapsano ? p : { ...p, prirazeni: vstup?.prirazeni || p.prirazeni };
      });
      let vysledne = sloucene;
      let varovani = [];
      let zapsanoCelkem = 0;
      if (sZapisem) {
        const plan = sestavitZapisFaktury({ ...cerstva, polozky: sloucene }, orders);
        varovani = plan.varovani;
        if (plan.zapisy.length) {
          await onZapsat(plan.zapisy);
          zapsanoCelkem = plan.zapisy.reduce((s, z) => s + z.naklad.castka, 0);
        }
        vysledne = plan.novePolozky;
      }
      const stav = stavFaktury({ polozky: vysledne });
      const zmena = { polozky: vysledne, stav, zpracovano_at: stav === "zpracovano" ? new Date().toISOString() : null };
      const { data: ulozena, error } = await supabase.from("faktury_prijate").update(zmena).eq("id", faktura.id).select().single();
      if (error) {
        throw new Error(
          zapsanoCelkem
            ? `Náklady se do zakázek zapsaly, ale stav faktury se nepovedlo uložit (${error.message}). Při dalším zápisu je aplikace podruhé nezapíše.`
            : error.message
        );
      }
      const text = sZapisem ? (zapsanoCelkem ? `Zapsáno do zakázek: ${kc(zapsanoCelkem)}.` : "Nebylo co zapsat.") : "Uloženo.";
      const zmizela = onUlozeno(ulozena, sZapisem && zapsanoCelkem ? text : "");
      if (!zmizela && (sZapisem || varovani.length)) setHlaska({ typ: varovani.length ? "chyba" : "ok", text: [text, ...varovani].join(" ") });
    } catch (e) {
      setHlaska({ typ: "chyba", text: e.message || "Uložení se nepovedlo." });
    }
    setPracuji(false);
  };

  const odkaz = odkazNaDoklad(faktura);

  return (
    <div style={{ border: `1px solid ${C.line}`, borderRadius: 8, marginBottom: 8, background: C.surface }}>
      <button
        type="button"
        onClick={onPrepnout}
        style={{ display: "flex", width: "100%", gap: 8, alignItems: "flex-start", padding: "10px 12px", background: "none", border: "none", cursor: "pointer", textAlign: "left", color: C.ink }}
      >
        {otevrena ? <ChevronDown size={18} style={{ flexShrink: 0, marginTop: 1 }} /> : <ChevronRight size={18} style={{ flexShrink: 0, marginTop: 1 }} />}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>{faktura.dodavatel}</div>
          <div style={{ fontSize: 12, color: C.inkSoft }}>
            č. {faktura.cislo} · {faktura.datum ? fmtDate(faktura.datum) : "bez data"} · {(faktura.polozky || []).length} položek
          </div>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{ fontFamily: FONTS.mono, fontSize: 13 }}>{kc(faktura.celkem_bez_dph)}</div>
          <div style={{ fontSize: 11, color: faktura.stav === "zpracovano" ? C.moss : C.danger }}>{faktura.stav === "zpracovano" ? "zpracováno" : "ke zpracování"}</div>
        </div>
      </button>

      {otevrena && (
        <div style={{ borderTop: `1px dashed ${C.line}`, padding: "10px 12px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", fontSize: 12, color: C.inkSoft, marginBottom: 8 }}>
            <span>bez DPH · s DPH {faktura.celkem_s_dph !== null && faktura.celkem_s_dph !== undefined ? kc(faktura.celkem_s_dph) : "?"}</span>
            {odkaz && (
              <a href={odkaz} target="_blank" rel="noreferrer" style={{ color: C.ink }}>
                <ExternalLink size={13} style={{ verticalAlign: "middle", marginRight: 4 }} />
                Otevřít doklad
              </a>
            )}
          </div>
          {faktura.poznamka && <div style={{ fontSize: 12, color: C.inkSoft, marginBottom: 8 }}>{faktura.poznamka}</div>}

          {volneIndexy.length > 0 && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 4px", fontSize: 14, fontWeight: 600, cursor: "pointer", borderBottom: `1px solid ${C.line}` }}>
              <input type="checkbox" checked={celaVybrana} onChange={prepnoutCelou} style={{ width: 18, height: 18 }} />
              Celá faktura
              <span style={{ fontWeight: 400, fontSize: 12, color: C.inkSoft }}>({vybrane.size} z {volneIndexy.length} vybráno)</span>
            </label>
          )}

          {polozky.map((p, i) => {
            const pr = p.prirazeni || { typ: null, zakazkaIds: [] };
            return (
              <label
                key={i}
                style={{
                  display: "flex",
                  gap: 8,
                  alignItems: "flex-start",
                  padding: "8px 4px",
                  borderBottom: `1px solid ${C.line}`,
                  cursor: p.zapsano ? "default" : "pointer",
                  background: vybrane.has(i) ? C.paper : "transparent",
                  opacity: p.zapsano ? 0.75 : 1,
                }}
              >
                <input type="checkbox" checked={vybrane.has(i)} disabled={!!p.zapsano} onChange={() => prepnoutPolozku(i)} style={{ width: 18, height: 18, marginTop: 1, flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0, fontSize: 13 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span>{p.popis}</span>
                    <span style={{ fontFamily: FONTS.mono, whiteSpace: "nowrap", color: p.bezDph < 0 ? C.danger : C.ink }}>{kc(p.bezDph)}</span>
                  </div>
                  {p.mnozstvi !== null && p.mnozstvi !== undefined && (
                    <div style={{ fontSize: 11, color: C.inkSoft }}>
                      {fmtCislo(p.mnozstvi, 3)} {p.jednotka}
                    </div>
                  )}
                  <div style={{ marginTop: 4, display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center", fontSize: 12 }}>
                    {p.zapsano && jeNakladSmazany(p) ? (
                      <span style={{ color: C.danger }}>
                        <AlertTriangle size={12} style={{ verticalAlign: "middle" }} /> náklad byl v zakázce smazán{" "}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            uvolnitPolozku(i);
                          }}
                          style={{ marginLeft: 4, border: `1px solid ${C.line}`, borderRadius: 12, padding: "1px 8px", background: C.surface, cursor: "pointer", fontSize: 12 }}
                        >
                          Uvolnit k novému přiřazení
                        </button>
                      </span>
                    ) : p.zapsano ? (
                      <span style={{ color: C.moss }}>
                        <Check size={12} style={{ verticalAlign: "middle" }} /> zapsáno do{" "}
                        {(p.zapsano.zakazky || []).map((id) => zakazkaPodleId(id)?.cislo || "?").join(", ")}
                      </span>
                    ) : pr.typ === "neprirazovat" ? (
                      <span style={{ color: C.inkSoft }}>
                        <Ban size={12} style={{ verticalAlign: "middle" }} /> nepřiřazovat
                      </span>
                    ) : pr.typ === "zakazky" && pr.zakazkaIds?.length ? (
                      <>
                        {pr.zakazkaIds.length > 1 && <span style={{ color: C.inkSoft }}>rozdělit:</span>}
                        {pr.zakazkaIds.map((id) => {
                          const o = zakazkaPodleId(id);
                          return (
                            <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 3, border: `1px solid ${C.line}`, borderRadius: 12, padding: "1px 4px 1px 8px", background: C.surface }}>
                              {o ? `${o.cislo} ${o.zakaznik || ""}` : "zakázka nenalezena"}
                              <button
                                type="button"
                                title="Odebrat zakázku"
                                onClick={(e) => {
                                  e.preventDefault();
                                  odebratZakazku(i, id);
                                }}
                                style={{ background: "none", border: "none", cursor: "pointer", padding: 2, color: C.inkSoft, display: "inline-flex" }}
                              >
                                <X size={12} />
                              </button>
                            </span>
                          );
                        })}
                      </>
                    ) : (
                      <span style={{ color: C.danger }}>nerozhodnuto</span>
                    )}
                  </div>
                  {!p.zapsano && p.navrh?.duvod && <div style={{ fontSize: 11, color: C.inkSoft, marginTop: 2 }}>Claude: {p.navrh.duvod}</div>}
                </div>
              </label>
            );
          })}

          {vybrane.size > 0 && (
            <div style={{ position: "sticky", bottom: 0, background: C.surface, border: `1px solid ${C.ink}`, borderRadius: 8, padding: 10, marginTop: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Vybrané položky ({vybrane.size}):</div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: C.inkSoft, marginBottom: 6, cursor: "pointer" }}>
                <input type="checkbox" checked={iUzavrene} onChange={(e) => setIUzavrene(e.target.checked)} />
                Nabízet i hotové a fakturované zakázky
              </label>
              <Select value="" onChange={(e) => priradit(e.target.value)} style={{ fontSize: 14, padding: "8px 10px", marginBottom: 6 }}>
                <option value="">Přiřadit k zakázce…</option>
                {zakazkyRazene.map((o) => (
                  <option key={o.id} value={o.id}>
                    {popisZakazky(o)}
                  </option>
                ))}
              </Select>
              <Select value="" onChange={(e) => pridatRozdeleni(e.target.value)} style={{ fontSize: 14, padding: "8px 10px", marginBottom: 6 }}>
                <option value="">+ Rozdělit i na další zakázku…</option>
                {zakazkyRazene.map((o) => (
                  <option key={o.id} value={o.id}>
                    {popisZakazky(o)}
                  </option>
                ))}
              </Select>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <Button variant="ghost" type="button" onClick={neprirazovat}>
                  <Ban size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  Nepřiřazovat
                </Button>
                <Button variant="ghost" type="button" onClick={zrusitPrirazeni}>
                  Zrušit přiřazení
                </Button>
                <Button variant="ghost" type="button" onClick={() => setVybrane(new Set())}>
                  Zrušit výběr
                </Button>
              </div>
              <div style={{ fontSize: 11, color: C.inkSoft, marginTop: 6 }}>Položka rozdělená na víc zakázek se rozpočítá podle ceny zakázek.</div>
            </div>
          )}

          {hlaska && (
            <div style={{ fontSize: 13, marginTop: 10, color: hlaska.typ === "ok" ? C.moss : C.danger }}>
              {hlaska.typ === "ok" ? <Check size={14} style={{ verticalAlign: "middle", marginRight: 4 }} /> : <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />}
              {hlaska.text}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            <div style={{ fontSize: 12, color: C.inkSoft }}>{nerozhodnuto > 0 ? `Nerozhodnuto: ${nerozhodnuto}` : volneIndexy.length === 0 ? "Vše zapsáno." : ""}</div>
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="primary" type="button" disabled={pracuji || kZapisu.length === 0} onClick={() => ulozit(true)}>
                {pracuji ? "Ukládám…" : `Zapsat do zakázek${kZapisu.length ? ` (${kc(castkaKZapisu)})` : ""}`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
