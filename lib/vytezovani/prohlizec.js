// Vytěžení dokladu přímo v prohlížeči — zdarma, bez cizích služeb.
//  • ISDOC (samostatný nebo vložený v PDF z Pohody apod.) -> přesná data
//  • PDF s textem -> text s polohou -> vytěžení podle štítků a součtů
//  • sken PDF nebo fotka účtenky -> rozpoznání textu (Tesseract, čeština) -> totéž
// Knihovny (pdf.js, Tesseract, česká data) leží na vlastním serveru aplikace ve
// /public/vytezovani (připraví je skript scripts/pripravit-vytezovani.mjs při instalaci).
import { vytezitIsdoc, jeIsdoc } from "./isdoc";
import { vytezitZRadku } from "./text";
import { sestavitRadky } from "./radky";
import { jeHeic, heicNaJpeg } from "../heic";

const ZAKLAD = "/vytezovani";
const KUS = 3 * 1024 * 1024; // stahování po 3 MB (limit odpovědi serveru)

// číslo zakázky v poznámce nebo položkách ISDOC („dle Vaší objednávky: Z-2026-0010-7“)
function zakazkaVPoznamce(v) {
  const text = [v.poznamka, ...(v.polozky || []).map((p) => p.popis)].join(" ");
  const nalez = [...new Set((text.match(/\bZ-\d{4}-\d{3,4}(?:-\d+)?\b/gi) || []).map((z) => z.toUpperCase()))];
  return nalez.length === 1 ? nalez[0] : null;
}

// ---------- stažení souboru z Disku přes server aplikace ----------

export async function stahnoutDoklad(driveId, hlavicky, onPrubeh) {
  const casti = [];
  let od = 0;
  let celkem = null;
  for (let pokus = 0; pokus < 50; pokus++) {
    const res = await fetch(`/api/faktury-prijate/soubor?id=${encodeURIComponent(driveId)}&od=${od}&do=${od + KUS - 1}`, { headers: hlavicky });
    if (!res.ok) {
      let msg = "Stažení dokladu se nepovedlo.";
      try {
        msg = (await res.json()).error || msg;
      } catch {
        /* nic */
      }
      throw new Error(msg);
    }
    celkem = Number(res.headers.get("x-celkem")) || celkem;
    const buf = new Uint8Array(await res.arrayBuffer());
    casti.push(buf);
    od += buf.length;
    onPrubeh?.(celkem ? Math.min(1, od / celkem) : null);
    if (!buf.length || (celkem && od >= celkem) || (!celkem && buf.length < KUS)) break;
  }
  const vysledek = new Uint8Array(casti.reduce((s, c) => s + c.length, 0));
  let pos = 0;
  casti.forEach((c) => {
    vysledek.set(c, pos);
    pos += c.length;
  });
  return vysledek;
}

// ---------- knihovny ----------

let pdfjsPromise = null;
function nacistPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import(/* webpackIgnore: true */ `${ZAKLAD}/pdf.min.mjs`).then((m) => {
      m.GlobalWorkerOptions.workerSrc = `${ZAKLAD}/pdf.worker.min.mjs`;
      return m;
    });
  }
  return pdfjsPromise;
}

let ocrWorkerPromise = null;
async function ocrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const T = await import(/* webpackIgnore: true */ `${ZAKLAD}/tesseract.esm.min.js`);
      const createWorker = T.createWorker || T.default?.createWorker;
      return createWorker("ces", 1, {
        workerPath: `${ZAKLAD}/worker.min.js`,
        corePath: `${ZAKLAD}/core`,
        langPath: `${ZAKLAD}/lang`,
        workerBlobURL: false,
        gzip: true,
      });
    })().catch((e) => {
      ocrWorkerPromise = null;
      throw e;
    });
  }
  return ocrWorkerPromise;
}

export async function ukoncitOcr() {
  if (!ocrWorkerPromise) return;
  try {
    const w = await ocrWorkerPromise;
    await w.terminate();
  } catch {
    /* nic */
  }
  ocrWorkerPromise = null;
}

// ---------- rozpoznání textu z obrázku ----------

function nacistObrazek(bytes, mime) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime || "image/jpeg" }));
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Obrázek se nepodařilo otevřít (podporované jsou JPG, PNG, WEBP a HEIC z iPhonu)."));
    };
    img.src = url;
  });
}

