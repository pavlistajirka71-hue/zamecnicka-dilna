// Server-only pomocník pro nahrávání souborů do sdílené složky na Google Drive.
// Aplikace se přihlašuje jako konkrétní lidský Google účet (OAuth), ne jako servisní
// účet — servisní účty nemají na běžném (ne firemním) Google účtu vlastní úložiště,
// takže nahrávání fotek by na ně vždy padalo na "storageQuotaExceeded".
import { getSupabaseAdmin } from "./supabaseAdmin";

// ---------- Uložený refresh token (přihlášení) ----------

export async function ziskatStavPripojeni() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("google_drive_auth").select("*").eq("id", 1).maybeSingle();
  if (error) return { pripojeno: false, email: null };
  return { pripojeno: !!data?.refresh_token, email: data?.connected_email || null };
}

async function ziskatRefreshToken() {
  const supabase = getSupabaseAdmin();
  const { data } = await supabase.from("google_drive_auth").select("refresh_token").eq("id", 1).maybeSingle();
  return data?.refresh_token || null;
}

export async function ulozitPripojeni(refreshToken, email) {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("google_drive_auth").upsert({
    id: 1,
    refresh_token: refreshToken,
    connected_email: email,
    connected_at: new Date().toISOString(),
  });
  if (error) throw new Error("Uložení přihlášení ke Google Drive se nepovedlo: " + error.message);
}

export async function odpojitDrive() {
  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from("google_drive_auth").upsert({ id: 1, refresh_token: null, connected_email: null, connected_at: null });
  if (error) throw new Error("Odpojení Google Drive se nepovedlo: " + error.message);
}

// ---------- OAuth tokeny ----------

async function getAccessToken() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Chybí GOOGLE_OAUTH_CLIENT_ID nebo GOOGLE_OAUTH_CLIENT_SECRET.");
  }
  const refreshToken = await ziskatRefreshToken();
  if (!refreshToken) {
    throw new Error("Google Drive není propojený — v aplikaci klikni na 'Připojit Google Drive' a přihlas se.");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    // Nejčastější příčina: aplikace (v testovacím režimu Google projektu) má propojení
    // platné jen ~7 dní — po vypršení je potřeba se v aplikaci znovu přihlásit.
    if (text.includes("invalid_grant")) {
      try {
        await odpojitDrive(); // aplikace teď v panelu správně ukáže "nepřipojeno" místo tichého selhávání
      } catch (e) {
        console.error("Označení Drive jako odpojeného se nepovedlo:", e);
      }
      throw new Error("Propojení s Google Drive vypršelo — v aplikaci klikni na 'Připojit Google Drive' a přihlas se znovu.");
    }
    throw new Error("Nepodařilo se obnovit přístup ke Google Drive: " + text);
  }
  const data = await res.json();
  return data.access_token;
}

