// Server-only: jednorázově přesune soubory, které aplikace mezitím (kvůli výpadku/
// vypršení Google Drive) uložila záložně do Supabase Storage, na Google Drive —
// a v příslušné zakázce přepíše odkaz na nové místo. Spouští se ručně tlačítkem
// v aplikaci (Google Drive → Přesunout starší soubory), ne automaticky.
import { getSupabaseAdmin } from "./supabaseAdmin";
import { nahratNaGoogleDrive } from "./googleDrive";
import { nazevSlozkyZakazky } from "./theme";

const MIME_PODLE_BUCKETU = {
  uctenky: "image/jpeg",
  fotky: "image/jpeg",
  protokoly: "image/png",
  archivy: "application/pdf",
};

function jeSupabasePath(hodnota) {
  return typeof hodnota === "string" && hodnota && !hodnota.startsWith("http");
}

async function presunoutSoubor(supabaseAdmin, bucket, path, slozkaZakazky) {
  const { data, error } = await supabaseAdmin.storage.from(bucket).download(path);
  if (error || !data) throw new Error(`Stažení ${bucket}/${path} ze Supabase se nepovedlo.`);
  const bytes = Buffer.from(await data.arrayBuffer());
  const mimeType = MIME_PODLE_BUCKETU[bucket] || "application/octet-stream";
  const filename = path.split("/").pop();
  const result = await nahratNaGoogleDrive(bytes, filename, mimeType, slozkaZakazky);
  return mimeType.startsWith("image/") ? result.previewUrl : result.viewUrl;
}

// Kde všude mohou být odkazy na soubory: sloupec → [pole s cestou, bucket].
const SEZNAMY_ZAKAZKY = { uctenky: ["path", "uctenky"], fotky: ["path", "fotky"], archivy: ["url", "archivy"], naklady: ["fotoPath", "uctenky"] };
const SEZNAMY_POPTAVKY = { fotky: ["path", "fotky"] };

export async function presunoutNaDrive() {
  const supabaseAdmin = getSupabaseAdmin();
  const [{ data: orders, error }, { data: poptavky }] = await Promise.all([
    supabaseAdmin.from("orders").select("*"),
    supabaseAdmin.from("poptavky").select("*"),
  ]);
  if (error) throw new Error("Načtení zakázek se nepovedlo.");

  let presunuto = 0;
  let chyby = 0;
  const chybyDetail = [];
  const nahlasit = (kde, co, e) => {
    chyby++;
    chybyDetail.push(`${kde} — ${co}: ${e.message}`);
  };
  // Stejný soubor může být na víc místech (účtenka rozdělená mezi zakázky, fotka z poptávky
  // převzatá do zakázky) — přesune se jednou a nový odkaz dostanou všechna místa.
  const noveOdkazy = new Map();

  const zpracovatRadek = async (tabulka, radek, seznamy) => {
    const slozka = nazevSlozkyZakazky(radek);
    const presunout = async (bucket, cesta) => {
      if (!jeSupabasePath(cesta) || noveOdkazy.has(`${bucket}/${cesta}`)) return;
      try {
        noveOdkazy.set(`${bucket}/${cesta}`, await presunoutSoubor(supabaseAdmin, bucket, cesta, slozka));
        presunuto++;
      } catch (e) {
        nahlasit(radek.cislo, bucket, e);
      }
    };
    for (const [sloupec, [pole, bucket]] of Object.entries(seznamy)) for (const x of radek[sloupec] || []) await presunout(bucket, x?.[pole]);
    if (radek.protokol) await presunout("protokoly", radek.protokol.podpisPath);

    // Přesun chvíli trvá — do databáze se proto zapíšou jen změněné odkazy nad ČERSTVÝMI
    // daty, ať se nepřepíše nic, co mezitím někdo přidal.
    const sestavitZmenu = (r) => {
      const zmena = {};
      for (const [sloupec, [pole, bucket]] of Object.entries(seznamy)) {
        const novy = (r[sloupec] || []).map((x) => (noveOdkazy.has(`${bucket}/${x?.[pole]}`) ? { ...x, [pole]: noveOdkazy.get(`${bucket}/${x[pole]}`) } : x));
        if (novy.some((x, i) => x !== r[sloupec][i])) zmena[sloupec] = novy;
      }
      const podpis = noveOdkazy.get(`protokoly/${r.protokol?.podpisPath}`);
      if (podpis) zmena.protokol = { ...r.protokol, podpisPath: podpis };
      return zmena;
    };
    if (!Object.keys(sestavitZmenu(radek)).length) return;
    const { data: ted, error: chybaCteni } = await supabaseAdmin.from(tabulka).select("*").eq("id", radek.id).single();
    if (chybaCteni) return nahlasit(radek.cislo, "uložení nových odkazů se nepovedlo", chybaCteni);
    const zmena = sestavitZmenu(ted);
    if (!Object.keys(zmena).length) return;
    const { error: chybaZapisu } = await supabaseAdmin.from(tabulka).update(zmena).eq("id", radek.id);
    if (chybaZapisu) nahlasit(radek.cislo, "uložení nových odkazů se nepovedlo", chybaZapisu);
  };

  for (const o of orders) await zpracovatRadek("orders", o, SEZNAMY_ZAKAZKY);
  for (const p of poptavky || []) await zpracovatRadek("poptavky", p, SEZNAMY_POPTAVKY);

  return { presunuto, chyby, chybyDetail: chybyDetail.slice(0, 20) };
}
