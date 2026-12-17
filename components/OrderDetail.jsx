"use client";
import { useMemo, useState, useEffect, useRef } from "react";
import { Calculator, Pencil, Trash2, Truck, CheckCircle2, FileSignature, Camera, Wallet, TrendingUp, TrendingDown, FileDown, Phone, Mail, ArrowUpRight, Plus, Copy, X, MapPin } from "lucide-react";
import { supabase } from "@/lib/supabaseClient";
import {
  C,
  FONTS,
  STATUSES,
  computeKalkulaceCelkem,
  computeNakladyZakazky,
  normalizovatKalkulaci,
  souhrnPodzakazek,
  nabidkaPracovniku,
  DPH_SAZBA,
  fmtMoney,
  fmtDate,
  isOverdue, fmtCislo, seznamMaterialuKObjednani, fmtDatumCas, kdoZapsal } from "@/lib/theme";
import MaterialChecklist from "./MaterialChecklist";
import { Button, SectionLabel, StampBadge, Modal, Field, TextInput, AutoCompleteTextInput, TextInputSNabidkou, Select, iconBtnStyle } from "./ui";
import ReceiptThumbnail from "./ReceiptThumbnail";
import PhotoThumbnail from "./PhotoThumbnail";

const ZAKLADNI_ZALOZKY = [
  { key: "prace", label: "Práce a jízdy" },
  { key: "material", label: "Materiál" },
  { key: "dokumenty", label: "Dokumenty" },
  { key: "naklady", label: "Vyhodnocení" },
];

