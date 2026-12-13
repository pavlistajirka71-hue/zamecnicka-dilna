import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { nacistVytezeneFaktury, archivovatSouboryFaktur } from "@/lib/googleDrive";
import { idFaktury } from "@/lib/fakturyPrijate";

export const maxDuration = 30;

// Přesune do "faktury přijaté archiv/<rok>" soubory faktur, které už JSOU v aplikaci
// (v tabulce faktury_prijate), a vytěžovací JSON, jakmile jsou v aplikaci všechny jeho
// faktury. Co v aplikaci ještě není, zůstane ve složce "ke zpracování".
// Aplikace si sama ověří stav v databázi — nespoléhá na to, co pošle prohlížeč.
export async function POST(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Chybí přihlášení." }, { status: 401 });
  const supabaseAdmin = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(token);
  if (userError || !userData?.user) return NextResponse.json({ error: "Neplatné přihlášení." }, { status: 401 });

  try {
    const { slozkaNalezena, soubory } = await nacistVytezeneFaktury();
    if (!slozkaNalezena) return NextResponse.json({ presunuto: 0, preskoceno: 0, chyby: [], hotovo: true });

    const vsechnaId = [];
    soubory.forEach((s) => (Array.isArray(s.obsah?.faktury) ? s.obsah.faktury : []).forEach((f) => vsechnaId.push(idFaktury(f))));
    const vAplikaci = new Set();
    if (vsechnaId.length) {
      const { data, error } = await supabaseAdmin.from("faktury_prijate").select("id").in("id", vsechnaId);
      if (error) throw new Error(error.message);
      (data || []).forEach((r) => vAplikaci.add(r.id));
    }

    const kPresunu = [];
    soubory.forEach((s) => {
      const faktury = Array.isArray(s.obsah?.faktury) ? s.obsah.faktury : null;
      if (!faktury) return; // nečitelný JSON nechá být, ať si ho člověk prohlédne
      let vseVAplikaci = true;
      faktury.forEach((f) => {
        if (!vAplikaci.has(idFaktury(f))) {
          vseVAplikaci = false;
          return;
        }
        const rok = /^\d{4}/.test(f.datum || "") ? f.datum.slice(0, 4) : null;
        (Array.isArray(f.soubory) ? f.soubory : []).forEach((sb) => sb?.driveId && kPresunu.push({ driveId: sb.driveId, rok }));
      });
      // JSON až na konec — kdyby se nestihlo všechno, příští načtení ho najde a dokončí přesun
      if (vseVAplikaci) {
        const rok = /^\d{4}/.test(s.obsah?.vytvoreno || "") ? s.obsah.vytvoreno.slice(0, 4) : null;
        kPresunu.push({ driveId: s.driveId, rok, jeJson: true });
      }
    });
    kPresunu.sort((a, b) => (a.jeJson ? 1 : 0) - (b.jeJson ? 1 : 0));

    const vysledek = await archivovatSouboryFaktur(kPresunu);
    return NextResponse.json(vysledek);
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: err.message || "Přesun do archivu se nepovedl." }, { status: 500 });
  }
}
