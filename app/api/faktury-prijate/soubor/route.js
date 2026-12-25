import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { stahnoutCastDokladu } from "@/lib/googleDrive";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_KUS = 3 * 1024 * 1024; // odpověď serveru na Vercelu smí mít max. ~4,5 MB

// Stáhne část dokladu z Disku (prohlížeč si soubor skládá po kouscích a vytěží ho sám).
export async function GET(request) {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const { data: userData, error } = await getSupabaseAdmin().auth.getUser(token);
  if (error || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });

  const p = request.nextUrl.searchParams;
  const id = p.get("id");
  const od = Math.max(0, Number(p.get("od")) || 0);
  const doBajtu = Math.min(Number(p.get("do")) || od + MAX_KUS - 1, od + MAX_KUS - 1);
  if (!id || !/^[\w-]{10,}$/.test(id)) return NextResponse.json({ error: "Chybí ID souboru." }, { status: 400 });
  try {
    const { bytes, celkem, mime } = await stahnoutCastDokladu(id, od, doBajtu);
    return new NextResponse(bytes, {
      status: 200,
      headers: { "Content-Type": "application/octet-stream", "X-Celkem": String(celkem), "X-Mime": mime || "", "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Stažení dokladu se nepovedlo." }, { status: err.status || 500 });
  }
}
