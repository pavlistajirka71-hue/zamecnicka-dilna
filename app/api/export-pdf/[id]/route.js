import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { generovatPdfZakazky } from "@/lib/orderPdf";
import { nahratFotkuNaServeru, jeGoogleDriveNastaveny } from "@/lib/photoUpload";
import { idSouboruZDriveUrl, prepsatSouborNaDrive } from "@/lib/googleDrive";
import { uid, todayISO, nazevSlozkyZakazky } from "@/lib/theme";

export async function POST(request, { params }) {
  const { id } = await params; // Next.js 15: params je Promise

  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });

  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) {
    return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });
  }

  const [{ data: order, error: orderError }, { data: nastaveniRow }] = await Promise.all([
    supabaseAdmin.from("orders").select("*").eq("id", id).maybeSingle(),
    supabaseAdmin.from("nastaveni").select("*").eq("id", 1).maybeSingle(),
  ]);
  if (orderError || !order) return NextResponse.json({ error: "Zakázka nenalezena." }, { status: 404 });

  const nastaveni = nastaveniRow || {};

  try {
    const pdfBuffer = await generovatPdfZakazky(order, nastaveni, supabaseAdmin);
    const filename = `archiv-${order.cislo}.pdf`;
    const archivy = order.archivy || [];

    // Zakázka má jeden archivní PDF, který se při každém dalším vygenerování AKTUALIZUJE
    // (přepíše se obsah téhož souboru na Disku — stejný odkaz, starší verze zůstanou
    // v historii verzí souboru na Disku). Nový soubor vznikne jen poprvé, nebo když
    // původní soubor na Disku už není (smazaný, Disk odpojený…). Starší archivy z doby
    // před touto úpravou zůstávají v seznamu beze změny.
    let noveArchivy = null;
    const posledniNaDrive = archivy.find((a) => idSouboruZDriveUrl(a.url));
    if (posledniNaDrive && (await jeGoogleDriveNastaveny())) {
      const prepsano = await prepsatSouborNaDrive(idSouboruZDriveUrl(posledniNaDrive.url), pdfBuffer, "application/pdf", filename);
      if (prepsano) {
        const aktualizovany = { ...posledniNaDrive, datum: todayISO(), aktualizovano: new Date().toISOString() };
        noveArchivy = [aktualizovany, ...archivy.filter((a) => a.id !== posledniNaDrive.id)];
      }
    }
    if (!noveArchivy) {
      const url = await nahratFotkuNaServeru(pdfBuffer, filename, "application/pdf", "archivy", nazevSlozkyZakazky(order));
      noveArchivy = [{ id: uid(), datum: todayISO(), url }, ...archivy];
    }
    const { data: updated, error: updateError } = await supabaseAdmin
      .from("orders")
      .update({ archivy: noveArchivy })
      .eq("id", id)
      .select()
      .single();
    if (updateError) throw updateError;

    return NextResponse.json({ order: updated });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "Vygenerování nebo uložení PDF se nepovedlo." }, { status: 500 });
  }
}
