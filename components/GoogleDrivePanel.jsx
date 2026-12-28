"use client";
import { useEffect, useState } from "react";
import { Cloud, CheckCircle2, LogOut, ArrowRightLeft, FolderSync } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import { C, FONTS } from "@/lib/theme";
import { Button } from "./ui";

export default function GoogleDrivePanel({ onClose }) {
  const [stav, setStav] = useState(null); // { pripojeno, email } | null (načítá se)
  const [loading, setLoading] = useState(true);
  const [odpojovani, setOdpojovani] = useState(false);
  const [error, setError] = useState("");
  const [migrace, setMigrace] = useState(false);
  const [migraceVysledek, setMigraceVysledek] = useState(null);
  const [uklid, setUklid] = useState(false);
  const [uklidPlan, setUklidPlan] = useState(null); // náhled (nic se nezměnilo)
  const [uklidVysledek, setUklidVysledek] = useState(null);

  const nacistStav = async () => {
    setLoading(true);
    setError("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/google-auth/status", { headers: { Authorization: token ? `Bearer ${token}` : "" } });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Nepodařilo se zjistit stav.");
      setStav(data);
    } catch (e) {
      setError("Stav připojení se nepodařilo zjistit.");
    }
    setLoading(false);
  };

  useEffect(() => {
    nacistStav();
  }, []);

  const [pripojovani, setPripojovani] = useState(false);

  // Server nejdřív ověří přihlášení a vrátí adresu Google přihlášení
  // s podepsaným parametrem "state" (viz lib/googleOAuthState.js).
  const pripojit = async () => {
    setPripojovani(true);
    setError("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/google-auth/start", { method: "POST", headers: { Authorization: token ? `Bearer ${token}` : "" } });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || "Připojení se nepodařilo spustit.");
      window.location.href = data.url;
    } catch (e) {
      setError(e.message || "Připojení se nepodařilo spustit, zkus to znovu.");
      setPripojovani(false);
    }
  };

  const odpojit = async () => {
    if (!window.confirm("Opravdu odpojit Google Disk? Fotky, PDF a noční záloha se na něj přestanou ukládat, dokud ho znovu nepřipojíš.")) return;
    setOdpojovani(true);
    setError("");
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/google-auth/disconnect", { method: "POST", headers: { Authorization: token ? `Bearer ${token}` : "" } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "");
      await nacistStav();
    } catch (e) {
      setError(e.message || "Odpojení se nepovedlo, zkus to znovu.");
    }
    setOdpojovani(false);
  };

  const spustitMigraci = async () => {
    setMigrace(true);
    setError("");
    setMigraceVysledek(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/google-auth/migrate", { method: "POST", headers: { Authorization: token ? `Bearer ${token}` : "" } });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Přesun se nepovedl.");
      setMigraceVysledek(data);
    } catch (e) {
      setError(e.message || "Přesun se nepovedl, zkus to znovu.");
    }
    setMigrace(false);
  };

  // Úklid složek zakázek: nejdřív náhled (provest=false), teprve po potvrzení provedení.
  const spustitUklid = async (provest) => {
    setUklid(true);
    setError("");
    if (!provest) {
      setUklidPlan(null);
      setUklidVysledek(null);
    }
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/google-auth/uklid", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: token ? `Bearer ${token}` : "" },
        body: JSON.stringify({ provest }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Úklid se nepovedl.");
      if (provest) {
        setUklidVysledek(data);
        setUklidPlan(null);
      } else setUklidPlan(data);
    } catch (e) {
      setError(e.message || "Úklid se nepovedl, zkus to znovu.");
    }
    setUklid(false);
  };

  return (
    <div>
      <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 16 }}>
        Fotky (účtenky, fotodokumentace, podpisy) a PDF archivy zakázek se ukládají na tenhle Google účet, do sdílené složky nastavené v proměnné
        prostředí <span style={{ fontFamily: FONTS.mono }}>GOOGLE_DRIVE_FOLDER_ID</span>.
      </div>

      {loading ? (
        <div style={{ color: C.inkSoft, fontSize: 13 }}>Zjišťuji stav…</div>
      ) : stav?.pripojeno ? (
        <div style={{ background: C.paper, border: `1px solid ${C.line}`, borderRadius: 8, padding: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, color: C.moss, fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 13, marginBottom: 8 }}>
            <CheckCircle2 size={16} /> Připojeno
          </div>
          {stav.email && <div style={{ fontSize: 14, marginBottom: 12 }}>{stav.email}</div>}
          <Button variant="danger" onClick={odpojit} disabled={odpojovani}>
            <LogOut size={14} /> {odpojovani ? "Odpojuji…" : "Odpojit"}
          </Button>

          <div style={{ borderTop: `1px dashed ${C.line}`, marginTop: 14, paddingTop: 14 }}>
            <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 8 }}>
              Pokud aplikace mezitím (výpadek nebo vypršelé přihlášení) uložila nějaké soubory záložně do Supabase Storage, tímhle je přesuneš sem na Drive.
            </div>
            <Button variant="ghost" onClick={spustitMigraci} disabled={migrace}>
              <ArrowRightLeft size={14} /> {migrace ? "Přesouvám…" : "Přesunout starší soubory na Drive"}
            </Button>
            {migraceVysledek && (
              <div style={{ fontSize: 13, marginTop: 10, background: "#E6F0E8", border: `1px solid ${C.moss}`, borderRadius: 6, padding: 10 }}>
                Přesunuto souborů: <strong>{migraceVysledek.presunuto}</strong>
                {migraceVysledek.chyby > 0 && (
                  <>
                    , chyb: <strong>{migraceVysledek.chyby}</strong>
                    <div style={{ fontSize: 11, color: C.inkSoft, marginTop: 4 }}>{migraceVysledek.chybyDetail.join(" · ")}</div>
                  </>
                )}
              </div>
            )}
          </div>

          <div style={{ borderTop: `1px dashed ${C.line}`, marginTop: 14, paddingTop: 14 }}>
            <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 8 }}>
              Sloučí složky, které patří ke stejné zakázce (zdvojené složky nebo složky po přejmenování zákazníka), do jedné. Soubory se jen přesunou — odkazy a fotky v aplikaci fungují dál. Prázdné složky jdou do koše na Disku (30 dní se dají obnovit).
            </div>
            <Button variant="ghost" onClick={() => spustitUklid(false)} disabled={uklid}>
              <FolderSync size={14} /> {uklid && !uklidPlan ? "Zjišťuji…" : "Srovnat složky zakázek"}
            </Button>
            {uklidPlan && (
              <div style={{ fontSize: 13, marginTop: 10, border: `1px solid ${C.line}`, borderRadius: 6, padding: 10 }}>
                {uklidPlan.skupiny.length === 0 ? (
                  "Všechno je v pořádku — žádné zdvojené složky."
                ) : (
                  <>
                    <div style={{ marginBottom: 6 }}>Co se udělá:</div>
                    {uklidPlan.skupiny.map((g) => (
                      <div key={g.cislo} style={{ fontSize: 12, marginBottom: 3 }}>
                        <strong>{g.cislo}</strong>: {g.slozek} {g.slozek === 1 ? "složka navíc" : "složky navíc"} ({g.souboru} souborů) → „{g.cil}“
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      <Button variant="primary" onClick={() => spustitUklid(true)} disabled={uklid}>
                        {uklid ? "Slučuji…" : "Sloučit"}
                      </Button>
                      <Button variant="ghost" onClick={() => setUklidPlan(null)} disabled={uklid}>
                        Zrušit
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}
            {uklidVysledek && (
              <div style={{ fontSize: 13, marginTop: 10, background: "#E6F0E8", border: `1px solid ${C.moss}`, borderRadius: 6, padding: 10 }}>
                {uklidVysledek.hotovo ? "Hotovo." : "Hotová jen část (Disk odpovídal pomalu) — klikni na „Srovnat složky zakázek“ znovu, pokračuje se, kde to skončilo."}{" "}
                Sloučeno zakázek: <strong>{uklidVysledek.skupiny.length}</strong>, přesunuto souborů:{" "}
                <strong>{uklidVysledek.skupiny.reduce((s, g) => s + g.souboru, 0)}</strong>
                {uklidVysledek.skupiny.some((g) => g.chyby.length) && (
                  <div style={{ fontSize: 11, color: C.danger, marginTop: 4 }}>{uklidVysledek.skupiny.flatMap((g) => g.chyby).join(" · ")}</div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div style={{ background: C.paper, border: `1px solid ${C.line}`, borderRadius: 8, padding: 14 }}>
          <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>
            Zatím nepřipojeno — fotky se zatím ukládají do Supabase Storage (aplikace funguje normálně dál).
          </div>
          <Button variant="primary" onClick={pripojit} disabled={pripojovani}>
            <Cloud size={14} /> {pripojovani ? "Přesměrovávám…" : "Připojit Google Drive"}
          </Button>
        </div>
      )}

      {error && <div style={{ color: C.danger, fontSize: 13, marginTop: 10 }}>{error}</div>}

      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 20 }}>
        <Button variant="ghost" onClick={onClose}>
          Zavřít
        </Button>
      </div>
    </div>
  );
}