function escapovatProDotaz(nazev) {
  return nazev.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

// Najde složky s daným názvem v rodičovské složce — nejstarší první.
async function najitSlozkyPodleNazvu(nazev, rodicId, accessToken) {
  const dotaz = `name='${escapovatProDotaz(nazev)}' and '${rodicId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(dotaz)}&orderBy=createdTime&fields=files(id,name,createdTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) return null;
  const data = await res.json();
  return data.files || [];
}

// Najde složky s daným názvem kdekoli na Disku (ne v koši) — nejstarší první.
async function najitSlozkyKdekoli(nazev, accessToken) {
  const dotaz = `name='${escapovatProDotaz(nazev)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(dotaz)}&orderBy=createdTime&fields=files(id,name,createdTime)`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return data.files || [];
}

// Rozpracované zakládání složek v rámci jednoho běhu serveru — když se nahrává víc
// souborů najednou, všechny počkají na TU SAMOU složku místo aby každý zakládal svou.
const zakladaneSlozky = new Map();

// Najde v rodičovské složce podsložku s daným názvem, nebo ji založí, pokud neexistuje.
// Dřív se při nahrání několika fotek najednou mohlo stát, že každá založila vlastní
// složku stejného jména (vznikly duplicity, např. 4× "Z-2026-0044"). Teď: (1) souběžná
// volání v jednom běhu sdílí jedno založení, (2) po založení se znovu podívá, jestli
// mezitím složku nezaložil někdo jiný — pokud ano, použije tu nejstarší a svou
// (prázdnou, právě založenou) dá do koše. Všechna nahrání tak skončí v jedné složce.
async function ziskatNeboVytvoritSlozku(nazev, rodicId, accessToken, { sdilet = true } = {}) {
  const klic = `${rodicId}/${nazev}`;
  if (zakladaneSlozky.has(klic)) return zakladaneSlozky.get(klic);
  const slib = ziskatNeboVytvoritSlozkuInterni(nazev, rodicId, accessToken, sdilet).finally(() => {
    // krátce si výsledek pamatuje, ať ho využijí i nahrání, která přijdou těsně potom
    setTimeout(() => zakladaneSlozky.delete(klic), 30000);
  });
  zakladaneSlozky.set(klic, slib);
  return slib;
}

async function ziskatNeboVytvoritSlozkuInterni(nazev, rodicId, accessToken, sdilet = true) {
  const existujici = await najitSlozkyPodleNazvu(nazev, rodicId, accessToken);
  if (existujici && existujici.length > 0) return existujici[0].id;

  const vytvoritRes = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: nazev, mimeType: "application/vnd.google-apps.folder", parents: [rodicId] }),
  });
  if (!vytvoritRes.ok) {
    const text = await vytvoritRes.text();
    throw new Error("Založení složky zakázky na Google Drive se nepovedlo: " + text);
  }
  const { id: novaSlozkaId } = await vytvoritRes.json();

  // Pojistka proti souběhu z jiného běhu serveru: když teď existuje víc složek
  // stejného jména, všichni použijí tu nejstarší. Svou nově založenou (je prázdná)
  // dá aplikace do koše.
  const poZalozeni = await najitSlozkyPodleNazvu(nazev, rodicId, accessToken);
  if (poZalozeni && poZalozeni.length > 1 && poZalozeni[0].id !== novaSlozkaId) {
    await fetch(`https://www.googleapis.com/drive/v3/files/${novaSlozkaId}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true }),
    }).catch(() => {});
    return poZalozeni[0].id;
  }

  // Složky s fotkami se sdílejí odkazem (kvůli náhledům v aplikaci); složky faktur ne.
  if (sdilet) {
    const sdileniSlozkyRes = await fetch(`https://www.googleapis.com/drive/v3/files/${novaSlozkaId}/permissions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ role: "reader", type: "anyone" }),
    });
    if (!sdileniSlozkyRes.ok) {
      console.error("Nastavení sdílení složky se nepovedlo:", await sdileniSlozkyRes.text());
    }
  }

  return novaSlozkaId;
}

// bytes: Buffer, filename: string, mimeType: string, slozkaZakazky: volitelný název podsložky
// Vrací { fileId, previewUrl, viewUrl }
export async function nahratNaGoogleDrive(bytes, filename, mimeType, slozkaZakazky) {
  const hlavniSlozkaId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!hlavniSlozkaId) throw new Error("Chybí GOOGLE_DRIVE_FOLDER_ID.");

  const accessToken = await getAccessToken();

  let cilovaSlozkaId = hlavniSlozkaId;
  if (slozkaZakazky) {
    cilovaSlozkaId = await ziskatNeboVytvoritSlozku(slozkaZakazky, hlavniSlozkaId, accessToken);
  }

  const boundary = "dilnaapp" + Date.now();
  const metadata = { name: filename, parents: [cilovaSlozkaId] };

  // Multipart tělo jako skutečná binární data (Buffer), ne jako base64 text —
  // Google Drive API "Content-Transfer-Encoding: base64" nerespektuje spolehlivě.
  const preamble = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    "utf-8"
  );
  const postamble = Buffer.from(`\r\n--${boundary}--`, "utf-8");
  const body = Buffer.concat([preamble, bytes, postamble]);

  const uploadRes = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
      "Content-Length": String(body.length),
    },
    body,
  });
  if (!uploadRes.ok) {
    const text = await uploadRes.text();
    throw new Error("Nahrání na Google Drive se nepovedlo: " + text);
  }
  const { id: fileId } = await uploadRes.json();

  const sdileniRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ role: "reader", type: "anyone" }),
  });
  if (!sdileniRes.ok) {
    console.error("Nastavení sdílení souboru se nepovedlo:", await sdileniRes.text());
  }

  return {
    fileId,
    // Pro vkládání jako <img> (náhledy fotek) — spolehlivější pro přímé zobrazení
    // než starší "uc?export=view", které Google poslední dobou čím dál víc omezuje.
    previewUrl: `https://drive.google.com/thumbnail?id=${fileId}&sz=w1600`,
    // Pro otevření souboru v novém okně (funguje pro jakýkoliv typ souboru, včetně PDF).
    viewUrl: `https://drive.google.com/file/d/${fileId}/view`,
  };
}