export default function OrderDetail({
  order,
  orders,
  nastaveni,
  mojeRole,
  onSave,
  onZmenaStavu,
  onZmenitDilciPole,
  onDelete,
  onEdit,
  onOpenKalkulace,
  onOpenNabidka,
  onOpenPoptavka,
  onOpenProtokol,
  onOpenFotka,
  onOpenNaklady,
  onEditPrace,
  onGeneratePdf,
  generatingPdf,
  onOpenOrder,
  uzivatele,
  onAddPodzakazka,
  onDuplikovat,
  onZmenitChecklist,
  onSmazatFotku,
  onZapsatJizdu,
  onSmazatNaklad,
  pocatecniZalozka,
  mujEmail,
  onClose,
}) {
  const [viewPhoto, setViewPhoto] = useState(null);
  const jsemSA = mojeRole === "sa";
  const jeHlavniZakazka = !order.nadrazenaZakazkaId;
  const podzakazky = useMemo(() => (orders || []).filter((o) => o.nadrazenaZakazkaId === order.id), [orders, order.id]);
  const nadrazenaZakazka = useMemo(() => (orders || []).find((o) => o.id === order.nadrazenaZakazkaId), [orders, order.nadrazenaZakazkaId]);
  // Kalkulaci (i jen k nahlédnutí) vidí jen správce — pro roli Uživatel se ta záložka
  // vůbec nezobrazí.
  // Jízdy = náklady označené "Jízda" (stejné záznamy, které ukazuje kalendář a report jízd)
  const jizdyZakazky = useMemo(
    () => (order.naklady || []).filter((n) => n.jeJizda).sort((a, b) => ((a.datum || "") < (b.datum || "") ? 1 : -1)),
    [order.naklady]
  );
  const dopravaCelkem = jizdyZakazky.reduce((s, n) => s + (Number(n.castka) || 0), 0);
  const ZALOZKY = [
    ...ZAKLADNI_ZALOZKY,
    ...(jsemSA ? [{ key: "kalkulace", label: "Kalkulace" }] : []),
    ...(jeHlavniZakazka ? [{ key: "podzakazky", label: `Podzakázky${podzakazky.length ? ` (${podzakazky.length})` : ""}` }] : []),
  ];
  // Jízdy jsou ve stejné záložce jako práce; z kalendáře se rovnou odroluje na jízdy
  const [tab, setTab] = useState(pocatecniZalozka === "jizdy" ? "prace" : pocatecniZalozka || "prace");
  const jizdyRef = useRef(null);
  useEffect(() => {
    if (pocatecniZalozka === "jizdy" && jizdyRef.current) {
      setTimeout(() => jizdyRef.current && jizdyRef.current.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    }
  }, [pocatecniZalozka]);
  // Aplikace blokuje rychlé opakované klikání na tlačítka stavu — dokud předchozí
  // požadavek nedoběhne, aplikace neposílá žádný další. Bez tohohle by dvě rychlé
  // kliknutí za sebou mohly poslat dva souběžné požadavky, které by se mohly
  // navzájem přepsat v nesprávném pořadí.
  const [menimStav, setMenimStav] = useState(false);
  const [editujiciPrace, setEditujiciPrace] = useState(null);
  const [praceForm, setPraceForm] = useState({ datum: "", typ: "dilna", hodiny: "", pracovnik: "", popis: "" });
  const polozkyKalkulace = normalizovatKalkulaci(order.kalkulace);
  const nakladyVysledek = computeNakladyZakazky(order, nastaveni);
  const maMaterial = polozkyKalkulace.some((p) => (p.materialy || []).length > 0);
  const navrhyPopisuPrace = useMemo(() => {
    const unikatni = new Set();
    (order.prace || []).forEach((p) => {
      if (p.popis && p.popis.trim()) unikatni.add(p.popis.trim());
    });
    return Array.from(unikatni);
  }, [order.prace]);

  return (
    <div>
      {nadrazenaZakazka && (
        <button
          onClick={() => onOpenOrder(nadrazenaZakazka)}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            background: C.paper,
            border: `1px solid ${C.line}`,
            borderRadius: 6,
            padding: "8px 12px",
            marginBottom: 14,
            fontSize: 13,
            color: C.steel,
            cursor: "pointer",
            width: "100%",
            textAlign: "left",
          }}
        >
          <ArrowUpRight size={15} /> Patří pod hlavní zakázku <strong>{nadrazenaZakazka.cislo}</strong> — {nadrazenaZakazka.zakaznik}
        </button>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 20, fontWeight: 600 }}>{order.zakaznik}</div>
          <div style={{ color: C.inkSoft, fontSize: 14 }}>{order.popis}</div>
          {(order.zakaznikIdentifikace || order.ico) && (() => {
            // Adresa / identifikace zákazníka. Řádky s DIČ/IČO se do hledání na mapě nedávají.
            const radky = (order.zakaznikIdentifikace || "").split("\n").map((r) => r.trim()).filter(Boolean);
            const adresa = radky.filter((r) => !/^(DIČ|DIC|IČO?|ICO?)\b/i.test(r)).join(", ");
            return (
              <div style={{ display: "flex", gap: 6, alignItems: "flex-start", marginTop: 6, fontSize: 13, color: C.ink }}>
                <MapPin size={15} color={C.inkSoft} style={{ marginTop: 1, flexShrink: 0 }} />
                <div style={{ minWidth: 0 }}>
                  {radky.length > 0 && <div style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{radky.join("\n")}</div>}
                  {order.ico && <div style={{ fontFamily: FONTS.mono, fontSize: 12, color: C.inkSoft }}>IČO {order.ico}</div>}
                  {adresa && (
                    <a
                      href={`https://mapy.cz/zakladni?q=${encodeURIComponent(adresa)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontSize: 12, color: C.steel }}
                    >
                      Otevřít v mapě
                    </a>
                  )}
                </div>
              </div>
            );
          })()}
          {(order.telefon || order.email) && (
            <div style={{ display: "flex", gap: 14, marginTop: 6, flexWrap: "wrap" }}>
              {order.telefon && (
                <a
                  href={`tel:${order.telefon.replace(/\s+/g, "")}`}
                  style={{ display: "flex", alignItems: "center", gap: 5, color: C.steel, textDecoration: "none", fontSize: 13, fontFamily: FONTS.mono }}
                >
                  <Phone size={15} /> {order.telefon}
                </a>
              )}
              {order.email && (
                <a href={`mailto:${order.email}`} style={{ display: "flex", alignItems: "center", gap: 5, color: C.steel, textDecoration: "none", fontSize: 13 }}>
                  <Mail size={15} /> {order.email}
                </a>
              )}
            </div>
          )}
          {/* Adresa / identifikace zákazníka — klepnutím se otevře v mapě (cesta na montáž) */}
          {order.zakaznikIdentifikace && order.zakaznikIdentifikace.trim() && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                order.zakaznikIdentifikace
                  .split("\n")
                  .map((r) => r.trim())
                  .filter((r) => r && !/^(DIČ|IČO?|tel|e-?mail)(?=[\s.:]|$)/i.test(r))
                  .join(", ")
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Otevřít v mapě"
              style={{ display: "flex", alignItems: "flex-start", gap: 5, color: C.steel, textDecoration: "none", fontSize: 13, marginTop: 6, whiteSpace: "pre-line" }}
            >
              <MapPin size={15} style={{ flexShrink: 0, marginTop: 1 }} /> {order.zakaznikIdentifikace.trim()}
            </a>
          )}
          {order.ico && <div style={{ fontSize: 12, color: C.inkSoft, fontFamily: FONTS.mono, marginTop: 4 }}>IČO: {order.ico}</div>}
        </div>
        <StampBadge status={order.stav} />
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14, fontSize: 14 }}>
        <div>
          <div style={{ color: C.inkSoft, fontSize: 12 }}>Cena</div>
          <div style={{ fontFamily: FONTS.mono, fontSize: 16 }}>{fmtMoney(order.cena)}</div>
        </div>
        <div>
          <div style={{ color: C.inkSoft, fontSize: 12 }}>Termín</div>
          <div style={{ fontFamily: FONTS.mono, fontSize: 16, color: isOverdue(order) ? C.rust : C.ink }}>{fmtDate(order.termin)}</div>
        </div>
        <div>
          <div style={{ color: C.inkSoft, fontSize: 12 }}>Vytvořeno</div>
          <div style={{ fontFamily: FONTS.mono }}>{fmtDate(order.vytvoreno)}</div>
        </div>
        {order.cisloFaktury && (
          <div>
            <div style={{ color: C.inkSoft, fontSize: 12 }}>Číslo faktury</div>
            <div style={{ fontFamily: FONTS.mono }}>{order.cisloFaktury}</div>
          </div>
        )}
      </div>

      {order.stav === "fakturovano" && (
        <div style={{ background: C.steelDark, color: "#fff", borderRadius: 8, padding: 14, marginBottom: 14 }}>
          <div style={{ fontFamily: FONTS.display, textTransform: "uppercase", letterSpacing: "0.05em", fontSize: 12, color: "#C9CDD2", marginBottom: 8 }}>
            Uzavřeno — skutečný výsledek zakázky
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, color: "#C9CDD2" }}>Náklady celkem</div>
              <div style={{ fontFamily: FONTS.mono, fontSize: 15 }}>{fmtMoney(nakladyVysledek.nakladyCelkem)}</div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: "#C9CDD2" }}>Zisk</div>
              <div style={{ fontFamily: FONTS.mono, fontSize: 15, color: nakladyVysledek.zisk >= 0 ? "#7FBF8F" : "#E39A9A" }}>
                {fmtMoney(nakladyVysledek.zisk)}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11, color: "#C9CDD2" }}>Marže</div>
              <div style={{ display: "flex", alignItems: "center", gap: 4, fontFamily: FONTS.mono, fontSize: 15 }}>
                {nakladyVysledek.marzePct >= nakladyVysledek.planMarzePct ? (
                  <TrendingUp size={14} color="#7FBF8F" />
                ) : (
                  <TrendingDown size={14} color="#E39A9A" />
                )}
                {fmtCislo(nakladyVysledek.marzePct, 1, 1)} %
              </div>
            </div>
          </div>
          <div style={{ fontSize: 11, color: "#C9CDD2", marginTop: 8 }}>
            Plán z kalkulace: {fmtMoney(nakladyVysledek.planZisk)} zisk · {fmtCislo(nakladyVysledek.planMarzePct, 1, 1)} % marže
          </div>
        </div>
      )}

      {/* ---------- Záložky ---------- */}
      <div style={{ display: "flex", gap: 4, marginBottom: 12, flexWrap: "wrap" }}>
        {ZALOZKY.map((z) => {
          const active = tab === z.key;
          return (
            <button
              key={z.key}
              onClick={() => setTab(z.key)}
              style={{
                flex: "1 1 62px",
                padding: "8px 4px",
                borderRadius: 6,
                border: `1px solid ${active ? C.steel : C.line}`,
                background: active ? C.steel : "transparent",
                color: active ? "#fff" : C.ink,
                fontFamily: FONTS.display,
                textTransform: "uppercase",
                letterSpacing: "0.02em",
                fontSize: 10,
                cursor: "pointer",
              }}
            >
              {z.label}
            </button>
          );
        })}
      </div>

      <div style={{ background: C.surface, border: `1px solid ${C.line}`, borderRadius: 8, padding: 14, marginBottom: 14 }}>
        {tab === "prace" && (
          <div>
            <SectionLabel>Fond pracovní — plán / skutečnost</SectionLabel>
            {["dilna", "montaz"].map((typKey) => {
              const label = typKey === "dilna" ? "Dílna" : "Montáž";
              const plan = Number(typKey === "dilna" ? order.planCasDilna : order.planCasMontaz) || 0;
              const skut = (order.prace || []).filter((p) => (p.typ || "dilna") === typKey).reduce((s, p) => s + Number(p.hodiny || 0), 0);
              const over = skut > plan;
              return (
                <div key={typKey} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: `1px solid ${C.line}`, fontSize: 14 }}>
                  <span>{label}</span>
                  <span style={{ fontFamily: FONTS.mono, color: over ? C.rust : C.ink }}>
                    {fmtCislo(skut)} h / plán {fmtCislo(plan)} h
                  </span>
                </div>
              );
            })}

            {order.prace && order.prace.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <SectionLabel>Záznamy práce</SectionLabel>
                {order.prace.map((p) =>
                  editujiciPrace === p.id ? (
                    <div key={p.id} style={{ background: C.paper, borderRadius: 6, padding: 10, marginBottom: 6 }}>
                      <div className="field-row">
                        <Field label="Datum">
                          <TextInput type="date" value={praceForm.datum} onChange={(e) => setPraceForm((f) => ({ ...f, datum: e.target.value }))} />
                        </Field>
                        <Field label="Typ">
                          <Select value={praceForm.typ} onChange={(e) => setPraceForm((f) => ({ ...f, typ: e.target.value }))}>
                            <option value="dilna">Dílna</option>
                            <option value="montaz">Montáž</option>
                          </Select>
                        </Field>
                      </div>
                      <div className="field-row">
                        <Field label="Hodiny">
                          <TextInput type="number" step="0.5" min="0.5" max="24" value={praceForm.hodiny} onChange={(e) => setPraceForm((f) => ({ ...f, hodiny: e.target.value }))} />
                        </Field>
                        <Field label="Pracovník">
                          <TextInputSNabidkou
                            value={praceForm.pracovnik}
                            onChange={(e) => setPraceForm((f) => ({ ...f, pracovnik: e.target.value }))}
                            navrhy={nabidkaPracovniku(nastaveni, uzivatele)}
                          />
                          {nastaveni?.nabizetPracovniky && nabidkaPracovniku(nastaveni, uzivatele).length === 0 && (
                            <div style={{ fontSize: 11, color: C.inkSoft, marginTop: 4 }}>Zatím žádní pracovníci — přidej je v Nastavení.</div>
                          )}
                        </Field>
                      </div>
                      <Field label="Popis">
                        <AutoCompleteTextInput
                          value={praceForm.popis}
                          onChange={(e) => setPraceForm((f) => ({ ...f, popis: e.target.value }))}
                          navrhy={navrhyPopisuPrace}
                        />
                      </Field>
                      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8 }}>
                        <button
                          onClick={() => {
                            if (!window.confirm(`Opravdu smazat záznam práce ${fmtDate(p.datum)} (${fmtCislo(p.hodiny)} h)?`)) return;
                            onEditPrace(order, order.prace.filter((x) => x.id !== p.id));
                            setEditujiciPrace(null);
                          }}
                          style={{ background: "none", border: "none", color: C.danger, cursor: "pointer", fontSize: 12, display: "flex", alignItems: "center", gap: 4 }}
                        >
                          <Trash2 size={13} /> Smazat záznam
                        </button>
                        <div style={{ display: "flex", gap: 8 }}>
                          <Button variant="ghost" onClick={() => setEditujiciPrace(null)}>
                            Zrušit
                          </Button>
                          <Button
                            variant="primary"
                            disabled={!(Number(praceForm.hodiny) > 0 && Number(praceForm.hodiny) <= 24)}
                            onClick={() => {
                              if (!(Number(praceForm.hodiny) > 0 && Number(praceForm.hodiny) <= 24)) return;
                              onEditPrace(
                                order,
                                order.prace.map((x) => (x.id === p.id ? { ...x, ...praceForm, hodiny: Number(praceForm.hodiny), upraveno: new Date().toISOString() } : x))
                              );
                              setEditujiciPrace(null);
                            }}
                          >
                            Uložit opravu
                          </Button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div key={p.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", fontSize: 13, padding: "5px 0", borderBottom: `1px solid ${C.line}` }}>
                      <div>
                        <span style={{ fontFamily: FONTS.mono, color: C.inkSoft }}>{fmtDate(p.datum)}</span>
                        {"  ·  "}
                        <span style={{ fontFamily: FONTS.display, textTransform: "uppercase", fontSize: 11, color: (p.typ || "dilna") === "dilna" ? C.steel : C.brass }}>
                          {(p.typ || "dilna") === "dilna" ? "Dílna" : "Montáž"}
                        </span>
                        {"  ·  "}
                        <span style={{ fontFamily: FONTS.mono }}>{fmtCislo(p.hodiny)} h</span>
                        {p.pracovnik && <span> · {p.pracovnik}</span>}
                        {p.popis && <div style={{ color: C.inkSoft }}>{p.popis}</div>}
                        {(p.zapsano || p.upraveno) && (
                          <div style={{ color: C.inkSoft, fontSize: 11, marginTop: 2 }}>
                            {p.zapsano && <>zapsáno {fmtDatumCas(p.zapsano)}{p.zapsal ? ` (${kdoZapsal(p.zapsal)})` : ""}</>}
                            {p.zapsano && p.upraveno && " · "}
                            {p.upraveno && <>opraveno {fmtDatumCas(p.upraveno)}</>}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => {
                          setPraceForm({ datum: p.datum, typ: p.typ || "dilna", hodiny: p.hodiny, pracovnik: p.pracovnik || "", popis: p.popis || "" });
                          setEditujiciPrace(p.id);
                        }}
                        title="Opravit záznam"
                        style={{ ...iconBtnStyle, flexShrink: 0 }}
                      >
                        <Pencil size={14} />
                      </button>
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}

        {tab === "prace" && (
          <div ref={jizdyRef} style={{ marginTop: 22, paddingTop: 16, borderTop: `2px dashed ${C.line}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
              <SectionLabel>Jízdy — doprava na zakázce</SectionLabel>
              <div style={{ fontFamily: FONTS.mono, fontSize: 16, fontWeight: 700 }}>
                {fmtMoney(dopravaCelkem)}
                <span style={{ fontFamily: FONTS.body, fontWeight: 400, fontSize: 12, color: C.inkSoft }}>
                  {" "}
                  · {jizdyZakazky.length} {jizdyZakazky.length === 1 ? "jízda" : jizdyZakazky.length >= 2 && jizdyZakazky.length <= 4 ? "jízdy" : "jízd"}
                </span>
              </div>
            </div>
            {jizdyZakazky.length === 0 ? (
              <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 12 }}>Na zakázce zatím není zapsaná žádná jízda.</div>
            ) : (
              <div style={{ border: `1px solid ${C.line}`, borderRadius: 8, overflow: "hidden", marginBottom: 12 }}>
                {jizdyZakazky.map((n, i) => (
                  <div key={n.id || i} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", borderTop: i ? `1px solid ${C.line}` : "none", fontSize: 13 }}>
                    <div style={{ fontFamily: FONTS.mono, fontSize: 12, width: 82, flexShrink: 0 }}>{fmtDate(n.datum)}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      {n.popis || "Jízda"}
                      {n.rozpocetId && <div style={{ fontSize: 11, color: C.inkSoft }}>část jízdy rozpočítané mezi víc zakázek</div>}
                    </div>
                    <div style={{ fontFamily: FONTS.mono, whiteSpace: "nowrap" }}>{fmtMoney(n.castka)}</div>
                    {onSmazatNaklad && n.id && (
                      <button
                        type="button"
                        title="Smazat jízdu"
                        aria-label="Smazat jízdu"
                        onClick={() => {
                          if (window.confirm(`Smazat jízdu ${fmtDate(n.datum)} (${fmtMoney(n.castka)}) z této zakázky?`)) onSmazatNaklad(order, n.id);
                        }}
                        style={{ background: "none", border: "none", cursor: "pointer", color: C.danger, padding: 4 }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {onZapsatJizdu && (
                <Button variant="primary" onClick={() => onZapsatJizdu(order)}>
                  <Truck size={14} /> Zapsat jízdu
                </Button>
              )}
              {jsemSA && jizdyZakazky.length > 0 && onOpenNaklady && (
                <Button variant="ghost" onClick={onOpenNaklady}>
                  <Pencil size={14} /> Upravit jízdy a náklady
                </Button>
              )}
            </div>
            <div style={{ fontSize: 11, color: C.inkSoft, marginTop: 10 }}>
              Jízdy se počítají do nákladů zakázky (Vyhodnocení) a ukazují se v kalendáři i v měsíčním reportu jízd.
            </div>
          </div>
        )}

        {tab === "material" && (
          <div>
            <SectionLabel>Materiál — co je objednané</SectionLabel>
            <MaterialChecklist order={order} nastaveni={nastaveni} mujEmail={mujEmail} onZmena={onZmenitChecklist} />
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
              {maMaterial && (
                <Button variant="ghost" onClick={onOpenPoptavka}>
                  <Truck size={14} /> Poptávka materiálu
                </Button>
              )}
              {/* Zakázky bez materiálu v checklistu: ruční přepínač jako dřív */}
              {seznamMaterialuKObjednani(order, nastaveni).length === 0 &&
                (order.materialObjednano ? (
                  <button
                    onClick={() => onZmenitDilciPole(order, { materialObjednano: false, materialObjednanoDatum: null })}
                    style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: C.moss, fontSize: 13 }}
                  >
                    <CheckCircle2 size={16} /> Objednáno {order.materialObjednanoDatum ? `(${fmtDate(order.materialObjednanoDatum)})` : ""} — zrušit
                  </button>
                ) : (
                  <button
                    onClick={() => onZmenitDilciPole(order, { materialObjednano: true, materialObjednanoDatum: new Date().toISOString().slice(0, 10) })}
                    style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: `1px solid ${C.line}`, borderRadius: 6, padding: "6px 10px", cursor: "pointer", color: C.inkSoft, fontSize: 13 }}
                  >
                    Označit jako objednané u dodavatele
                  </button>
                ))}
            </div>
          </div>
        )}

        {tab === "dokumenty" && (
          <div>
            {order.uctenky && order.uctenky.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <SectionLabel>Účtenky ({order.uctenky.length})</SectionLabel>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  {order.uctenky.map((u) => (
                    <ReceiptThumbnail key={u.id} receipt={u} onOpen={setViewPhoto} />
                  ))}
                </div>
              </div>
            )}

            <div style={{ marginBottom: 16 }}>
              <SectionLabel>Fotky z průběhu práce {order.fotky?.length ? `(${order.fotky.length})` : ""}</SectionLabel>
              {order.fotky && order.fotky.length > 0 && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                  {order.fotky.map((f) => (
                    <div key={f.id} style={{ position: "relative" }}>
                      <PhotoThumbnail
                        bucket="fotky"
                        path={f.path}
                        alt={f.popis || "Fotka"}
                        caption={f.typ === "pred" ? "Před" : f.typ === "po" ? "Po" : f.typ === "protokol" ? "Protokol" : f.typ === "poptavka" ? "Poptávka" : null}
                        onOpen={setViewPhoto}
                      />
                      {onSmazatFotku && (
                        <button
                          type="button"
                          title="Odebrat fotku ze zakázky"
                          aria-label="Odebrat fotku ze zakázky"
                          onClick={() => {
                            if (window.confirm("Odebrat tuhle fotku ze zakázky? (Soubor na Google Drive zůstane.)")) onSmazatFotku(order, f.id);
                          }}
                          style={{
                            position: "absolute",
                            top: 3,
                            right: 3,
                            width: 24,
                            height: 24,
                            borderRadius: 12,
                            border: "none",
                            background: "rgba(0,0,0,0.65)",
                            color: "#fff",
                            cursor: "pointer",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: 0,
                          }}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <Button variant="ghost" onClick={onOpenFotka}>
                <Camera size={14} /> Přidat fotku
              </Button>
            </div>

            <div style={{ marginBottom: 16 }}>
              <SectionLabel>Předávací protokol</SectionLabel>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <Button variant="ghost" onClick={onOpenProtokol}>
                  <FileSignature size={14} /> {order.protokol ? "Otevřít protokol" : "Vytvořit protokol"}
                </Button>
                {order.protokol?.stav === "podepsano" ? (
                  <span style={{ display: "flex", alignItems: "center", gap: 6, color: C.moss, fontSize: 13 }}>
                    <CheckCircle2 size={16} /> Podepsáno {fmtDate(order.protokol.podpisDatum)}
                  </span>
                ) : order.protokol ? (
                  <span style={{ fontSize: 13, color: C.inkSoft }}>Čeká na podpis</span>
                ) : null}
              </div>
            </div>

            {(order.stav === "hotovo" || order.stav === "fakturovano") && (
              <div>
                <SectionLabel>Archiv PDF {order.archivy?.length ? `(${order.archivy.length})` : ""}</SectionLabel>
                {order.archivy && order.archivy.length > 0 && (
                  <div style={{ marginBottom: 8 }}>
                    {order.archivy.map((a) => (
                      <button
                        key={a.id}
                        onClick={async () => {
                          let href = a.url;
                          if (!href.startsWith("http")) {
                            const { data } = await supabase.storage.from("archivy").createSignedUrl(href, 300);
                            href = data?.signedUrl;
                          }
                          if (href) window.open(href, "_blank", "noopener,noreferrer");
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          background: "none",
                          border: "none",
                          color: C.steel,
                          cursor: "pointer",
                          fontSize: 13,
                          padding: "4px 0",
                        }}
                      >
                        <FileDown size={14} /> Archiv z {fmtDate(a.datum)}
                      </button>
                    ))}
                  </div>
                )}
                <Button variant="ghost" onClick={onGeneratePdf} disabled={generatingPdf}>
                  <FileDown size={14} /> {generatingPdf ? "Vytvářím PDF…" : "Vygenerovat PDF a uložit na Drive"}
                </Button>
              </div>
            )}
          </div>
        )}

        {tab === "naklady" && (
          <div>
            <SectionLabel>Vyhodnocení zakázky</SectionLabel>
            <div style={{ background: C.paper, borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                <span>Náklady celkem (vč. práce)</span>
                <span style={{ fontFamily: FONTS.mono }}>{fmtMoney(nakladyVysledek.nakladyCelkem)}</span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                <span>Zisk / Marže</span>
                <span style={{ fontFamily: FONTS.mono, color: nakladyVysledek.zisk >= 0 ? C.moss : C.danger }}>
                  {fmtMoney(nakladyVysledek.zisk)} ({fmtCislo(nakladyVysledek.marzePct, 1, 1)} %)
                </span>
              </div>
            </div>
            {jsemSA && onOpenNaklady && (
              <Button variant="ghost" onClick={onOpenNaklady}>
                <Wallet size={14} /> {order.naklady && order.naklady.length > 0 ? "Upravit náklady" : "Sledovat náklady"}
              </Button>
            )}
          </div>
        )}

        {tab === "kalkulace" && jsemSA && (
          <div>
            <SectionLabel>Kalkulace zakázky</SectionLabel>
            <div style={{ fontSize: 11, color: C.inkSoft, marginTop: -4, marginBottom: 8 }}>Ceny položek a materiálu níže jsou bez DPH.</div>
            {polozkyKalkulace.length > 0 ? (
              (() => {
                const celkem = computeKalkulaceCelkem(polozkyKalkulace, nastaveni, order.sazbaDph ?? DPH_SAZBA);
                return (
                  <div style={{ background: C.paper, borderRadius: 8, padding: "10px 12px", fontSize: 13 }}>
                    {celkem.items.map(({ polozka, vysledek }) => (
                      <div key={polozka.id} style={{ marginBottom: 8, paddingBottom: 8, borderBottom: `1px dashed ${C.line}` }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, marginBottom: 2 }}>
                          <span>
                            {polozka.nazev || "Položka"}
                            {Number(polozka.pocetKs) > 1 ? ` (${polozka.pocetKs}×)` : ""}
                          </span>
                          <span style={{ fontFamily: FONTS.mono }}>{fmtMoney(vysledek.cenaBezDph)}</span>
                        </div>
                        {(polozka.materialy || []).map((m, i) => {
                          const pocetKs = Math.max(1, Number(polozka.pocetKs) || 1);
                          const mnozstviCelkem = (Number(m.mnozstvi) || 0) * pocetKs;
                          return (
                            <div key={i} style={{ display: "flex", justifyContent: "space-between", fontFamily: FONTS.mono, fontSize: 12, padding: "1px 0", color: C.inkSoft }}>
                              <span style={{ fontFamily: FONTS.body }}>
                                {m.nazev || "—"}
                                {m.dodavatel ? ` (${m.dodavatel})` : ""} · {mnozstviCelkem} {m.jednotka || ""}
                              </span>
                              <span>{fmtMoney((Number(m.cena) || 0) * mnozstviCelkem)}</span>
                            </div>
                          );
                        })}
                      </div>
                    ))}
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0", fontWeight: 600 }}>
                      <span>Cena celkem bez DPH / s DPH ({Math.round((order.sazbaDph ?? DPH_SAZBA) * 100)} %)</span>
                      <span style={{ fontFamily: FONTS.mono }}>
                        {fmtMoney(celkem.cenaBezDph)} / {fmtMoney(celkem.cenaSDph)}
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                      <span>Plánovaná marže</span>
                      <span style={{ fontFamily: FONTS.mono, color: celkem.marzeKc >= 0 ? C.moss : C.danger }}>
                        {fmtMoney(celkem.marzeKc)} ({fmtCislo(celkem.marzePct, 1, 1)} %)
                      </span>
                    </div>
                  </div>
                );
              })()
            ) : (
              <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 8 }}>Kalkulace zatím není vytvořená.</div>
            )}
            {jsemSA ? (
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                <Button variant="ghost" onClick={onOpenKalkulace}>
                  <Calculator size={14} /> {polozkyKalkulace.length > 0 ? "Upravit kalkulaci" : "Vytvořit kalkulaci"}
                </Button>
                {polozkyKalkulace.length > 0 && (
                  <Button variant="ghost" onClick={onOpenNabidka}>
                    <FileDown size={14} /> Nabídka (PDF)
                  </Button>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 12, color: C.inkSoft, marginTop: 8 }}>Úpravu kalkulace smí jen správce.</div>
            )}
          </div>
        )}

        {tab === "podzakazky" && (
          <div>
            <SectionLabel>Podzakázky</SectionLabel>
            {podzakazky.length > 0 &&
              (() => {
                const souhrn = souhrnPodzakazek(podzakazky);
                return (
                  <div style={{ background: C.paper, borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                      <span>Celková cena ({souhrn.pocet}×)</span>
                      <span style={{ fontFamily: FONTS.mono }}>{fmtMoney(souhrn.cenaCelkem)}</span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                      <span>Odpracováno</span>
                      <span style={{ fontFamily: FONTS.mono }}>
                        dílna {fmtCislo(souhrn.dilnaHodiny)} h · montáž {fmtCislo(souhrn.montazHodiny)} h
                      </span>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", padding: "2px 0" }}>
                      <span>Podle stavu</span>
                      <span style={{ fontFamily: FONTS.mono, fontSize: 12 }}>
                        {STATUSES.filter((s) => souhrn.podleStavu[s.key]).map((s) => `${s.label} ${souhrn.podleStavu[s.key]}`).join(" · ")}
                      </span>
                    </div>
                  </div>
                );
              })()}

            {podzakazky.length === 0 ? (
              <div style={{ fontSize: 13, color: C.inkSoft, marginBottom: 10 }}>Zatím žádné podzakázky.</div>
            ) : (
              <div style={{ marginBottom: 10 }}>
                {podzakazky.map((p) => {
                  const s = STATUSES.find((x) => x.key === p.stav);
                  return (
                    <button
                      key={p.id}
                      onClick={() => onOpenOrder(p)}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        width: "100%",
                        background: C.surface,
                        border: `1px solid ${C.line}`,
                        borderRadius: 8,
                        padding: "10px 12px",
                        marginBottom: 6,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <div>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 11, color: C.inkSoft }}>{p.cislo}</div>
                        <div style={{ fontSize: 13 }}>{p.popis || "—"}</div>
                      </div>
                      <div style={{ textAlign: "right" }}>
                        <div style={{ fontFamily: FONTS.mono, fontSize: 13 }}>{fmtMoney(p.cena)}</div>
                        <div style={{ fontSize: 11, fontFamily: FONTS.display, textTransform: "uppercase", color: s ? s.color : C.inkSoft }}>{s ? s.label : p.stav}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <Button variant="ghost" onClick={() => onAddPodzakazka(order)}>
              <Plus size={14} /> Přidat podzakázku
            </Button>
          </div>
        )}
      </div>

      {order.poznamka && (
        <div style={{ marginBottom: 14 }}>
          <SectionLabel>Poznámka</SectionLabel>
          <div style={{ fontSize: 14, color: C.inkSoft }}>{order.poznamka}</div>
        </div>
      )}

      <div style={{ marginBottom: 14 }}>
        <SectionLabel>Rychlá změna stavu</SectionLabel>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {STATUSES.map((s) => (
            <button
              key={s.key}
              disabled={menimStav || order.stav === s.key}
              onClick={async () => {
                setMenimStav(true);
                try {
                  await onZmenaStavu(order, s.key);
                } finally {
                  setMenimStav(false);
                }
              }}
              style={{
                fontFamily: FONTS.display,
                textTransform: "uppercase",
                fontSize: 11,
                letterSpacing: "0.03em",
                padding: "6px 10px",
                borderRadius: 5,
                border: `1.5px solid ${s.color}`,
                background: order.stav === s.key ? s.color : "transparent",
                color: order.stav === s.key ? "#fff" : s.color,
                cursor: menimStav || order.stav === s.key ? "default" : "pointer",
                opacity: menimStav && order.stav !== s.key ? 0.5 : 1,
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginTop: 20, borderTop: `2px dashed ${C.line}`, paddingTop: 16 }}>
        {jsemSA ? (
          <Button
            variant="danger"
            onClick={() => {
              // Smazání je nevratné — vždy se zeptá a vypíše, co všechno zmizí.
              const podzakazky = (orders || []).filter((o) => o.nadrazenaZakazkaId === order.id);
              const co = [
                (order.prace || []).length && `${order.prace.length}× zápis práce`,
                (order.naklady || []).length && `${order.naklady.length}× náklad`,
                (order.fotky || []).length && `${order.fotky.length}× fotka`,
                normalizovatKalkulaci(order.kalkulace).length && "kalkulace",
                order.protokol && "předávací protokol",
              ].filter(Boolean);
              const text =
                `Opravdu NEVRATNĚ smazat zakázku ${order.cislo} (${order.zakaznik})?` +
                (co.length ? `\n\nSmaže se i: ${co.join(", ")}.` : "") +
                (podzakazky.length ? `\n\nPodzakázky (${podzakazky.map((z) => z.cislo).join(", ")}) se NESMAŽOU — zůstanou jako samostatné zakázky.` : "");
              if (window.confirm(text)) onDelete(order.id);
            }}
          >
            <Trash2 size={14} /> Smazat
          </Button>
        ) : (
          <span />
        )}
        <div style={{ display: "flex", gap: 8 }}>
          <Button variant="ghost" onClick={() => onDuplikovat(order)}>
            <Copy size={14} /> Duplikovat
          </Button>
          <Button variant="primary" onClick={onEdit}>
            <Pencil size={14} /> Upravit
          </Button>
        </div>
      </div>

      {viewPhoto && (
        <Modal title="Účtenka" onClose={() => setViewPhoto(null)} width={520}>
          <img src={viewPhoto} alt="Účtenka" referrerPolicy="no-referrer" style={{ width: "100%", borderRadius: 8 }} />
        </Modal>
      )}
    </div>
  );
}
