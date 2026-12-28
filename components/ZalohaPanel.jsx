"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Upload, AlertTriangle, CloudUpload, CheckCircle2 } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { C, FONTS, todayISO } from "@/lib/theme";
import { Button } from "./ui";

async function hlavickyAuth() {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  return { Authorization: token ? `Bearer ${token}` : "" };
}

const fmtCas = (iso) => (iso ? new Date(iso).toLocaleString("cs-CZ", { timeZone: "Europe/Prague" }) : "");

export default function ZalohaPanel({ jeSpravce, orders, poptavky, dodavatele, odberatele, nastaveni, materialHistory, onRestored, onClose }) {
  const fileRef = useRef(null);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState("");
  const [confirmFile, setConfirmFile] = useState(null);
  const [stavDisku, setStavDisku] = useState(null); // { posledni, cronNastaven } | { chyba }
  const [zalohujiNaDisk, setZalohujiNaDisk] = useState(false);
  const [zpravaDisk, setZpravaDisk] = useState("");

  const nacistStavDisku = async () => {
    try {
      const r = await fetch("/api/zaloha", { headers: await hlavickyAuth(), cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      setStavDisku(r.ok ? j : { chyba: j.error || "Stav zálohy se nepodařilo načíst." });
    } catch {
      setStavDisku({ chyba: "Stav zálohy se nepodařilo načíst." });
    }
  };

  useEffect(() => {
    nacistStavDisku();
  }, []);

  const zalohovatNaDisk = async () => {
    setZalohujiNaDisk(true);
    setZpravaDisk("");
    setError("");
    try {
      const r = await fetch("/api/zaloha", { method: "POST", headers: await hlavickyAuth() });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || "Záloha se nepovedla.");
      setZpravaDisk(`Uloženo na Disk: ${j.nazev} (${Math.round((j.velikost || 0) / 1024)} kB).${j.varovani?.length ? ` POZOR: nepovedlo se načíst ${j.varovani.join(", ")} — záloha není úplná.` : ""}`);
      await nacistStavDisku();
    } catch (err) {
      setError(err.message || "Záloha na Disk se nepovedla.");
    }
    setZalohujiNaDisk(false);
  };

  // Tabulky, které hlavní stránka nemá načtené — pro ruční stažení si je dočteme (když chybí, nevadí).
  const nacistDalsiTabulky = async () => {
    const vysledek = {};
    for (const [klic, tabulka] of [
      ["fakturyPrijate", "faktury_prijate"],
      ["organizace", "organizace"],
      ["ukoly", "ukoly"],
    ]) {
      try {
        const { data, error: e } = await supabase.from(tabulka).select("*");
        if (!e && Array.isArray(data)) vysledek[klic] = data;
      } catch {
        // tabulka v téhle instalaci není
      }
    }
    return vysledek;
  };

  const stahnoutZalohu = async () => {
    const dalsi = await nacistDalsiTabulky();
    const payload = {
      typ: "zamecnictvi-app-zaloha",
      verze: 2,
      zdroj: "rucni-stazeni",
      vytvoreno: new Date().toISOString(),
      orders,
      poptavky: poptavky || [],
      dodavatele: dodavatele || [],
      odberatele: odberatele || [],
      nastaveni,
      materialHistory,
      ...dalsi,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zaloha-dilna-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const vybratSoubor = async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setError("");
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (data.typ !== "zamecnictvi-app-zaloha" || !Array.isArray(data.orders)) {
        throw new Error("Soubor nevypadá jako platná záloha aplikace.");
      }
      setConfirmFile(data);
    } catch (err) {
      setError("Soubor se nepodařilo přečíst — zkontroluj, že jde o zálohu z téhle aplikace.");
    }
    if (fileRef.current) fileRef.current.value = "";
  };

  const obnovitZalohu = async () => {
    if (!confirmFile) return;
    setRestoring(true);
    setError("");
    try {
      if (confirmFile.orders?.length) {
        const { error: e1 } = await supabase.from("orders").upsert(confirmFile.orders);
        if (e1) throw e1;
      }
      // Poptávky jsou v zálohách až od verze s poptávkami — starší záloha je prostě nemá.
      // Stejně jako u zakázek jen upsert (doplní/přepíše řádky ze zálohy), nic nemaže.
      if (confirmFile.poptavky?.length) {
        const { error: e4 } = await supabase.from("poptavky").upsert(confirmFile.poptavky);
        if (e4) throw e4;
      }
      if (confirmFile.dodavatele?.length) {
        const { error: e5 } = await supabase.from("dodavatele").upsert(confirmFile.dodavatele);
        if (e5) throw e5;
      }
      if (confirmFile.odberatele?.length) {
        const { error: e6 } = await supabase.from("odberatele").upsert(confirmFile.odberatele);
        if (e6) throw e6;
      }
      if (confirmFile.nastaveni) {
        const { error: e2 } = await supabase.from("nastaveni").upsert({ id: 1, ...confirmFile.nastaveni });
        if (e2) throw e2;
      }
      if (confirmFile.materialHistory?.length) {
        const { error: e3 } = await supabase.from("material_history").upsert(confirmFile.materialHistory);
        if (e3) throw e3;
      }
      // Od verze 2 (noční záloha na Disk) jsou v záloze i přijaté faktury, organizace a úkoly.
      // Starší zálohy je nemají — pak se prostě přeskočí. Pořád jen upsert, nic se nemaže.
      for (const [klic, tabulka] of [
        ["fakturyPrijate", "faktury_prijate"],
        ["organizace", "organizace"],
        ["ukoly", "ukoly"],
      ]) {
        if (Array.isArray(confirmFile[klic]) && confirmFile[klic].length) {
          const { error: eX } = await supabase.from(tabulka).upsert(confirmFile[klic]);
          if (eX) throw eX;
        }
      }
      await onRestored();
      setConfirmFile(null);
    } catch (err) {
      console.error(err);
      setError("Obnovení se nepovedlo. Zkontroluj připojení a zkus to znovu.");
    }
    setRestoring(false);
  };

  return (
    <div>
      <div style={{ marginBottom: 20, paddingBottom: 20, borderBottom: `2px dashed ${C.line}` }}>
        <div style={{ fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 13, color: C.ink, marginBottom: 8 }}>
          Automatická záloha na Google Disk
        </div>
        <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>
          Každou noc (kolem 3.–4. hodiny) se všechna data uloží do složky „Zálohy aplikace“ na Disku. Drží se posledních 60 dní a navíc
          záloha z 1. dne každého měsíce.
        </div>
        {!stavDisku && <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>Zjišťuji stav…</div>}
        {stavDisku?.chyba && <div style={{ fontSize: 13, color: C.danger, marginBottom: 10 }}>{stavDisku.chyba}</div>}
        {stavDisku && !stavDisku.chyba && (
          <div style={{ fontSize: 13, marginBottom: 10 }}>
            {stavDisku.posledni ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: C.ink }}>
                <CheckCircle2 size={14} /> Poslední záloha: {fmtCas(stavDisku.posledni.cas)} ({stavDisku.posledni.nazev})
              </span>
            ) : (
              <span style={{ color: C.rust }}>Na Disku zatím žádná automatická záloha není.</span>
            )}
            {stavDisku.cronNastaven === false && (
              <div style={{ color: C.rust, marginTop: 6 }}>
                Noční spouštění není zapnuté — ve Vercelu chybí proměnná CRON_SECRET. Ruční tlačítko níže funguje i bez ní.
              </div>
            )}
          </div>
        )}
        <Button variant="primary" onClick={zalohovatNaDisk} disabled={zalohujiNaDisk}>
          <CloudUpload size={14} /> {zalohujiNaDisk ? "Zálohuji…" : "Zálohovat teď na Disk"}
        </Button>
        {zpravaDisk && <div style={{ fontSize: 13, color: C.ink, marginTop: 8 }}>{zpravaDisk}</div>}
      </div>

      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>
          Stáhne stejnou zálohu do tohoto zařízení (zakázky, poptávky, odběratelé, dodavatelé, nastavení, katalog materiálů,
          přijaté faktury, úkoly). Hodí se před větší úpravou dat. Fotky a soubory v záloze nejsou — ty leží na Google Disku.
        </div>
        <Button variant="ghost" onClick={stahnoutZalohu}>
          <Download size={14} /> Stáhnout zálohu ({orders.length} zakázek)
        </Button>
      </div>

      <div style={{ borderTop: `2px dashed ${C.line}`, paddingTop: 20 }}>
        <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>
          Obnovení ze zálohy přepíše aktuální data uloženými v souboru (podle stejného ID). Použij jen v nouzi.
        </div>
        <input ref={fileRef} type="file" accept="application/json" onChange={vybratSoubor} style={{ display: "none" }} />
        <Button variant="ghost" onClick={() => fileRef.current && fileRef.current.click()} disabled={!jeSpravce}>
          <Upload size={14} /> Nahrát a obnovit ze zálohy
        </Button>
        {!jeSpravce && <div style={{ fontSize: 12, color: C.inkSoft, marginTop: 6 }}>Obnovit data ze zálohy smí jen správce.</div>}
      </div>

      {error && <div style={{ color: C.danger, fontSize: 13, marginTop: 12 }}>{error}</div>}

      {confirmFile && (
        <div style={{ marginTop: 16, background: "#FBEAE3", border: `1px solid ${C.rust}`, borderRadius: 8, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: C.rust, fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 13, marginBottom: 8 }}>
            <AlertTriangle size={16} /> Opravdu obnovit tuhle zálohu?
          </div>
          <div style={{ fontSize: 13, color: C.ink, marginBottom: 10 }}>
            Záloha z {confirmFile.vytvoreno ? new Date(confirmFile.vytvoreno).toLocaleString("cs-CZ") : "neznámého data"} —{" "}
            {confirmFile.orders?.length || 0} zakázek
            {confirmFile.fakturyPrijate?.length ? `, ${confirmFile.fakturyPrijate.length} přijatých faktur` : ""}. Přepíše se aktuální stav dat se stejným ID.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="ghost" onClick={() => setConfirmFile(null)} disabled={restoring}>
              Zrušit
            </Button>
            <Button variant="danger" onClick={obnovitZalohu} disabled={restoring}>
              {restoring ? "Obnovuji…" : "Ano, obnovit"}
            </Button>
          </div>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
        <Button variant="ghost" onClick={onClose}>
          Zavřít
        </Button>
      </div>
    </div>
  );
}
