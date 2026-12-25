// Poskládá kousky textu s polohou (z PDF nebo z rozpoznání fotky) do řádků a buněk.
// Vstup: [{ s, x, y, w, h, strana }] — y roste směrem dolů (horní okraj kousku).
// Výstup: [{ strana, y, h, bunky: [{ s, x, x2 }], text }] seřazené shora dolů.
import { opravitKodovani, prevestKodovani, slepitProlozene } from "./cisla";

// "Fakt.sumaFakt.suma" (tučné písmo tištěné dvakrát přes sebe) -> "Fakt.suma"
function bezZdvojeni(s) {
  const t = String(s);
  if (t.length >= 4 && t.length % 2 === 0) {
    const pul = t.length / 2;
    if (t.slice(0, pul) === t.slice(pul)) return t.slice(0, pul);
  }
  return t;
}

export function sestavitRadky(kousky) {
  const platne = (kousky || []).filter((k) => k && typeof k.s === "string" && k.s.trim());
  // oprava kódování se rozhoduje pro celý doklad najednou
  const celyText = platne.map((k) => k.s).join(" ");
  const opravit = opravitKodovani(celyText) !== celyText;
  const prevedene = platne.map((k) => ({ ...k, s: opravit ? prevestKodovani(k.s) : k.s, h: k.h || 8, strana: k.strana || 1 }));

  const radky = [];
  const podleStran = new Map();
  prevedene.forEach((k) => {
    if (!podleStran.has(k.strana)) podleStran.set(k.strana, []);
    podleStran.get(k.strana).push(k);
  });
  [...podleStran.keys()]
    .sort((a, b) => a - b)
    .forEach((strana) => {
      const ks = podleStran.get(strana).sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
      const skupiny = [];
      // rozpoznaná fotka už má řádky určené (i šikmé) — pak se seskupuje podle nich
      if (ks.every((k) => k.radek !== undefined && k.radek !== null)) {
        const mapa = new Map();
        for (const k of ks) {
          if (!mapa.has(k.radek)) mapa.set(k.radek, { stred: k.y + k.h / 2, h: k.h, kousky: [] });
          mapa.get(k.radek).kousky.push(k);
        }
        mapa.forEach((g) => {
          g.stred = Math.min(...g.kousky.map((k) => k.y + k.h / 2));
          g.h = Math.max(...g.kousky.map((k) => k.h));
          skupiny.push(g);
        });
      } else for (const k of ks) {
        const stred = k.y + k.h / 2;
        const sk = skupiny.find((g) => Math.abs(g.stred - stred) <= Math.max(2, Math.min(g.h, k.h) * 0.45));
        if (sk) {
          sk.kousky.push(k);
          sk.stred = (sk.stred * (sk.kousky.length - 1) + stred) / sk.kousky.length;
        } else skupiny.push({ stred, h: k.h, kousky: [k] });
      }
      skupiny.sort((a, b) => a.stred - b.stred);
      for (const g of skupiny) {
        g.kousky.sort((a, b) => a.x - b.x);
        const bunky = [];
        for (const k of g.kousky) {
          const posl = bunky[bunky.length - 1];
          const mezera = posl ? k.x - posl.x2 : Infinity;
          if (posl && mezera < k.h * 0.9) {
            posl.s += (mezera > k.h * 0.12 ? " " : "") + k.s;
            posl.x2 = Math.max(posl.x2, k.x + k.w);
          } else bunky.push({ s: k.s, x: k.x, x2: k.x + k.w });
        }
        const ciste = bunky
          .map((b) => ({ ...b, s: bezZdvojeni(slepitProlozene(b.s.replace(/\s+/g, " ").trim())) }))
          .filter((b) => b.s);
        if (!ciste.length) continue;
        radky.push({ strana, y: g.stred, h: g.h, bunky: ciste, text: ciste.map((b) => b.s).join("   ") });
      }
    });
  return radky;
}
