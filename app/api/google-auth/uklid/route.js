import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { srovnatSlozkyZakazek } from "@/lib/googleDrive";
import { jeSA } from "@/lib/role";

export const maxDuration = 60;

// Jednorázový úklid složek zakázek na Google Disku. Body: { provest: true|false }.
// provest=false (výchozí) jen vrátí, co by se udělalo.
export async function POST(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });
  if (!(await jeSA(supabaseAdmin, userData.user.id))) {
    return NextResponse.json({ error: "Srovnat složky smí jen správce (role sa)." }, { status: 403 });
  }

  let body = {};
  try {
    body = await request.json();
  } catch (e) {
    body = {};
  }
  try {
    const { data: orders, error } = await supabaseAdmin.from("orders").select("id,cislo,zakaznik");
    if (error) throw new Error(error.message);
    const vysledek = await srovnatSlozkyZakazek({ provest: body.provest === true, orders: orders || [] });
    return NextResponse.json(vysledek);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Úklid se nepovedl." }, { status: 500 });
  }
}
