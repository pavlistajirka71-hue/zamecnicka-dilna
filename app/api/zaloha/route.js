import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { overitPrihlaseni } from "@/lib/role";
import { sestavitZalohu, zalohyKOdklizeni, dnesVPraze } from "@/lib/zaloha";
import { ulozitZalohuNaDisk, posledniZalohaNaDisku } from "@/lib/googleDrive";
import { jeGoogleDriveNastaveny } from "@/lib/photoUpload";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Automatická noční záloha dat na Google Disk.
//  GET  s hlavičkou Authorization: Bearer <CRON_SECRET>  → spustí zálohu (volá Vercel Cron, viz vercel.json)
//  GET  přihlášeného uživatele                            → vrátí info o poslední záloze
//  POST přihlášeného uživatele                            → spustí zálohu hned („Zálohovat teď“)
// Do databáze se nic nezapisuje — jen se čte.

async function provestZalohu() {
  if (!(await jeGoogleDriveNastaveny())) throw new Error("Google Disk není propojený — zálohu není kam uložit.");
  const supabaseAdmin = getSupabaseAdmin();
  const zaloha = await sestavitZalohu(supabaseAdmin);
  const datum = dnesVPraze();
  const vysledek = await ulozitZalohuNaDisk(JSON.stringify(zaloha), datum, (soubory) => zalohyKOdklizeni(soubory, datum, 60));
  return { ok: true, datum, ...vysledek, souhrn: zaloha.souhrn, varovani: zaloha.varovani };
}

function jeVolaniCronu(request) {
  const tajemstvi = process.env.CRON_SECRET;
  return !!tajemstvi && request.headers.get("authorization") === `Bearer ${tajemstvi}`;
}

export async function GET(request) {
  try {
    if (jeVolaniCronu(request)) {
      const v = await provestZalohu();
      console.log("Noční záloha hotová:", v.nazev, v.velikost, "B, odklizeno", v.odklizeno);
      return NextResponse.json(v);
    }
    const uzivatel = await overitPrihlaseni(getSupabaseAdmin(), request);
    if (!uzivatel) return NextResponse.json({ error: "Nepovolený přístup." }, { status: 401 });
    const posledni = (await jeGoogleDriveNastaveny()) ? await posledniZalohaNaDisku() : null;
    return NextResponse.json({ posledni, cronNastaven: !!process.env.CRON_SECRET });
  } catch (err) {
    console.error("Záloha:", err);
    return NextResponse.json({ ok: false, error: err.message || "Záloha se nepovedla." }, { status: 500 });
  }
}

export async function POST(request) {
  const uzivatel = await overitPrihlaseni(getSupabaseAdmin(), request);
  if (!uzivatel) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  try {
    return NextResponse.json(await provestZalohu());
  } catch (err) {
    console.error("Záloha:", err);
    return NextResponse.json({ ok: false, error: err.message || "Záloha se nepovedla." }, { status: 500 });
  }
}
