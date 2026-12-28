// Automatická záloha dat aplikace (server-only).
//
// Formát je stejný jako ruční záloha v aplikaci (ZalohaPanel, typ "zamecnictvi-app-zaloha"),
// takže noční zálohu jde obnovit tlačítkem „Nahrát a obnovit ze zálohy“.
// Do databáze se při záloze NIC nezapisuje — jen se čte.
// Záměrně se NEzálohuje tabulka google_drive_auth (přihlašovací klíč ke Google Disku).

const STRANKA = 1000; // Supabase vrací max. 1000 řádků na dotaz — čte se po stránkách

async function nacistVse(supabaseAdmin, tabulka, razeni) {
  const vse = [];
  for (let od = 0; ; od += STRANKA) {
    let dotaz = supabaseAdmin.from(tabulka).select("*").range(od, od + STRANKA - 1);
    if (razeni) dotaz = dotaz.order(razeni, { ascending: true });
    const { data, error } = await dotaz;
    if (error) throw new Error(`Tabulka ${tabulka}: ${error.message}`);
    vse.push(...(data || []));
    if (!data || data.length < STRANKA) break;
  }
  return vse;
}

// Tabulka, která v databázi ještě není (nespuštěná aktualizace SQL), zálohu neshodí.
// Jiná chyba (než chybějící tabulka) se zapíše do varovani, ať je vidět, že záloha není úplná.
async function nacistNepovinne(supabaseAdmin, tabulka, razeni, varovani) {
  try {
    return await nacistVse(supabaseAdmin, tabulka, razeni);
  } catch (e) {
    if (varovani && !/does not exist|schema cache/i.test(e.message)) varovani.push(tabulka);
    else if (varovani && /column/i.test(e.message)) varovani.push(tabulka);
    console.error(`Záloha: tabulku ${tabulka} se nepovedlo načíst (${e.message}) — pokračuji bez ní.`);
    return null;
  }
}

// Seznam uživatelů (jen e-mail, jméno a role — žádná hesla). Slouží k tomu, aby po
// havárii bylo jasné, koho znovu založit. Zpět do databáze se z něj nic neobnovuje.
async function nacistUzivatele(supabaseAdmin) {
  try {
    const role = (await nacistNepovinne(supabaseAdmin, "uzivatele_role")) || [];
    const roleMap = new Map(role.map((r) => [r.user_id, r.role]));
    const uzivatele = [];
    for (let strana = 1; strana < 50; strana++) {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page: strana, perPage: 200 });
      if (error) throw error;
      const users = data?.users || [];
      users.forEach((u) =>
        uzivatele.push({
          email: u.email,
          jmeno: u.user_metadata?.jmeno || u.user_metadata?.name || null,
          role: roleMap.get(u.id) || "user",
          vytvoren: u.created_at,
        })
      );
      if (users.length < 200) break;
    }
    return uzivatele;
  } catch (e) {
    console.error("Záloha: seznam uživatelů se nepovedlo načíst:", e.message);
    return null;
  }
}

export async function sestavitZalohu(supabaseAdmin) {
  const varovani = [];
  const [orders, poptavky, dodavatele, odberatele, nastaveniRadky, materialHistory, fakturyPrijate, organizace, ukoly, uzivatele, cisloPocitadlo, poptavkyPocitadlo] =
    await Promise.all([
      nacistVse(supabaseAdmin, "orders", "id"),
      nacistNepovinne(supabaseAdmin, "poptavky", "id", varovani),
      nacistNepovinne(supabaseAdmin, "dodavatele", "nazev", varovani),
      nacistNepovinne(supabaseAdmin, "odberatele", "id", varovani),
      nacistNepovinne(supabaseAdmin, "nastaveni", undefined, varovani),
      nacistNepovinne(supabaseAdmin, "material_history", "nazev", varovani),
      nacistNepovinne(supabaseAdmin, "faktury_prijate", "id", varovani),
      nacistNepovinne(supabaseAdmin, "organizace", "ico", varovani),
      nacistNepovinne(supabaseAdmin, "ukoly", "id", varovani),
      nacistUzivatele(supabaseAdmin),
      nacistNepovinne(supabaseAdmin, "cislo_pocitadlo", undefined, varovani),
      nacistNepovinne(supabaseAdmin, "poptavky_pocitadlo", undefined, varovani),
    ]);
  const nastaveni = (nastaveniRadky || []).find((r) => r.id === 1) || (nastaveniRadky || [])[0] || null;
  return {
    typ: "zamecnictvi-app-zaloha",
    varovani, // tabulky, které se nepovedlo načíst (prázdné = záloha je úplná)
    verze: 2,
    zdroj: "automaticka-nocni-zaloha",
    vytvoreno: new Date().toISOString(),
    orders,
    poptavky: poptavky || [],
    dodavatele: dodavatele || [],
    odberatele: odberatele || [],
    nastaveni,
    materialHistory: materialHistory || [],
    fakturyPrijate: fakturyPrijate || [],
    organizace: organizace || [],
    ukoly: ukoly || [],
    // jen pro informaci (obnova je nepoužívá):
    uzivatele: uzivatele || [],
    pocitadla: { zakazky: cisloPocitadlo || [], poptavky: poptavkyPocitadlo || [] },
    souhrn: {
      zakazek: orders.length,
      poptavek: (poptavky || []).length,
      odberatelu: (odberatele || []).length,
      dodavatelu: (dodavatele || []).length,
      fakturPrijatych: (fakturyPrijate || []).length,
      ukolu: (ukoly || []).length,
      uzivatelu: (uzivatele || []).length,
    },
  };
}

// Které denní zálohy se mají odklidit: drží se posledních `dnu` dní + navždy záloha
// z 1. dne každého měsíce. Názvy: zaloha-dilna-RRRR-MM-DD.json
export function zalohyKOdklizeni(soubory, dnes, dnu = 60) {
  const hranice = new Date(`${dnes}T00:00:00Z`);
  hranice.setUTCDate(hranice.getUTCDate() - dnu);
  return soubory.filter((s) => {
    const m = /^zaloha-dilna-(\d{4})-(\d{2})-(\d{2})\.json$/.exec(s.name || "");
    if (!m) return false; // cizí soubory ve složce nechá být
    if (m[3] === "01") return false; // měsíční záloha zůstává navždy
    return new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`) < hranice;
  });
}

// Datum v Praze (RRRR-MM-DD) — záloha ve 3:00 v noci má nést dnešní datum.
export function dnesVPraze(cas = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Prague", year: "numeric", month: "2-digit", day: "2-digit" }).format(cas);
}
