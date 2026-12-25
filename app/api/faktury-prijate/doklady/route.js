import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { vypsatDokladyKVytezeni } from "@/lib/googleDrive";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// Seznam dokladů (PDF, ISDOC, fotky) ve složce faktur na Disku, které čekají na vytěžení.
// Jen čte, nic nemění.
export async function GET(request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const { data: userData, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });
  try {
    return NextResponse.json(await vypsatDokladyKVytezeni());
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Načtení seznamu z Disku se nepovedlo." }, { status: 500 });
  }
}
