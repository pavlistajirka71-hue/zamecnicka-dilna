// Zkopíruje knihovny pro vytěžování dokladů (pdf.js, Tesseract + česká data) z node_modules
// do public/vytezovani, odkud si je prohlížeč stáhne z vlastního serveru aplikace
// (žádná cizí služba ani CDN). Spouští se samo po `npm install` a před `npm run build`.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const koren = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nm = (...p) => path.join(koren, "node_modules", ...p);
const cil = path.join(koren, "public", "vytezovani");

const soubory = [
  [nm("pdfjs-dist", "legacy", "build", "pdf.min.mjs"), "pdf.min.mjs"],
  [nm("pdfjs-dist", "legacy", "build", "pdf.worker.min.mjs"), "pdf.worker.min.mjs"],
  [nm("libheif-js", "libheif-wasm", "libheif-bundle.mjs"), "libheif-bundle.mjs"],
  [nm("tesseract.js", "dist", "tesseract.esm.min.js"), "tesseract.esm.min.js"],
  [nm("tesseract.js", "dist", "worker.min.js"), "worker.min.js"],
  [nm("tesseract.js-core", "tesseract-core-lstm.wasm.js"), "core/tesseract-core-lstm.wasm.js"],
  [nm("tesseract.js-core", "tesseract-core-simd-lstm.wasm.js"), "core/tesseract-core-simd-lstm.wasm.js"],
  [nm("tesseract.js-core", "tesseract-core-relaxedsimd-lstm.wasm.js"), "core/tesseract-core-relaxedsimd-lstm.wasm.js"],
  [nm("@tesseract.js-data", "ces", "4.0.0_best_int", "ces.traineddata.gz"), "lang/ces.traineddata.gz"],
];

let chyba = false;
for (const [zdroj, kam] of soubory) {
  const k = path.join(cil, kam);
  try {
    fs.mkdirSync(path.dirname(k), { recursive: true });
    fs.copyFileSync(zdroj, k);
  } catch (e) {
    chyba = true;
    console.warn(`[vytezovani] Nepodařilo se připravit ${kam}: ${e.message}`);
  }
}
console.log(chyba ? "[vytezovani] Některé soubory chybí — vytěžování fotek/PDF nemusí fungovat." : "[vytezovani] Knihovny pro vytěžování připraveny v public/vytezovani.");