// ID souboru z odkazu na Google Drive (thumbnail?id=…, /file/d/…/view, uc?id=…), jinak null.
export function idSouboruZDriveUrl(url) {
  if (!url || !/drive\.google\.com|googleusercontent\.com/.test(url)) return null;
  const m = url.match(/[?&]id=([\w-]{10,})/) || url.match(/\/d\/([\w-]{10,})/);
  return m ? m[1] : null;
}

// Přepíše obsah existujícího souboru na Disku novou verzí — soubor si ponechá své ID
// i odkaz (Google si starší verzi nechá v historii verzí). Volitelně ho i přejmenuje.
// Vrací true, když se povedlo; false, když soubor neexistuje / je v koši / chybí právo
// (pak volající založí nový soubor).
export async function prepsatSouborNaDrive(fileId, bytes, mimeType, novyNazev) {
  try {
    const accessToken = await getAccessToken();
    const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,trashed`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!meta.ok) return false;
    if ((await meta.json()).trashed) return false;
    const res = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": mimeType },
      body: bytes,
    });
    if (!res.ok) return false;
    if (novyNazev) {
      await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: novyNazev }),
      }).catch(() => {});
    }
    return true;
  } catch (e) {
    console.error("Přepsání souboru na Disku se nepovedlo:", e);
    return false;
  }
}

// Stáhne původní soubor přímo přes Google Drive API (přihlášením aplikace) —
// spolehlivější než veřejný odkaz na náhled, který Google občas omezuje nebo
// vrací v jiném formátu. Při chybě vrátí null.
export async function stahnoutZGoogleDrive(fileId) {
  try {
    const accessToken = await getAccessToken();
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    console.error("Stažení souboru z Google Drive se nepovedlo:", e.message);
    return null;
  }
}

// ---------- Obecné pomocníky pro práci se složkami ----------

async function driveFetch(accessToken, cesta, options = {}) {
  const res = await fetch(`https://www.googleapis.com/drive/v3/${cesta}`, {
    ...options,
    headers: { Authorization: `Bearer ${accessToken}`, ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) },
  });
  if (!res.ok) throw new Error(`Google Drive (${cesta.split("?")[0]}): ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

// Všechny položky (soubory i složky) přímo v dané složce, se stránkováním.
async function vypsatSlozku(accessToken, slozkaId, jenSlozky = false) {
  const vysledek = [];
  let pageToken = "";
  do {
    const q = `'${slozkaId}' in parents and trashed=false${jenSlozky ? " and mimeType='application/vnd.google-apps.folder'" : ""}`;
    const data = await driveFetch(
      accessToken,
      `files?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id,name,mimeType,createdTime)${pageToken ? `&pageToken=${pageToken}` : ""}`
    );
    vysledek.push(...(data.files || []));
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return vysledek;
}

// Číslo zakázky / poptávky ze začátku názvu složky ("Z-2026-0044 – Novák" -> "Z-2026-0044").
// Podzakázky ("Z-2026-0010-4") zůstávají samostatné. Jiné složky (záloha, faktury…) -> null.
export function cisloZNazvuSlozky(nazev) {
  const m = String(nazev || "").match(/^\s*([ZP]-\d{4}-\d{3,}(?:-\d+)?)(?=\s|$|–|-\s)/i);
  return m ? m[1].toUpperCase() : null;
}

// Jednorázový úklid hlavní složky: složky patřící ke stejné zakázce (stejné číslo —
// duplicity i složky po přejmenování zákazníka) sloučí do jedné. Soubory se jen
// PŘESOUVAJÍ (ID souboru se nemění, takže odkazy a fotky v aplikaci dál fungují),
// prázdné nadbytečné složky jdou do koše Google Disku (30 dní jdou obnovit).
// provest=false jen vrátí plán, nic nemění. Běh je omezený časem — když nestihne
// všechno, vrátí hotovo:false a stačí spustit znovu (pokračuje, kde skončil).
export async function srovnatSlozkyZakazek({ provest = false, orders = [], casovyLimitMs = 45000 } = {}) {
  const start = Date.now();
  const hlavniSlozkaId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!hlavniSlozkaId) throw new Error("Chybí GOOGLE_DRIVE_FOLDER_ID.");
  const accessToken = await getAccessToken();

  const slozky = await vypsatSlozku(accessToken, hlavniSlozkaId, true);
  const skupiny = new Map();
  slozky.forEach((s) => {
    const cislo = cisloZNazvuSlozky(s.name);
    if (!cislo) return;
    if (!skupiny.has(cislo)) skupiny.set(cislo, []);
    skupiny.get(cislo).push(s);
  });

  const plan = [];
  skupiny.forEach((seznam, cislo) => {
    const order = orders.find((o) => String(o.cislo || "").toUpperCase() === cislo);
    const spravnyNazev = order ? nazevSlozkyZakazkyServer(order) : null;
    if (seznam.length < 2) return; // jediná složka — není co slučovat
    const serazene = [...seznam].sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime)));
    // Cíl: složka se správným (aktuálním) názvem — do té bude aplikace nahrávat dál. Jinak nejstarší.
    const cil = serazene.find((s) => spravnyNazev && s.name === spravnyNazev) || serazene[0];
    plan.push({ cislo, cil, ostatni: serazene.filter((s) => s.id !== cil.id), spravnyNazev });
  });
  plan.sort((a, b) => a.cislo.localeCompare(b.cislo));

  const vysledek = { hotovo: true, skupiny: [] };
  for (const p of plan) {
    const zaznam = { cislo: p.cislo, cil: p.spravnyNazev || p.cil.name, slozek: p.ostatni.length, souboru: 0, chyby: [] };
    vysledek.skupiny.push(zaznam);
    for (const s of p.ostatni) {
      const obsah = await vypsatSlozku(accessToken, s.id);
      zaznam.souboru += obsah.length;
      if (!provest) continue;
      if (Date.now() - start > casovyLimitMs) {
        vysledek.hotovo = false;
        break;
      }
      for (const f of obsah) {
        try {
          await driveFetch(accessToken, `files/${f.id}?addParents=${p.cil.id}&removeParents=${s.id}&fields=id`, { method: "PATCH", body: "{}" });
        } catch (e) {
          zaznam.chyby.push(`${f.name}: ${e.message}`);
        }
      }
      // Do koše jen když je složka opravdu prázdná.
      const zbylo = await vypsatSlozku(accessToken, s.id);
      if (zbylo.length === 0) {
        try {
          await driveFetch(accessToken, `files/${s.id}?fields=id`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
        } catch (e) {
          zaznam.chyby.push(`složka ${s.name}: ${e.message}`);
        }
      } else {
        zaznam.chyby.push(`Složka „${s.name}“ není prázdná (${zbylo.length} položek) — nechána být.`);
      }
    }
    if (provest && p.spravnyNazev && p.cil.name !== p.spravnyNazev && vysledek.hotovo) {
      try {
        await driveFetch(accessToken, `files/${p.cil.id}?fields=id`, { method: "PATCH", body: JSON.stringify({ name: p.spravnyNazev }) });
      } catch (e) {
        zaznam.chyby.push(`přejmenování: ${e.message}`);
      }
    }
    if (!vysledek.hotovo) break;
  }
  return vysledek;
}

// Stejné jako nazevSlozkyZakazky v lib/theme.js (tady bez importu klientského modulu).
function nazevSlozkyZakazkyServer(order) {
  const cislo = order.cislo || "bez-cisla";
  const zakaznik = (order.zakaznik || "").trim();
  return zakaznik ? `${cislo} – ${zakaznik}` : cislo;
}

// ---------- Faktury přijaté vytěžené Claudem ----------

export const NAZEV_SLOZKY_FAKTUR = "Faktury přijaté – ke zpracování";

// Načte všechny *.json soubory ze složky "Faktury přijaté – ke zpracování" (složku
// nezakládá). Vrací [{ nazev, driveId, obsah }] — obsah je rozparsovaný JSON nebo null.
export async function nacistVytezeneFaktury() {
  const hlavniSlozkaId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!hlavniSlozkaId) throw new Error("Chybí GOOGLE_DRIVE_FOLDER_ID.");
  const accessToken = await getAccessToken();
  // Složka může být kdekoli na Disku (uživatel si ji může přesunout třeba do podsložky) —
  // hledá se podle názvu, přednost má ta přímo v hlavní složce.
  let slozky = await najitSlozkyPodleNazvu(NAZEV_SLOZKY_FAKTUR, hlavniSlozkaId, accessToken);
  if (!slozky || slozky.length === 0) slozky = await najitSlozkyKdekoli(NAZEV_SLOZKY_FAKTUR, accessToken);
  if (!slozky || slozky.length === 0) return { slozkaNalezena: false, soubory: [] };
  const vse = [];
  for (const s of slozky) vse.push(...(await vypsatSlozku(accessToken, s.id)));
  const jsony = vse.filter((f) => /\.json$/i.test(f.name));
  const soubory = [];
  for (const f of jsony) {
    let obsah = null;
    try {
      const res = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`, { headers: { Authorization: `Bearer ${accessToken}` } });
      if (res.ok) obsah = JSON.parse(await res.text());
    } catch (e) {
      obsah = null;
    }
    soubory.push({ nazev: f.name, driveId: f.id, obsah });
  }
  return { slozkaNalezena: true, soubory };
}