// Obrázek do plátna: zmenšit obří fotky (rychlost), malé zvětšit (čitelnost), případně otočit.
function naPlatno(zdroj, sirka, vyska, uhel = 0, cil = 2600, filtr = "grayscale(1) contrast(1.15)") {
  const delsi = Math.max(sirka, vyska);
  const meritko = Math.min(2, cil / delsi); // cca 2600 px na delší stranu — drobné písmo účtenek se pak čte líp
  const w = Math.round(sirka * meritko);
  const h = Math.round(vyska * meritko);
  const c = document.createElement("canvas");
  const otoceno = uhel === 90 || uhel === 270;
  c.width = otoceno ? h : w;
  c.height = otoceno ? w : h;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((uhel * Math.PI) / 180);
  ctx.imageSmoothingQuality = "high";
  ctx.filter = filtr;
  ctx.drawImage(zdroj, -w / 2, -h / 2, w, h);
  return c;
}

async function rozpoznatPlatno(platno, strana = 1) {
  const worker = await ocrWorker();
  const { data } = await worker.recognize(platno, {}, { blocks: true });
  const kousky = [];
  let radek = 0;
  let dobrych = 0;
  for (const b of data.blocks || [])
    for (const p of b.paragraphs || [])
      for (const l of p.lines || []) {
        radek++;
        for (const w of l.words || []) {
          if (!w.text || !w.text.trim() || w.confidence < 35) continue;
          if (w.confidence >= 75 && /\p{L}{3}|\d{2}/u.test(w.text)) dobrych++;
          kousky.push({ s: w.text, x: w.bbox.x0, y: w.bbox.y0, w: w.bbox.x1 - w.bbox.x0, h: w.bbox.y1 - w.bbox.y0, strana, radek: `${strana}-${radek}` });
        }
      }
  return { kousky, dobrych };
}

const odhadUctenky = (text) => !(/faktura/i.test(text) && /splatnost/i.test(text));

async function vytezitObrazek(bytes, mime, onStav, cisloZakazkyZeSlozky) {
  if (jeHeic(bytes)) {
    onStav?.("Převádím fotku z iPhonu (HEIC)…");
    bytes = new Uint8Array(await (await heicNaJpeg(bytes)).arrayBuffer());
    mime = "image/jpeg";
  }
  const img = await nacistObrazek(bytes, mime);
  const precist = async (uhel, cil, filtr) => {
    const { kousky, dobrych } = await rozpoznatPlatno(naPlatno(img, img.naturalWidth, img.naturalHeight, uhel, cil, filtr));
    const radky = sestavitRadky(kousky);
    const v = vytezitZRadku(radky, { jeUctenka: odhadUctenky(radky.map((r) => r.text).join("\n")), zFotky: true, cisloZakazkyZeSlozky });
    return { v, dobrych };
  };
  // 1) správné otočení: fotky bývají vzhůru nohama nebo na boku
  let nej = null;
  for (const uhel of [0, 180, 90, 270]) {
    onStav?.(uhel === 0 ? "Rozpoznávám text z fotky…" : `Zkouším fotku otočit o ${uhel}°…`);
    const r = { ...(await precist(uhel)), uhel };
    if (!nej || r.dobrych > nej.dobrych) nej = r;
    if (r.v.overeno || r.dobrych > 25) break;
  }
  // 2) co chybí nebo nesedí, zkusí se přečíst ještě s jiným zvětšením a kontrastem
  const pokusy = [nej.v];
  const hotovo = () => {
    const zakladni = pokusy.some((v) => v.overeno) && ["ico", "datum"].every((k) => pokusy.some((v) => v[k]));
    // jen kvůli číslu dokladu stačí jeden pokus navíc (na některých účtenkách prostě není)
    return zakladni && (pokusy.length > 1 || pokusy.some((v) => v.cislo && !/^účtenka /.test(v.cislo)));
  };
  for (const [cil, filtr] of [[2000, "none"], [3200, "grayscale(1) contrast(1.4)"], [1500, "grayscale(1)"]]) {
    if (hotovo()) break;
    onStav?.("Čtu fotku ještě jednou s jiným nastavením…");
    pokusy.push((await precist(nej.uhel, cil, filtr)).v);
  }
  return sloucitPokusy(pokusy);
}

// Z několika čtení jedné fotky složí výsledek: částky a položky z toho, kde výpočet sedí,
// ostatní údaje z prvního čtení, které je má.
function sloucitPokusy(pokusy) {
  const zaklad = pokusy.find((v) => v.overeno && v.polozky.length > 1) || pokusy.find((v) => v.overeno) || pokusy.find((v) => v.celkemBezDph) || pokusy[0];
  const v = { ...zaklad, zdrojVytezeni: "ocr" };
  for (const k of ["dodavatel", "ico", "dic", "vs", "datum", "duzp", "splatnost"]) if (!v[k]) v[k] = pokusy.map((x) => x[k]).find(Boolean) || v[k];
  const nahradni = (c) => !c || /^účtenka /.test(c);
  if (nahradni(v.cislo)) v.cislo = pokusy.map((x) => x.cislo).find((c) => !nahradni(c)) || v.cislo;
  // varování, která už po sloučení neplatí, pryč
  v.varovani = v.varovani.filter(
    (w) =>
      !(v.ico && /IČO dodavatele|Dodavatele doplň/.test(w)) &&
      !(v.datum && /datum vystavení/.test(w)) &&
      !(!nahradni(v.cislo) && /[Čč]íslo dokladu/.test(w))
  );
  return v;
}

