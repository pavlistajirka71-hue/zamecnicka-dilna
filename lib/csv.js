// Čtení CSV: správně si poradí s hodnotami v uvozovkách (středník, čárka, uvozovky
// i nový řádek uvnitř textu) a s kódováním Windows-1250, ve kterém ukládá český Excel.

export async function precistTextSouboru(file) {
  const bajty = new Uint8Array(await file.arrayBuffer());
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bajty);
  } catch (e) {
    return new TextDecoder("windows-1250").decode(bajty);
  }
}

// Vrátí pole řádků, každý řádek je pole textů. Prázdné řádky vynechá.
export function rozdelitCsv(text) {
  const t = String(text || "").replace(/^\uFEFF/, "");
  const prvni = t.slice(0, t.search(/\r?\n/) < 0 ? t.length : t.search(/\r?\n/)).replace(/"[^"]*"/g, "");
  const oddelovac = prvni.includes(";") ? ";" : prvni.includes("\t") ? "\t" : ",";
  const radky = [];
  let radek = [];
  let bunka = "";
  let vUvozovkach = false;
  const konecRadku = () => {
    radek.push(bunka.trim());
    if (radek.some((b) => b !== "")) radky.push(radek);
    radek = [];
    bunka = "";
  };
  for (let i = 0; i < t.length; i++) {
    const z = t[i];
    if (vUvozovkach) {
      if (z === '"' && t[i + 1] === '"') {
        bunka += '"';
        i++;
      } else if (z === '"') vUvozovkach = false;
      else bunka += z;
    } else if (z === '"' && bunka.trim() === "") {
      bunka = "";
      vUvozovkach = true;
    } else if (z === oddelovac) {
      radek.push(bunka.trim());
      bunka = "";
    } else if (z === "\n") konecRadku();
    else if (z !== "\r") bunka += z;
  }
  if (bunka !== "" || radek.length) konecRadku();
  return radky;
}