// ---------- Úklid souborů vyřízených faktur ----------

export const NAZEV_SLOZKY_ZPRACOVANE = "Zpracované";

async function najitSlozkuFaktur(accessToken) {
  const hlavniSlozkaId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  let slozky = hlavniSlozkaId ? await najitSlozkyPodleNazvu(NAZEV_SLOZKY_FAKTUR, hlavniSlozkaId, accessToken) : [];
  if (!slozky || slozky.length === 0) slozky = await najitSlozkyKdekoli(NAZEV_SLOZKY_FAKTUR, accessToken);
  return slozky && slozky.length ? slozky[0].id : null;
}

// Přesune soubory (podle ID) do podsložky „Zpracované“ ve složce faktur. Nic nemaže —
// soubor jen změní složku (ID i odkazy zůstávají). Soubor, který už ve „Zpracované“ je
// nebo na Disku není, se počítá jako vyřízený. Vrací { hotovo: [id], chyby: [text] }.
export async function presunoutDoZpracovanych(fileIds) {
  const accessToken = await getAccessToken();
  const slozkaFakturId = await najitSlozkuFaktur(accessToken);
  if (!slozkaFakturId) throw new Error("Na Disku chybí složka „Faktury přijaté – ke zpracování“.");
  const zpracovaneId = await ziskatNeboVytvoritSlozku(NAZEV_SLOZKY_ZPRACOVANE, slozkaFakturId, accessToken, { sdilet: false });
  const hotovo = [];
  const chyby = [];
  for (const id of Array.from(new Set(fileIds)).filter(Boolean)) {
    try {
      const meta = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?fields=id,name,parents,trashed`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (meta.status === 404) {
        hotovo.push(id); // soubor už na Disku není — není co přesouvat
        continue;
      }
      if (!meta.ok) throw new Error(await meta.text());
      const f = await meta.json();
      const rodice = f.parents || [];
      if (f.trashed || rodice.includes(zpracovaneId)) {
        hotovo.push(id);
        continue;
      }
      await driveFetch(
        accessToken,
        `files/${encodeURIComponent(id)}?addParents=${zpracovaneId}${rodice.length ? `&removeParents=${rodice.join(",")}` : ""}&fields=id`,
        { method: "PATCH", body: "{}" }
      );
      hotovo.push(id);
    } catch (e) {
      chyby.push(`${id}: ${e.message}`);
    }
  }
  return { hotovo, chyby };
}

// ---------- Automatická záloha dat ----------

export const NAZEV_SLOZKY_ZALOH = "Zálohy aplikace";

// Složka záloh: hledá se podle názvu (přednost má ta v hlavní složce, ale může být
// kdekoli na Disku); když neexistuje a smiZalozit=true, založí se v hlavní složce.
// NIKDY se nesdílí odkazem.
async function najitSlozkuZaloh(accessToken, smiZalozit) {
  const hlavniSlozkaId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  let slozky = hlavniSlozkaId ? await najitSlozkyPodleNazvu(NAZEV_SLOZKY_ZALOH, hlavniSlozkaId, accessToken) : [];
  if (!slozky || !slozky.length) slozky = await najitSlozkyKdekoli(NAZEV_SLOZKY_ZALOH, accessToken);
  if (slozky && slozky.length) return slozky[0].id;
  if (!smiZalozit) return null;
  if (!hlavniSlozkaId) throw new Error("Chybí GOOGLE_DRIVE_FOLDER_ID.");
  return ziskatNeboVytvoritSlozku(NAZEV_SLOZKY_ZALOH, hlavniSlozkaId, accessToken, { sdilet: false });
}

// Uloží zálohu jako soubor zaloha-dilna-RRRR-MM-DD.json. Když dnešní už existuje,
// přepíše ho (žádné duplicity při opakovaném spuštění). Pak odklidí staré denní
// zálohy do koše (viz zalohyKOdklizeni — měsíční zůstávají). Vrací info o záloze.
export async function ulozitZalohuNaDisk(obsah, datum, vybratKOdklizeni) {
  const accessToken = await getAccessToken();
  const slozkaId = await najitSlozkuZaloh(accessToken, true);
  const nazev = `zaloha-dilna-${datum}.json`;
  const bytes = Buffer.from(obsah, "utf-8");

  const existujici = await vypsatSlozku(accessToken, slozkaId);
  const dnesni = existujici.find((f) => f.name === nazev);
  let fileId = null;
  if (dnesni && (await prepsatSouborNaDrive(dnesni.id, bytes, "application/json"))) {
    fileId = dnesni.id;
  } else {
    const boundary = "dilnazaloha" + Date.now();
    const telo = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nazev, parents: [slozkaId], mimeType: "application/json" })}\r\n` +
          `--${boundary}\r\nContent-Type: application/json\r\n\r\n`,
        "utf-8"
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--`, "utf-8"),
    ]);
    const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": `multipart/related; boundary=${boundary}` },
      body: telo,
    });
    if (!res.ok) throw new Error(`Nahrání zálohy na Disk se nepovedlo: ${await res.text()}`);
    fileId = (await res.json()).id;
  }

  // Rotace — staré denní zálohy do koše (30 dní se dají obnovit), nikdy dnešní.
  let odklizeno = 0;
  const kOdklizeni = (vybratKOdklizeni ? vybratKOdklizeni(existujici) : []).filter((f) => f.name !== nazev);
  for (const f of kOdklizeni) {
    try {
      await driveFetch(accessToken, `files/${f.id}?fields=id`, { method: "PATCH", body: JSON.stringify({ trashed: true }) });
      odklizeno++;
    } catch (e) {
      console.error("Odklizení staré zálohy se nepovedlo:", f.name, e.message);
    }
  }
  return { fileId, nazev, velikost: bytes.length, odklizeno, odkaz: `https://drive.google.com/file/d/${fileId}/view` };
}

// Nejnovější záloha na Disku (nebo null, když složka záloh ještě neexistuje / je prázdná).
export async function posledniZalohaNaDisku() {
  const accessToken = await getAccessToken();
  const slozkaId = await najitSlozkuZaloh(accessToken, false);
  if (!slozkaId) return null;
  const q = `'${slozkaId}' in parents and trashed=false and name contains 'zaloha-dilna-'`;
  const data = await driveFetch(accessToken, `files?q=${encodeURIComponent(q)}&orderBy=modifiedTime desc&pageSize=1&fields=files(id,name,modifiedTime,size)`);
  const f = (data.files || [])[0];
  return f ? { nazev: f.name, cas: f.modifiedTime, velikost: Number(f.size || 0), odkaz: `https://drive.google.com/file/d/${f.id}/view` } : null;
}

// ---------- Vytěžování dokladů v aplikaci ----------

const NEPROHLEDAVAT = new Set([NAZEV_SLOZKY_ZPRACOVANE.toLowerCase(), "pro flexi"]);
const JE_DOKLAD = (f) =>
  f.mimeType !== "application/vnd.google-apps.folder" &&
  !/^application\/vnd\.google-apps\./.test(f.mimeType) &&
  !/\.json$/i.test(f.name) &&
  (/^(application\/pdf|image\/|application\/xml|text\/xml)/.test(f.mimeType) || /\.(pdf|isdoc|xml|jpe?g|png|webp|heic|heif)$/i.test(f.name));

// Složka faktur + její podsložky (zakázky), ze kterých se smí doklady číst. Krátce se pamatuje.
let cacheSlozekFaktur = { cas: 0, data: null };
async function slozkyFaktur(accessToken) {
  if (cacheSlozekFaktur.data && Date.now() - cacheSlozekFaktur.cas < 5 * 60 * 1000) return cacheSlozekFaktur.data;
  const korenId = await najitSlozkuFaktur(accessToken);
  if (!korenId) return null;
  const obsah = await vypsatSlozku(accessToken, korenId);
  const podslozky = obsah.filter((f) => f.mimeType === "application/vnd.google-apps.folder");
  const data = { korenId, obsah, podslozky };
  cacheSlozekFaktur = { cas: Date.now(), data };
  return data;
}

// Doklady (PDF, ISDOC, fotky) čekající ve složce faktur a v jejích podsložkách zakázek.
// Složky „Zpracované“ a „Pro Flexi“ se neprohledávají.
export async function vypsatDokladyKVytezeni() {
  const accessToken = await getAccessToken();
  cacheSlozekFaktur = { cas: 0, data: null };
  const sl = await slozkyFaktur(accessToken);
  if (!sl) return { slozkaNalezena: false, doklady: [] };
  const doklady = sl.obsah.filter(JE_DOKLAD).map((f) => ({ driveId: f.id, nazev: f.name, mime: f.mimeType, slozka: null, cisloZakazky: null, vytvoreno: f.createdTime }));
  for (const s of sl.podslozky) {
    if (NEPROHLEDAVAT.has(String(s.name).trim().toLowerCase())) continue;
    const soubory = await vypsatSlozku(accessToken, s.id);
    soubory.filter(JE_DOKLAD).forEach((f) =>
      doklady.push({ driveId: f.id, nazev: f.name, mime: f.mimeType, slozka: s.name, cisloZakazky: cisloZNazvuSlozky(s.name), vytvoreno: f.createdTime })
    );
  }
  doklady.sort((a, b) => String(a.vytvoreno).localeCompare(String(b.vytvoreno)));
  return { slozkaNalezena: true, doklady };
}

// Část souboru (rozsah bajtů) — jen pro soubory ve složce faktur (i ve „Zpracované“).
export async function stahnoutCastDokladu(fileId, od, doBajtu) {
  const accessToken = await getAccessToken();
  const meta = await driveFetch(accessToken, `files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,parents`);
  const sl = await slozkyFaktur(accessToken);
  const povolene = new Set(sl ? [sl.korenId, ...sl.podslozky.map((s) => s.id)] : []);
  if (!(meta.parents || []).some((p) => povolene.has(p))) {
    const err = new Error("Soubor není ve složce faktur.");
    err.status = 403;
    throw err;
  }
  const celkem = Number(meta.size) || 0;
  const konec = celkem ? Math.min(doBajtu, celkem - 1) : doBajtu;
  if (celkem && od >= celkem) return { bytes: Buffer.alloc(0), celkem, mime: meta.mimeType, nazev: meta.name };
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}`, Range: `bytes=${od}-${konec}` },
  });
  if (!res.ok && res.status !== 206) throw new Error(`Google Drive: stažení se nepovedlo (${res.status}).`);
  return { bytes: Buffer.from(await res.arrayBuffer()), celkem, mime: meta.mimeType, nazev: meta.name };
}
