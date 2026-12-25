// Čtení faktury ve formátu ISDOC (XML, český standard). Vrací stejný tvar jako textové
// vytěžení (viz text.js) — jen přesně, protože data jsou strojová.
import { XMLParser } from "fast-xml-parser";
import { zaokr2, MOJE_ICO } from "./cisla";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false, // čísla nechat jako text — "0308" nesmí přijít o nulu
  isArray: (jmeno) => ["InvoiceLine", "TaxSubTotal", "Payment", "Note"].includes(jmeno),
});

const txt = (v) => {
  if (v === undefined || v === null) return "";
  if (typeof v === "object") return txt(v["#text"]);
  return String(v).trim();
};
const num = (v) => {
  const n = Number(txt(v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};

export function jeIsdoc(text) {
  return /<Invoice[\s>][\s\S]*isdoc/i.test(String(text || "").slice(0, 3000));
}

export function vytezitIsdoc(xmlText) {
  const data = parser.parse(String(xmlText || ""));
  const inv = data.Invoice;
  if (!inv) throw new Error("Soubor není faktura ISDOC.");
  const dod = inv.AccountingSupplierParty?.Party || {};
  const adresa = dod.PostalAddress || {};
  const ico = txt(dod.PartyIdentification?.ID).replace(/\s/g, "");
  const dic = txt(dod.PartyTaxScheme?.CompanyID).replace(/\s/g, "");
  const odberatelIco = txt(inv.AccountingCustomerParty?.Party?.PartyIdentification?.ID).replace(/\s/g, "");

  const radky = (inv.InvoiceLines?.InvoiceLine || []).map((l) => {
    const q = l.InvoicedQuantity;
    const popis = [txt(l.Item?.Description), ...(l.Note || []).map(txt)].filter(Boolean).join(" – ");
    return {
      popis: popis || "(bez popisu)",
      mnozstvi: q === undefined ? null : num(q),
      jednotka: typeof q === "object" ? txt(q["@unitCode"]) : "",
      bezDph: zaokr2(num(l.LineExtensionAmount)),
      sDph: l.LineExtensionAmountTaxInclusive !== undefined ? zaokr2(num(l.LineExtensionAmountTaxInclusive)) : null,
      sazba: num(l.ClassifiedTaxCategory?.Percent),
    };
  });

  const sub = inv.TaxTotal?.TaxSubTotal || [];
  const dph = sub
    .map((s) => ({ sazba: num(s.TaxCategory?.Percent), zaklad: zaokr2(num(s.TaxableAmount)), dph: zaokr2(num(s.TaxAmount)) }))
    .filter((s) => s.zaklad || s.dph);
  const pdp = sub.some((s) => txt(s.TaxCategory?.LocalReverseChargeFlag) === "true");
  const mon = inv.LegalMonetaryTotal || {};
  const platba = (inv.PaymentMeans?.Payment || [])[0] || {};
  const det = platba.Details || {};
  const kod = txt(platba.PaymentMeansCode);
  const uhrada = { 10: "kartou", 42: "prevodem", 48: "kartou", 50: "dobirka", 97: "zapoctem" }[kod] || (det.ID ? "prevodem" : "");
  // Pravidlo MySteel: v hotovosti se neplatí — účtenky jsou vždy kartou.
  const notes = (inv.Note || []).map(txt).filter(Boolean);

  const varovani = [];
  if (odberatelIco && odberatelIco !== MOJE_ICO) varovani.push(`Odběratel na faktuře má IČO ${odberatelIco}, ne MySteel (${MOJE_ICO}).`);

  return {
    zdrojVytezeni: "isdoc",
    dodavatel: txt(dod.PartyName?.Name).replace(/\s+/g, " "),
    ico,
    dic,
    adresa: [txt(adresa.StreetName) + (txt(adresa.BuildingNumber) ? " " + txt(adresa.BuildingNumber) : ""), [txt(adresa.PostalZone), txt(adresa.CityName)].filter(Boolean).join(" ")]
      .filter((x) => x.trim())
      .join(", "),
    cislo: txt(inv.ID),
    vs: txt(det.VariableSymbol),
    datum: txt(inv.IssueDate) || null,
    duzp: txt(inv.TaxPointDate) || txt(inv.IssueDate) || null,
    splatnost: txt(det.PaymentDueDate) || null,
    mena: txt(inv.LocalCurrencyCode) || "CZK",
    celkemBezDph: zaokr2(num(mon.TaxExclusiveAmount)),
    celkemSDph: zaokr2(num(mon.PayableAmount) || num(mon.TaxInclusiveAmount)),
    zaokrouhleni: zaokr2(num(mon.PayableRoundingAmount)),
    dph,
    rezim: pdp ? "pdp" : "bezny",
    uhrada: uhrada === "hotove" ? "kartou" : uhrada,
    ucet: det.ID ? { cislo: txt(det.ID), banka: txt(det.BankCode), iban: txt(det.IBAN).replace(/\s/g, ""), bic: txt(det.BIC) } : null,
    ks: txt(det.ConstantSymbol),
    polozky: radky,
    poznamka: notes.join(" "),
    varovani,
  };
}
