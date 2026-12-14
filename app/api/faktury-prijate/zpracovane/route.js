import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { presunoutDoZpracovanych } from "@/lib/googleDrive";
import { jeGoogleDriveNastaveny } from "@/lib/photoUpload";

export const maxDuration = 60;

// Přesune soubory vyřízených faktur (a načtené soubory s vytěženými daty) do podsložky
// „Zpracované“. Body: { fileIds: [driveId] }. Nic nemaže.
export async function POST(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });

  let body = {};
  try {
    body = await request.json();
  } catch (e) {
    body = {};
  }
  const fileIds = Array.isArray(body.fileIds) ? body.fileIds.filter((x) => typeof x === "string" && /^[\w-]{10,}$/.test(x)).slice(0, 300) : [];
  if (!fileIds.length) return NextResponse.json({ hotovo: [], chyby: [] });
  try {
    if (!(await jeGoogleDriveNastaveny())) return NextResponse.json({ error: "Google Disk není propojený." }, { status: 400 });
    return NextResponse.json(await presunoutDoZpracovanych(fileIds));
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Přesun souborů se nepovedl." }, { status: 500 });
  }
}
