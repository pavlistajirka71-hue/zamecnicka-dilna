import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { nacistVytezeneFaktury } from "@/lib/googleDrive";

export const maxDuration = 30;

// Vrátí faktury vytěžené Claudem ze složky "Faktury přijaté – ke zpracování" na Disku.
// Do databáze nic nezapisuje — to udělá aplikace (jen nové faktury, existující nepřepíše).
export async function GET(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });

  try {
    const { slozkaNalezena, soubory } = await nacistVytezeneFaktury();
    const faktury = [];
    const vadne = [];
    soubory.forEach((s) => {
      const seznam = s.obsah && Array.isArray(s.obsah.faktury) ? s.obsah.faktury : null;
      if (!seznam) vadne.push(s.nazev);
      else seznam.forEach((f) => faktury.push({ ...f, _zdroj: s.nazev }));
    });
    return NextResponse.json({ slozkaNalezena, faktury, vadne });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Načtení z Disku se nepovedlo." }, { status: 500 });
  }
}
