// Fotky z iPhonu (HEIC/HEIF) -> JPEG, přímo v prohlížeči. Safari je umí samo, Chrome,
// Edge a Firefox ne — tam se použije knihovna libheif z vlastního serveru aplikace
// (/public/vytezovani, ~2 MB, stáhne se jen když je opravdu potřeba).

// Pozná HEIC podle obsahu (ne podle přípony — iPhone i Disk občas HEIC pojmenují .jpg).
export function jeHeic(bytes) {
  if (!bytes || bytes.length < 12) return false;
  const txt = (od, d) => String.fromCharCode(...bytes.subarray(od, od + d));
  if (txt(4, 4) !== "ftyp") return false;
  const velikost = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const konec = Math.min(bytes.length, velikost || 12, 256);
  const znacky = [txt(8, 4)];
  for (let i = 16; i + 4 <= konec; i += 4) znacky.push(txt(i, 4));
  if (znacky.some((z) => z === "avif" || z === "avis")) return false;
  return znacky.some((z) => /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(z));
}

let libPromise = null;
function nacistLibheif() {
  if (!libPromise) {
    libPromise = import(/* webpackIgnore: true */ "/vytezovani/libheif-bundle.mjs")
      .then((m) => m.default())
      .catch((e) => {
        libPromise = null;
        throw e;
      });
  }
  return libPromise;
}

async function pockatNaPripravu(lib) {
  if (lib.ready && typeof lib.ready.then === "function") await lib.ready;
  return lib;
}

// Vrátí JPEG (Blob). Otočení fotky řeší knihovna sama podle údajů v souboru.
export async function heicNaJpeg(bytes, kvalita = 0.92) {
  const lib = await pockatNaPripravu(await nacistLibheif());
  const obrazky = new lib.HeifDecoder().decode(bytes);
  if (!obrazky || !obrazky.length) throw new Error("Fotku HEIC se nepodařilo přečíst.");
  try {
    const img = obrazky.find((o) => o.is_primary?.()) || obrazky[0];
    const canvas = document.createElement("canvas");
    canvas.width = img.get_width();
    canvas.height = img.get_height();
    const ctx = canvas.getContext("2d");
    const data = ctx.createImageData(canvas.width, canvas.height);
    await new Promise((ok, chyba) => img.display(data, (v) => (v ? ok() : chyba(new Error("Fotku HEIC se nepodařilo převést.")))));
    ctx.putImageData(data, 0, 0);
    return await new Promise((ok, chyba) => canvas.toBlob((b) => (b ? ok(b) : chyba(new Error("Fotku HEIC se nepodařilo převést."))), "image/jpeg", kvalita));
  } finally {
    obrazky.forEach((o) => o.free?.());
  }
}