// ---------- PDF ----------

async function vytezitPdf(bytes, onStav, cisloZakazkyZeSlozky) {
  const pdfjs = await nacistPdfjs();
  const doc = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
  try {
    // 1) vložený ISDOC (Pohoda, Money S3, ABRA… ho do PDF často přikládají)
    try {
      const prilohy = await doc.getAttachments();
      const seznam = prilohy instanceof Map ? [...prilohy.keys()] : Object.keys(prilohy || {});
      for (const klic of seznam) {
        if (!/\.isdoc$|\.xml$/i.test(klic)) continue;
        const obsah = await doc.getAttachmentContent(klic);
        const xml = new TextDecoder("utf-8").decode(obsah?.content || obsah);
        if (jeIsdoc(xml)) {
          const v = vytezitIsdoc(xml);
          v.zdrojVytezeni = "isdoc-v-pdf";
          v.cisloZakazky = cisloZakazkyZeSlozky || zakazkaVPoznamce(v);
          return v;
        }
      }
    } catch (e) {
      console.warn("Přílohy PDF:", e);
    }
    // 2) text z PDF
    const kousky = [];
    const stran = Math.min(doc.numPages, 6);
    for (let p = 1; p <= stran; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      for (const i of tc.items) {
        if (!i.str || !i.str.trim()) continue;
        const h = Math.abs(i.transform[3]) || Math.abs(i.height) || 8;
        kousky.push({ s: i.str, x: i.transform[4], y: vp.height - i.transform[5] - h, w: i.width, h, strana: p });
      }
    }
    const znaku = kousky.reduce((s, k) => s + k.s.trim().length, 0);
    if (znaku >= 80) {
      const v = vytezitZRadku(sestavitRadky(kousky), { cisloZakazkyZeSlozky });
      v.zdrojVytezeni = "pdf";
      return v;
    }
    // 3) sken bez textu -> vykreslit stránky a rozpoznat
    const vse = [];
    const ocrStran = Math.min(doc.numPages, 3);
    for (let p = 1; p <= ocrStran; p++) {
      onStav?.(`Sken bez textu — rozpoznávám stránku ${p}/${ocrStran}…`);
      const page = await doc.getPage(p);
      const vp1 = page.getViewport({ scale: 1 });
      const meritko = Math.min(3, 2400 / Math.max(vp1.width, vp1.height));
      const vp = page.getViewport({ scale: meritko });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
      const { kousky: k } = await rozpoznatPlatno(c, p);
      vse.push(...k);
    }
    const radky = sestavitRadky(vse);
    const text = radky.map((r) => r.text).join("\n");
    const v = vytezitZRadku(radky, { jeUctenka: odhadUctenky(text), zFotky: true, cisloZakazkyZeSlozky });
    v.zdrojVytezeni = "ocr";
    return v;
  } finally {
    doc.destroy?.();
  }
}

// ---------- hlavní vstup ----------

export async function vytezitDoklad(bytes, { nazev = "", mime = "", cisloZakazkyZeSlozky = null, onStav } = {}) {
  const jmeno = String(nazev).toLowerCase();
  const typ = String(mime).toLowerCase();
  if (/\.(isdoc|xml)$/.test(jmeno) || /xml/.test(typ)) {
    const xml = new TextDecoder("utf-8").decode(bytes);
    if (!jeIsdoc(xml)) throw new Error("XML soubor není faktura ISDOC.");
    const v = vytezitIsdoc(xml);
    v.cisloZakazky = cisloZakazkyZeSlozky || zakazkaVPoznamce(v);
    return v;
  }
  if (/\.pdf$/.test(jmeno) || typ === "application/pdf") {
    onStav?.("Čtu PDF…");
    return vytezitPdf(bytes, onStav, cisloZakazkyZeSlozky);
  }
  if (/^image\//.test(typ) || /\.(jpe?g|png|webp|bmp|gif|heic|heif)$/.test(jmeno) || jeHeic(bytes)) {
    return vytezitObrazek(bytes, typ, onStav, cisloZakazkyZeSlozky);
  }
  throw new Error("Tenhle typ souboru neumím vytěžit (umím PDF, ISDOC a fotky JPG/PNG).");
}
