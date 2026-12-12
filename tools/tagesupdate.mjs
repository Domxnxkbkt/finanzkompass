#!/usr/bin/env node
/* =============================================================================
   FinanzKompass — Tagesupdate
   Holt alle Zahlen aus öffentlichen Schnittstellen, rechnet Bot, Ampel, Signale
   und Prognosen deterministisch durch und baut index.html. Kein KI-Aufruf nötig.

   node tools/tagesupdate.mjs            → abrufen, rechnen, bauen, Kurzbericht
   node tools/tagesupdate.mjs --bauen    → nur index.html neu bauen (z. B. nach
                                           dem Schreiben von daten/kommentar.json)
   ============================================================================= */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = f => path.join(ROOT, f);
const lese = (f, ersatz) => { try { return JSON.parse(fs.readFileSync(P(f), "utf8")); } catch (e) { if (ersatz !== undefined) return ersatz; throw e; } };
const schreibe = (f, o) => { const t = P(f + ".tmp"); fs.writeFileSync(t, typeof o === "string" ? o : JSON.stringify(o, null, 1)); fs.renameSync(t, P(f)); };

const NUR_BAUEN = process.argv.includes("--bauen");
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) FinanzKompass/2" };

/* ---------- kleine Helfer ---------- */
const f = (x, n = 2) => x == null || !isFinite(x) ? "–" : x.toLocaleString("de-DE", { minimumFractionDigits: n, maximumFractionDigits: n });
const vz = (x, n = 2) => (x > 0 ? "+" : x < 0 ? "−" : "") + f(Math.abs(x), n);
const r2 = x => Math.round(x * 100) / 100;
const r4 = x => Math.round(x * 10000) / 10000;
const klemme = (x, a, b) => Math.min(b, Math.max(a, x));
const skala = (x, a, b) => klemme((x - a) / (b - a), 0, 1) * 100;
const berlin = (d = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" }).format(d);
const tagPlus = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const tageZwischen = (a, b) => Math.round((new Date(b + "T12:00:00Z") - new Date(a + "T12:00:00Z")) / 864e5);
const deDatum = iso => { const [j, m, t] = iso.split("-"); return `${t}.${m}.${j}`; };
const isoWoche = iso => { const d = new Date(iso + "T12:00:00Z"); const t = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - t + 3); const j1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4)); return d.getUTCFullYear() + "-W" + String(1 + Math.round(((d - j1) / 864e5 - 3 + ((j1.getUTCDay() + 6) % 7)) / 7)).padStart(2, "0"); };

async function hole(url, { text = false, versuche = 3 } = {}) {
  let fehler;
  for (let i = 1; i <= versuche; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return text ? await r.text() : await r.json();
    } catch (e) { fehler = e; if (i < versuche) await new Promise(s => setTimeout(s, 700 * i)); }
  }
  throw fehler;
}
async function parallel(liste, n, fn) {
  const aus = new Array(liste.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < liste.length) { const k = i++; aus[k] = await fn(liste[k], k); } }));
  return aus;
}

/* ---------- Bauen: quelle/ + Inhalt + Tagesdaten (+ Kommentar) → web/ ---------- */
function baue() {
  for (const f of ["index.html", "app.css", "app.js"]) if (!fs.existsSync(P("quelle/" + f))) throw new Error("quelle/" + f + " fehlt");
  const inhalt = lese("daten/inhalt.json");
  const tag = lese("daten/tag.json");
  const kom = lese("daten/kommentar.json", null);

  tag.lage.vonKI = false;
  if (kom && kom.datum === tag.lauf_datum) {
    const ok = s => typeof s === "string" && s.trim().length > 0;
    if (kom.lage && ok(kom.lage.titel) && ok(kom.lage.text)) {
      tag.lage.titel = kom.lage.titel.trim().slice(0, 160);
      tag.lage.text = kom.lage.text.trim().slice(0, 1400);
      tag.lage.vonKI = true;
    }
    for (const k of Array.isArray(kom.news) ? kom.news : []) {
      const n = tag.news[(k.nr | 0) - 1];
      if (!n) continue;
      if (["positiv", "negativ", "neutral"].includes(k.wirkung)) n.wirkung = k.wirkung;
      if (ok(k.warum)) n.warum = k.warum.trim().slice(0, 420);
    }
  }
  // News-Signale der KI: höchstens zwei pro Tag, nur Werte aus dem Verzeichnis mit Kurs
  if (kom && kom.datum === tag.lauf_datum && Array.isArray(kom.aktionen)) {
    const Z = lese("daten/zustand.json"); Z.buch ??= []; let neu = false;
    for (const a of kom.aktionen.slice(0, 2)) {
      const k = inhalt.katalog.find(k => k.k === a.kuerzel || k.sym === a.kuerzel), kurs = k && tag.kurse[k.sym];
      if (!k || !kurs || !["kaufen", "verkaufen"].includes(a.typ) || typeof a.titel !== "string" || typeof a.warum !== "string") continue;
      const id = `news-${kom.datum}-${k.sym}-${a.typ}`, n = tag.news[(a.news_nr | 0) - 1];
      if (!tag.aktionen.some(x => x.id === id)) tag.aktionen.unshift({ id, typ: a.typ, sym: k.sym, basis: a.typ === "kaufen" ? "frei" : "position", prozent: a.typ === "kaufen" ? 5 : 50, ab_stufe: k.art === "etf" ? 2 : 4, herkunft: "news", wichtig: true,
        titel: a.titel.trim().slice(0, 110), warum: a.warum.trim().slice(0, 420), ausloeser: n ? "Meldung: " + n.titel : "Nachrichtenlage von heute", link: n ? n.link : null });
      if (!Z.buch.some(e => e.id === id)) { const e = { id, datum: tag.kurs_datum, typ: a.typ, sym: k.sym, name: k.n, kurs: kurs.k, titel: a.titel.trim().slice(0, 110), herkunft: "news", bot: "offen" }; Z.buch.push(e); neu = true; }
      if (!tag.buch.liste.some(e => e.id === id)) tag.buch.liste.unshift({ id, datum: tag.kurs_datum, typ: a.typ, sym: k.sym, name: k.n, kurs: kurs.k, jetzt: kurs.k, seit: 0, welt_seit: 0, tage: 0, urteil: "zu früh", w: kurs.w, titel: a.titel.trim().slice(0, 110), herkunft: "news", bot: "offen" });
    }
    if (neu) schreibe("daten/zustand.json", Z);
  }
  const js = (name, o) => `window.${name}=` + JSON.stringify(o).split(String.fromCharCode(0x2028)).join(" ").split(String.fromCharCode(0x2029)).join(" ") + ";" + String.fromCharCode(10);
  fs.mkdirSync(P("web"), { recursive: true });
  const dateien = { "index.html": fs.readFileSync(P("quelle/index.html"), "utf8"), "app.css": fs.readFileSync(P("quelle/app.css"), "utf8"), "app.js": fs.readFileSync(P("quelle/app.js"), "utf8"), "inhalt.js": js("FK_I", inhalt), "daten.js": js("FK_D", tag) };
  // Selbsttest: Datendateien müssen sich als JavaScript wieder einlesen lassen
  for (const [n, k] of [["inhalt.js", "FK_I"], ["daten.js", "FK_D"]]) { const w = {}; new Function("window", dateien[n])(w); if (!w[k]) throw new Error("Selbsttest " + n); }
  new Function(dateien["app.js"].replace(/^/, "return;"));
  for (const [n, t] of Object.entries(dateien)) schreibe("web/" + n, t);
  return { bytes: dateien["daten.js"].length, mitKommentar: tag.lage.vonKI };
}

if (NUR_BAUEN) {
  const b = baue();
  console.log(`web/ gebaut (daten.js ${Math.round(b.bytes / 1024)} KB, Kommentar ${b.mitKommentar ? "übernommen" : "nicht vorhanden oder nicht von heute"}).`);
  process.exit(0);
}

/* =============================================================================
   1. Daten holen
   ============================================================================= */
const jetzt = new Date();
const [heute, uhr] = berlin(jetzt).split(" ");
const stunde = +uhr.slice(0, 2);
const inhalt = lese("daten/inhalt.json");
const Z = lese("daten/zustand.json");
const fehler = [];

const immerOffen = s => /-USD$|-EUR$|=X$/.test(s);

async function yahoo(sym) {
  const j = await hole(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1y&interval=1d&events=div`);
  const x = j?.chart?.result?.[0];
  if (!x || !x.timestamp) throw new Error("keine Daten");
  const off = x.meta.gmtoffset || 0, cl = x.indicators.quote[0].close, map = new Map();
  x.timestamp.forEach((t, i) => { if (cl[i] != null && isFinite(cl[i])) map.set(new Date((t + off) * 1000).toISOString().slice(0, 10), cl[i]); });
  // Yahoo liefert den jüngsten Schlusskurs morgens oft noch nicht in der Reihe, wohl aber in den Stammdaten
  const tagVon = t => new Date((t + off) * 1000).toISOString().slice(0, 10), lt = tagVon(x.timestamp.at(-1));
  if (cl.at(-1) == null && isFinite(x.meta.regularMarketPrice) && x.meta.regularMarketTime && tagVon(x.meta.regularMarketTime) === lt) map.set(lt, x.meta.regularMarketPrice);
  let reihe = [...map.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1);
  // Den laufenden, unfertigen Handelstag nicht als Schlusskurs werten
  if (!immerOffen(sym) && reihe.length && reihe.at(-1)[0] >= heute && stunde < 23) reihe = reihe.filter(r => r[0] < heute);
  if (reihe.length < 2) throw new Error("zu wenige Kurse");
  const divs = Object.values(x.events?.dividends || {}).map(d => [new Date((d.date + off) * 1000).toISOString().slice(0, 10), d.amount]).sort((a, b) => a[0] < b[0] ? -1 : 1);
  let w = x.meta.currency || "", teiler = 1;
  if (w === "GBp") { w = "GBP"; teiler = 100; }
  if (teiler !== 1) { reihe = reihe.map(([d, v]) => [d, v / teiler]); divs.forEach(d => d[1] /= teiler); }
  return { sym, waehrung: w, reihe, divs };
}

const MARKT = [
  { id: "welt", sym: "VGWL.DE", name: "Welt-Aktien (FTSE All-World ETF)", kurz: "Welt-ETF", gruppe: "aktien", einheit: "€", nk: 2 },
  { id: "spx", sym: "^GSPC", name: "S&P 500", kurz: "S&P 500", gruppe: "aktien", einheit: "Pkt", nk: 0 },
  { id: "ndx", sym: "^IXIC", name: "Nasdaq Composite", kurz: "Nasdaq", gruppe: "aktien", einheit: "Pkt", nk: 0 },
  { id: "dax", sym: "^GDAXI", name: "DAX", kurz: "DAX", gruppe: "aktien", einheit: "Pkt", nk: 0 },
  { id: "sxxp", sym: "^STOXX", name: "STOXX Europe 600", kurz: "Europa 600", gruppe: "aktien", einheit: "Pkt", nk: 1 },
  { id: "dji", sym: "^DJI", name: "Dow Jones", kurz: "Dow Jones", gruppe: "aktien", einheit: "Pkt", nk: 0 },
  { id: "gold", sym: "GC=F", name: "Gold (Feinunze)", kurz: "Gold", gruppe: "weitere", einheit: "$", nk: 0 },
  { id: "brent", sym: "BZ=F", name: "Brent-Öl (Fass)", kurz: "Brent-Öl", gruppe: "weitere", einheit: "$", nk: 2 },
  { id: "btc", sym: "BTC-USD", name: "Bitcoin", kurz: "Bitcoin", gruppe: "weitere", einheit: "$", nk: 0 },
  { id: "eurusd", sym: "EURUSD=X", name: "1 Euro in US-Dollar", kurz: "EUR/USD", gruppe: "weitere", einheit: "$", nk: 4 },
  { id: "us10", sym: "^TNX", name: "US-Staatsanleihen 10 Jahre", kurz: "US 10 J.", gruppe: "zinsen", einheit: "%", nk: 2, pp: true },
  { id: "vix", sym: "^VIX", name: "Nervosität am Aktienmarkt (VIX)", kurz: "VIX", gruppe: "weitere", einheit: "", nk: 1 }
];
const FX = { USD: "EURUSD=X", CHF: "EURCHF=X", GBP: "EURGBP=X", DKK: "EURDKK=X" };

const katalogSyms = [...new Set(inhalt.katalog.map(k => k.sym).filter(Boolean))];
const botSyms = [...Z.bot.positionen.map(p => p.sym), Z.bot.benchmark.sym, ...Object.values(inhalt.bot_regeln_ziele || {})];
const alleSyms = [...new Set([...MARKT.map(m => m.sym), ...Object.values(FX), ...katalogSyms, ...botSyms])];

const S = {}; // sym → {reihe, divs, waehrung}
await parallel(alleSyms, 6, async sym => {
  try { S[sym] = await yahoo(sym); } catch (e) { fehler.push(`${sym}: ${e.message}`); }
});

const pflicht = ["VGWL.DE", "^GSPC", "BZ=F", ...Z.bot.positionen.map(p => p.sym)];
const fehlt = pflicht.filter(s => !S[s]);
if (fehlt.length) {
  console.log("ABBRUCH: Pflichtkurse nicht abrufbar (" + fehlt.join(", ") + "). index.html bleibt unverändert, nichts veröffentlichen.");
  process.exit(2);
}

/* EZB + Eurostat */
async function ezb(key, n) {
  const t = await hole(`https://data-api.ecb.europa.eu/service/data/${key}?lastNObservations=${n}&format=csvdata`, { text: true });
  const L = t.trim().split(/\r?\n/), H = L[0].split(","), ti = H.indexOf("TIME_PERIOD"), vi = H.indexOf("OBS_VALUE");
  return L.slice(1).map(l => { const c = l.split(","); return [c[ti], +c[vi]]; }).filter(x => isFinite(x[1]));
}
const versuche = async (name, fn) => { try { return await fn(); } catch (e) { fehler.push(`${name}: ${e.message}`); return null; } };

const [dfrR, estrR, yc10R, inflR, capeR, rssR] = await Promise.all([
  versuche("EZB-Einlagesatz", () => ezb("FM/D.U2.EUR.4F.KR.DFR.LEV", 400)),
  versuche("€STR", () => ezb("EST/B.EU000A2X2A25.WT", 5)),
  versuche("Euro-Rendite 10 J.", () => ezb("YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y", 80)),
  versuche("Inflation (Eurostat)", async () => {
    const j = await hole("https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/ei_cphi_m?geo=EA&unit=RT12&indic=TOTAL&indic=CP-HI00XEF&lastTimePeriod=4&format=JSON");
    const ind = j.dimension.indic.category.index, zeit = Object.keys(j.dimension.time.category.index), nt = zeit.length;
    const lies = code => zeit.map((z, i) => [z, j.value[ind[code] * nt + i]]).filter(x => x[1] != null);
    return { gesamt: lies("TOTAL"), kern: lies("CP-HI00XEF") };
  }),
  versuche("Shiller-CAPE", async () => {
    const t = await hole("https://www.multpl.com/shiller-pe", { text: true });
    const m = t.match(/Current Shiller PE Ratio is\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (!m) throw new Error("Muster nicht gefunden");
    return +m[1];
  }),
  versuche("Nachrichten", async () => {
    const feeds = ["https://www.tagesschau.de/wirtschaft/finanzen/index~rss2.xml", "https://www.tagesschau.de/wirtschaft/index~rss2.xml"];
    const roh = (await Promise.all(feeds.map(u => hole(u, { text: true }).catch(() => "")))).join("");
    const tag = (s, n) => { const m = s.match(new RegExp(`<${n}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${n}>`)); return m ? m[1].trim() : ""; };
    const ent = s => s.replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, "");
    const gesehen = new Set(), aus = [];
    for (const it of roh.split("<item>").slice(1)) {
      const link = tag(it, "link"), zeit = new Date(tag(it, "pubDate"));
      if (!link || gesehen.has(link) || isNaN(zeit) || !/^https:\/\/www\.tagesschau\.de\//.test(link)) continue;
      gesehen.add(link);
      aus.push({ titel: ent(tag(it, "title")), link, zeit: zeit.toISOString(), quelle: "tagesschau.de", wirkung: "neutral", warum: "", _kurz: ent(tag(it, "description")).slice(0, 170) });
    }
    return aus.filter(n => jetzt - new Date(n.zeit) < 4 * 864e5).sort((a, b) => a.zeit < b.zeit ? 1 : -1).slice(0, 8);
  })
]);

/* ---------- Kursfunktionen ---------- */
const reihe = sym => S[sym]?.reihe || [];
const letzter = sym => reihe(sym).at(-1);
function preisAm(sym, datum) { const r = reihe(sym); let p = null; for (const [d, v] of r) { if (d > datum) break; p = v; } return p; }
function kennzahlen(sym) {
  const r = reihe(sym); if (r.length < 2) return null;
  const [d, v] = r.at(-1), vor = r.at(-2)[1];
  const jahr = r.slice(-252).map(x => x[1]);
  const hoch = Math.max(...jahr), tief = Math.min(...jahr);
  const vorTagen = n => r[Math.max(0, r.length - 1 - n)][1];
  const s200 = r.length >= 150 ? r.slice(-200).reduce((a, x) => a + x[1], 0) / Math.min(200, r.length) : null;
  return { datum: d, wert: v, vortag: vor, tag: (v / vor - 1) * 100, tagAbs: v - vor, monat: (v / vorTagen(21) - 1) * 100, jahr: r.length > 200 ? (v / r[0][1] - 1) * 100 : null, hoch, tief, unterHoch: (1 - v / hoch) * 100, s200 };
}
const eurJe = w => w === "EUR" ? 1 : (letzter(FX[w]) ? 1 / letzter(FX[w])[1] : null);

const kursDatum = letzter("VGWL.DE")[0];
const K = Object.fromEntries(MARKT.map(m => [m.id, kennzahlen(m.sym)]));

const dfr = dfrR?.at(-1)?.[1] ?? Z.merker.dfr ?? null;
const dfrVor90 = dfrR ? (dfrR.filter(x => x[0] <= tagPlus(heute, -90)).at(-1)?.[1] ?? dfr) : dfr;
const dfrAenderung = dfrR ? (() => { for (let i = dfrR.length - 1; i > 0; i--) if (dfrR[i][1] !== dfrR[i - 1][1]) return { datum: dfrR[i][0], von: dfrR[i - 1][1], auf: dfrR[i][1] }; return null; })() : null;
const estr = estrR?.at(-1)?.[1] ?? Z.merker.estr ?? null;
const infl = inflR?.gesamt?.at(-1) ?? Z.merker.infl ?? null;         // [Monat, Wert]
const kern = inflR?.kern ?? Z.merker.kern ?? [];
const cape = capeR ?? Z.merker.cape?.[1] ?? null;
const capeDatum = capeR ? heute : Z.merker.cape?.[0] ?? null;
Object.assign(Z.merker, { dfr, estr, infl, kern, cape: cape ? [capeDatum, cape] : Z.merker.cape });

/* =============================================================================
   2. Bot
   ============================================================================= */
const B = Z.bot, BM = B.benchmark;
const ORDER = 1, SPREAD = 0.0005, STEUERSATZ = 0.26375;
const tf = klasse => klasse.startsWith("Aktien") || klasse === "Einzelaktie" ? 0.3 : 0;
const stueck = p => p.lose.reduce((a, l) => a + l.stueck, 0);
const einstand = p => p.lose.reduce((a, l) => a + l.stueck * l.preis, 0);
const journal = (titel, text, datum = heute) => B.journal.push({ datum, titel, text });

// Lose ohne Stückzahl (aus der Umstellung): mit dem echten Schlusskurs des Kauftags auflösen
for (const p of [...B.positionen, BM]) for (const l of p.lose || []) {
  if (l.stueck == null) { l.preis = r4(preisAm(p.sym, l.d)); l.stueck = l.betrag / l.preis; delete l.betrag; }
}

if (B.freibetrag_jahr !== +heute.slice(0, 4)) {
  const altesJahr = B.freibetrag_jahr;
  B.freibetrag_jahr = +heute.slice(0, 4); B.freibetrag_rest = 1000; BM.freibetrag_rest = 1000;
  B.budget.verbraucht_jahr = 0;
  const bz = inhalt.basiszins?.[altesJahr];
  if (bz != null) {
    let summe = 0;
    for (const p of B.positionen.filter(p => !p.ausschuettend)) {
      const monate = Math.min(12, p.lose.reduce((m, l) => Math.max(m, l.d.slice(0, 4) < altesJahr ? 12 : 13 - +l.d.slice(5, 7)), 0));
      const wert = stueck(p) * (preisAm(p.sym, altesJahr + "-12-31") ?? 0), gewinn = wert - einstand(p);
      const basis = Math.max(0, Math.min(einstand(p) * bz / 100 * 0.7 * monate / 12, gewinn)) * (1 - tf(p.klasse));
      const ausFrei = Math.min(basis, B.freibetrag_rest); B.freibetrag_rest -= ausFrei;
      const st = (basis - ausFrei) * STEUERSATZ; summe += st; p.vorab = (p.vorab || 0) + basis;
    }
    B.cash -= summe; B.steuern_gezahlt += summe;
    journal(`Vorabpauschale ${altesJahr} abgerechnet`, `Auf die thesaurierenden Positionen wurde mit dem Basiszins ${f(bz)} % die Vorabpauschale berechnet. Fällige Steuer: ${f(summe)} € — der Rest war durch den neuen Sparerpauschbetrag gedeckt. Der Betrag wird bei einem späteren Verkauf angerechnet.`);
  } else journal(`Jahreswechsel ${B.freibetrag_jahr}`, `Sparerpauschbetrag und Handelsbudget stehen wieder voll zur Verfügung. Für die Vorabpauschale ${altesJahr} ist noch kein Basiszins hinterlegt (daten/inhalt.json → basiszins) — sie wurde deshalb nicht berechnet.`);
}

function steuer(gewinn, klasse, topf) {
  if (gewinn <= 0) { topf.verlusttopf = (topf.verlusttopf || 0) - gewinn; return 0; }
  let basis = gewinn * (1 - tf(klasse));
  const ausTopf = Math.min(basis, topf.verlusttopf || 0); topf.verlusttopf = (topf.verlusttopf || 0) - ausTopf; basis -= ausTopf;
  const ausFrei = Math.min(basis, topf.freibetrag_rest); topf.freibetrag_rest -= ausFrei; basis -= ausFrei;
  return basis * STEUERSATZ;
}

// Tage seit dem letzten Verlaufspunkt nachtragen: Ausschüttungen buchen, Depot bewerten
const handelstage = reihe(BM.sym).map(x => x[0]).filter(d => d > (B.verlauf.at(-1)?.[0] ?? tagPlus(B.start_datum, -1)) && d >= B.start_datum && d <= kursDatum);
const wertAm = d => B.cash + B.positionen.reduce((a, p) => a + stueck(p) * (preisAm(p.sym, d) ?? 0), 0);
let divSumme = 0;
for (const d of handelstage) {
  for (const p of B.positionen) for (const [dd, betrag] of S[p.sym]?.divs || []) {
    if (dd > p.div_bis && dd <= d) {
      const brutto = betrag * stueck(p), st = steuer(brutto, p.klasse, B);
      B.cash += brutto - st; B.steuern_gezahlt += st; divSumme += brutto; p.div_bis = dd;
      B.transaktionen.push({ datum: dd, aktion: "Ausschüttung", position: p.name, betrag: r2(brutto), order: 0, spread: 0, steuer: r2(st), grund: `${f(betrag, 4)} € je Anteil auf ${f(stueck(p), 3)} Anteile. ${st > 0 ? "Steuer abgeführt." : "Durch den Sparerpauschbetrag steuerfrei."}` });
    }
  }
  for (const [dd, betrag] of S[BM.sym]?.divs || []) if (dd > BM.div_bis && dd <= d) {
    const brutto = betrag * stueck(BM); BM.cash += brutto - steuer(brutto, "Aktien welt", BM); BM.div_bis = dd;
  }
  B.verlauf.push([d, r2(wertAm(d)), r2(BM.cash + stueck(BM) * preisAm(BM.sym, d))]);
}

// Laufende Fondskosten: stecken bereits im Kurs — hier nur mitgezählt, nicht noch einmal abgezogen
{
  const tage = Math.max(0, tageZwischen(B.ter_bis, kursDatum));
  B.ter_info += B.positionen.reduce((a, p) => a + stueck(p) * letzter(p.sym)[1] * p.ter / 100 * tage / 365, 0);
  B.ter_bis = kursDatum;
}

/* ---------- Regeln ---------- */
const wocheJetzt = isoWoche(heute);
if (B.budget.woche !== wocheJetzt) { B.budget.woche = wocheJetzt; B.budget.verbraucht_woche = 0; }

const pos = id => B.positionen.find(p => p.id === id);
const wertVon = p => stueck(p) * letzter(p.sym)[1];
const gesamtwert = () => B.cash + B.positionen.reduce((a, p) => a + wertVon(p), 0);
const quote = p => wertVon(p) / gesamtwert() * 100;
const trades = [];

function handle(p, betrag, grund, regel) {   // betrag > 0 Kauf, < 0 Verkauf
  const preis = letzter(p.sym)[1], sp = Math.abs(betrag) * (p.klasse === "Einzelaktie" ? 0.001 : SPREAD);
  let st = 0;
  if (betrag > 0) {
    p.lose.push({ d: kursDatum, stueck: betrag / preis, preis: r4(preis) });
    B.cash -= betrag + ORDER + sp;
  } else {
    let rest = Math.min(-betrag / preis, stueck(p)), kosten = 0, aeltestes = kursDatum; const erloes = rest * preis;
    while (rest > 1e-9 && p.lose.length) {
      const l = p.lose[0], n = Math.min(l.stueck, rest);
      kosten += n * l.preis; if (l.d < aeltestes) aeltestes = l.d; l.stueck -= n; rest -= n; if (l.stueck < 1e-9) p.lose.shift();
    }
    const steuerfreiGold = p.klasse === "Gold" && tageZwischen(aeltestes, kursDatum) > 365;
    st = steuerfreiGold ? 0 : steuer(erloes - kosten - ORDER - sp, p.klasse, B);
    B.cash += erloes - ORDER - sp - st; B.steuern_gezahlt += st; betrag = -erloes;
  }
  B.budget.verbraucht_woche++; B.budget.verbraucht_jahr++;
  const t = { datum: kursDatum, aktion: betrag > 0 ? "Kauf" : "Verkauf", position: p.name, betrag: r2(Math.abs(betrag)), order: ORDER, spread: r2(sp), steuer: r2(st), grund, regel };
  B.transaktionen.push(t); trades.push(t);
}
const budgetReicht = n => B.budget.verbraucht_woche + n <= B.budget.pro_woche && B.budget.verbraucht_jahr + n <= B.budget.pro_jahr;

const welt = pos("welt"), geld = pos("geld"), gold = pos("gold"), kurz = pos("kurz");
const M = B.merker_regeln;
const kWelt = K.welt, brent = K.brent.wert;
const regeln = [];
const regel = (nr, bedingung, aktion, ist, naehe, ausgeloest, plan) => regeln.push({ nr, bedingung, aktion, ist, naehe: Math.round(klemme(naehe, 0, 1) * 100), ausgeloest, plan });

// 1 — Ölpreisschock (einzige Regel, die das Handelsbudget übergehen darf)
if (brent < 85) M.r1_aktiv = false;
regel(1, "Brent-Öl schließt über 95 $", "20 % der Welt-Aktien verkaufen, Erlös je zur Hälfte in Gold und kurzlaufende Anleihen",
  `Brent ${f(brent)} $` + (M.r1_aktiv ? " — bereits umgesetzt, scharf erst wieder unter 85 $" : ""), brent / 95, brent > 95 && !M.r1_aktiv && welt && gold && kurz,
  () => { const v = wertVon(welt) * 0.2; handle(welt, -v, `Regel 1: Brent bei ${f(brent)} $ über der Schwelle von 95 $.`, 1); const h = (v - 6) / 2; handle(gold, h, "Regel 1: Hälfte des Erlöses in die Krisenversicherung.", 1); handle(kurz, h, "Regel 1: Hälfte des Erlöses in kurzlaufende Anleihen.", 1); M.r1_aktiv = true; return 3; });

// 2 — Nachkauf im Rückgang, in drei Stufen
if (kWelt.unterHoch < 5) M.r2_stufe = 0;
const r2Schwellen = [12, 20, 28], r2Naechste = r2Schwellen[M.r2_stufe];
regel(2, "Welt-Aktien mehr als 12 % / 20 % / 28 % unter ihrem 52-Wochen-Hoch", "Je Stufe ein Drittel der Geldmarkt-Reserve in den Welt-ETF",
  `${f(kWelt.unterHoch, 1)} % unter Hoch` + (M.r2_stufe ? ` — ${M.r2_stufe} von 3 Stufen genutzt` : ""), r2Naechste ? kWelt.unterHoch / r2Naechste : 0,
  r2Naechste != null && kWelt.unterHoch >= r2Naechste && welt && geld && wertVon(geld) > 50,
  () => { const b = Math.min(wertVon(geld) - 5, geld.ziel / 100 * B.start_kapital / 3); handle(geld, -b, `Regel 2, Stufe ${M.r2_stufe + 1}: Welt-Aktien ${f(kWelt.unterHoch, 1)} % unter Hoch.`, 2); handle(welt, b - 4, `Regel 2, Stufe ${M.r2_stufe + 1}: Reserve wird im Rückgang investiert.`, 2); M.r2_stufe++; return 2; });

// 3 — Laufzeit verlängern
const kernFaellt = kern.length >= 3 && kern.at(-1)[1] < kern.at(-2)[1] && kern.at(-2)[1] <= kern.at(-3)[1];
const ezbErhoeht = dfr != null && dfrVor90 != null && dfr > dfrVor90;
const lang = inhalt.bot_regeln_ziele?.lang;
regel(3, "EZB hat in den letzten 90 Tagen erhöht UND die Kerninflation fällt", "Kurzlaufende Anleihen in Euro-Staatsanleihen aller Laufzeiten tauschen",
  `Einlagesatz ${f(dfr)} % (vor 90 Tagen ${f(dfrVor90)} %), Kerninflation ${kern.slice(-3).map(k => f(k[1], 1)).join(" → ")} %` + (M.r3_erledigt ? " — bereits umgesetzt" : ""),
  (ezbErhoeht ? 0.5 : 0) + (kernFaellt ? 0.5 : 0), ezbErhoeht && kernFaellt && !M.r3_erledigt && kurz && lang && S[lang],
  () => { const v = wertVon(kurz); handle(kurz, -v, "Regel 3: Zinsgipfel wahrscheinlich erreicht — kurze Laufzeiten abgeben.", 3);
    const neu = { id: "lang", name: "iShares Core € Govt Bond", isin: "IE00B4WXJJ64", sym: lang, klasse: "Anleihen", ter: 0.07, ziel: kurz.ziel, ausschuettend: true, these: "Längere Laufzeiten gewinnen, wenn die Zinsen wieder fallen.", lose: [], div_bis: kursDatum };
    B.positionen.push(neu); kurz.ziel = 0; handle(neu, v - 4, "Regel 3: längere Laufzeiten sichern das Zinsniveau.", 3); M.r3_erledigt = true; return 2; });

// 4 — Rebalancing
const abw = B.positionen.filter(p => p.ziel > 0).map(p => ({ p, a: quote(p) - p.ziel })).sort((x, y) => Math.abs(y.a) - Math.abs(x.a))[0];
regel(4, "Eine Position weicht mehr als 5 Prozentpunkte von ihrer Zielquote ab", "Diese Position auf die Zielquote zurückführen (Gegenseite: Geldmarkt)",
  `größte Abweichung: ${abw.p.kurzname} ${vz(abw.a, 1)} Punkte (Ziel ${abw.p.ziel} %, ist ${f(quote(abw.p), 1)} %)`, Math.abs(abw.a) / 5, Math.abs(abw.a) > 5,
  () => { const b = Math.abs(abw.a) / 100 * gesamtwert(), gegen = abw.p === geld ? welt : geld, zuViel = abw.a > 0;
    const von = zuViel ? abw.p : gegen, nach = zuViel ? gegen : abw.p, betrag = Math.min(b, wertVon(von) - 5);
    handle(von, -betrag, `Regel 4: ${abw.p.kurzname} liegt ${f(Math.abs(abw.a), 1)} Punkte ${zuViel ? "über" : "unter"} Ziel.`, 4); handle(nach, betrag - 4, "Regel 4: Gegenseite des Rebalancings.", 4); return 2; });

// 5 — Nachkauf nach einem Absturztag
regel(5, "Welt-Aktien fallen an einem Tag um mehr als 3 %", "300 € aus dem Geldmarkt in den Welt-ETF",
  `letzter Handelstag ${vz(kWelt.tag)} %`, Math.max(0, -kWelt.tag) / 3, kWelt.tag < -3 && M.r5_tag !== kursDatum && welt && geld && wertVon(geld) > 310,
  () => { handle(geld, -300, `Regel 5: Welt-Aktien ${vz(kWelt.tag)} % an einem Tag.`, 5); handle(welt, 296, "Regel 5: Nachkauf nach dem Absturztag.", 5); M.r5_tag = kursDatum; return 2; });

// 6 — Themenwetten begrenzen
const thema = B.positionen.filter(p => p.klasse === "Aktien Thema").sort((a, b) => quote(b) - quote(a))[0];
regel(6, "Ein Themen-ETF überschreitet 12 % Depotanteil", "Auf die Zielquote zurückstutzen, Erlös in den Geldmarkt",
  thema ? `${thema.kurzname} bei ${f(quote(thema), 1)} %` : "kein Themen-ETF im Depot", thema ? quote(thema) / 12 : 0, !!thema && quote(thema) > 12,
  () => { const b = (quote(thema) - thema.ziel) / 100 * gesamtwert(); handle(thema, -b, `Regel 6: ${thema.kurzname} bei ${f(quote(thema), 1)} % Depotanteil.`, 6); handle(geld, b - 4, "Regel 6: Erlös zurück in die Reserve.", 6); return 2; });

// 7 — Gold begrenzen
regel(7, "Gold überschreitet 15 % Depotanteil", "Auf 10 % zurückstutzen, Erlös in den Geldmarkt",
  gold ? `Gold bei ${f(quote(gold), 1)} %` : "kein Gold im Depot", gold ? quote(gold) / 15 : 0, !!gold && quote(gold) > 15,
  () => { const b = (quote(gold) - 10) / 100 * gesamtwert(); handle(gold, -b, `Regel 7: Gold bei ${f(quote(gold), 1)} % Depotanteil.`, 7); handle(geld, b - 4, "Regel 7: Erlös zurück in die Reserve.", 7); return 2; });

// Ausführen in fester Rangfolge; Regel 8 (Handelsbudget) steht über allem außer Regel 1
const brauchtOrders = { 1: 3, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2 };
for (const nr of [1, 7, 6, 5, 2, 4, 3]) {
  const r = regeln.find(x => x.nr === nr);
  if (!r.ausgeloest) { r.status = r.naehe >= 80 ? "nah dran" : "ruhig"; continue; }
  if (trades.length && nr !== 1) { r.status = "wartet"; r.ist += " — heute wurde schon gehandelt, Prüfung morgen erneut"; continue; }
  if (nr !== 1 && !budgetReicht(brauchtOrders[nr])) {
    r.status = "gesperrt"; r.ist += " — ausgelöst, aber das Handelsbudget ist erschöpft";
    if (M.gesperrt_notiz !== wocheJetzt + "/" + nr) { journal(`Regel ${nr} hat ausgelöst — und ich handle trotzdem nicht`, `Bedingung erfüllt (${r.ist}). Das Handelsbudget dieser Woche ist aber aufgebraucht, und es steht über jeder Regel außer dem Ölpreisschock. Ich prüfe am nächsten Handelstag erneut.`); M.gesperrt_notiz = wocheJetzt + "/" + nr; }
    continue;
  }
  const vorher = gesamtwert();
  r.plan(); r.status = "gehandelt";
  const kosten = trades.reduce((a, t) => a + t.order + t.spread + t.steuer, 0);
  journal(`Regel ${nr} ausgeführt: ${r.aktion}`, `Auslöser: ${r.bedingung} — Stand: ${r.ist}. ${trades.map(t => `${t.aktion} ${t.position} für ${f(t.betrag)} €`).join(", ")}. Kosten dieser Umschichtung: ${f(kosten)} € (Orders, Spread, Steuern). Depotwert davor ${f(vorher)} €, danach ${f(gesamtwert())} €.`, kursDatum);
}
regeln.push({ nr: 8, bedingung: `Handelsbudget: höchstens ${B.budget.pro_woche} Orders pro Woche und ${B.budget.pro_jahr} pro Jahr`, aktion: "Nicht handeln, egal welche Regel greift — außer Regel 1",
  ist: `${B.budget.verbraucht_woche} von ${B.budget.pro_woche} diese Woche, ${B.budget.verbraucht_jahr} von ${B.budget.pro_jahr} dieses Jahr`, naehe: Math.round(Math.max(B.budget.verbraucht_woche / B.budget.pro_woche, B.budget.verbraucht_jahr / B.budget.pro_jahr) * 100),
  status: budgetReicht(1) ? "ruhig" : "gesperrt" });
regeln.sort((a, b) => a.nr - b.nr).forEach(r => { delete r.plan; delete r.ausgeloest; });

/* ---------- Signalbuch: jede Kauf-/Verkaufsansage wird festgehalten und nachgerechnet ---------- */
Z.buch ??= [];
const katSym = sym => inhalt.katalog.find(k => k.sym === sym);
const buche = (id, typ, sym, titel, herkunft, bot) => {
  if (Z.buch.some(e => e.id === id) || !S[sym]) return;
  Z.buch.push({ id, datum: kursDatum, typ, sym, name: katSym(sym)?.n || sym, kurs: +letzter(sym)[1].toPrecision(7), titel, herkunft, bot });
};

// News-Signale aus dem Kommentar: der Bot vollzieht sie mit Spielgeld nach (300 € je Signal)
for (const e of Z.buch.filter(e => e.bot === "offen")) {
  const k = katSym(e.sym), p = B.positionen.find(p => p.sym === e.sym && stueck(p) > 1e-6);
  if (!k || !S[e.sym] || S[e.sym].waehrung !== "EUR") { e.bot = "nicht nachgebildet (kein Euro-Kurs)"; continue; }
  if (tageZwischen(e.datum, kursDatum) > 7) { e.bot = "verfallen — eine Woche lang kein Handelsbudget frei"; continue; }
  if (trades.length) continue;
  if (e.typ === "kaufen") {
    const sat = B.positionen.filter(p => !p.ziel).reduce((a, p) => a + wertVon(p), 0) / gesamtwert() * 100;
    if (sat > 15) { e.bot = "nicht gekauft — Obergrenze von 15 % für News-Wetten erreicht"; continue; }
    if (!budgetReicht(2) || !geld || wertVon(geld) < 310) continue;
    let q = B.positionen.find(p => p.sym === e.sym);
    if (!q) { q = { id: "n-" + e.sym, name: k.n, kurzname: k.k, isin: k.isin, sym: e.sym, klasse: k.kl, ter: k.ter || 0, ziel: 0, ausschuettend: false, these: "News-Signal: " + e.titel, lose: [], div_bis: kursDatum }; B.positionen.push(q); }
    handle(geld, -300, `News-Signal „${e.titel}“: 300 € aus der Reserve.`, 9); handle(q, 296, `News-Signal „${e.titel}“ mit Spielgeld nachvollzogen.`, 9);
  } else {
    if (!p) { e.bot = "nicht im Bot-Depot — nur beobachtet"; continue; }
    if (!budgetReicht(2)) continue;
    const vor = B.cash; handle(p, -(p.ziel ? wertVon(p) * 0.2 : wertVon(p)), `News-Signal „${e.titel}“.`, 9);
    if (geld && B.cash - vor > 20) handle(geld, (B.cash - vor - 1) / 1.001, "Erlös aus dem News-Signal zurück in die Reserve.", 9);
  }
  e.bot = "ausgeführt am " + deDatum(kursDatum);
  journal(`News-Signal nachvollzogen: ${e.titel}`, `${trades.map(t => `${t.aktion} ${t.position} für ${f(t.betrag)} €`).join(", ")}. Ob das Signal etwas taugt, zeigt ab jetzt das Signalbuch — dort wird der Kurs seit der Ansage mitgeschrieben.`, kursDatum);
}
if (B.cash < -0.005) throw new Error("Cash negativ — Lauf abgebrochen, nichts gespeichert");
if (trades.length && B.verlauf.length) B.verlauf[B.verlauf.length - 1][1] = r2(gesamtwert());

B.journal = B.journal.slice(-40);
const botWert = gesamtwert(), bmWert = BM.cash + stueck(BM) * letzter(BM.sym)[1];
const orderSumme = B.transaktionen.reduce((a, t) => a + t.order, 0), spreadSumme = B.transaktionen.reduce((a, t) => a + t.spread, 0);

/* =============================================================================
   3. Ampel, Barometer, Signale, Prognosen, Termine
   ============================================================================= */
const realzins = estr != null && infl ? estr - 0.1 - infl[1] : null;
const A = [];
const amp = (name, gewicht, regelText, ist, ampel, text) => A.push({ name, gewicht, regel: regelText, ist, ampel, text });
if (cape != null) amp("Bewertung", 3, "CAPE über 30 → rot · 20 bis 30 → gelb · unter 20 → grün", `CAPE ${f(cape, 1)}`, cape > 30 ? "rot" : cape >= 20 ? "gelb" : "gruen",
  cape > 30 ? "Der stärkste Gegenwind. Bei so teurem Einstieg waren die folgenden zehn Jahre historisch unterdurchschnittlich — mit großer Streuung." : cape >= 20 ? "Über dem langfristigen Mittel von rund 17, aber nicht extrem." : "Historisch günstiger Einstieg.");
if (kWelt.s200) { const ab = (kWelt.wert / kWelt.s200 - 1) * 100;
  amp("Trend", 2, "Welt-ETF über seinem 200-Tage-Schnitt → grün · bis 3 % darunter → gelb · sonst rot", `${vz(ab, 1)} % zum 200-Tage-Schnitt`, ab >= 0 ? "gruen" : ab > -3 ? "gelb" : "rot",
    ab >= 0 ? "Der Aufwärtstrend ist intakt. Kurzfristig das verlässlichere Signal als die Bewertung." : "Der Markt läuft unter seinem langfristigen Schnitt. Für Sparpläne egal, für große Einmalbeträge ein Grund zu staffeln."); }
amp("Streuung im Index", 2, "Top-10-Gewicht im S&P 500 über 35 % → rot · 25 bis 35 % → gelb", `${f(inhalt.bewertung.top10.wert, 0)} % (${inhalt.bewertung.top10.stand})`, inhalt.bewertung.top10.wert > 35 ? "rot" : inhalt.bewertung.top10.wert >= 25 ? "gelb" : "gruen",
  "Ein Welt-ETF ist heute weniger gestreut, als der Name verspricht. Kein Grund, ihn nicht zu kaufen — aber einer, keine Tech-Einzelwette danebenzulegen.");
if (dfr != null) amp("Zinsen", 2, "EZB hat in den letzten 90 Tagen erhöht → gelb · gesenkt oder unverändert → grün", `Einlagesatz ${f(dfr)} %` + (dfrAenderung ? `, zuletzt geändert am ${deDatum(dfrAenderung.datum)}` : ""), ezbErhoeht ? "gelb" : "gruen",
  ezbErhoeht ? "Steigende Zinsen bremsen lange Anleihen und Immobilienwerte, helfen aber Geldmarkt und Tagesgeld." : "Kein Gegenwind von der Zinsseite.");
amp("Energiepreis", 2, "Brent über 95 $ → rot · 80 bis 95 $ → gelb · darunter grün", `Brent ${f(brent)} $`, brent > 95 ? "rot" : brent >= 80 ? "gelb" : "gruen",
  brent > 95 ? "Öl auf Schock-Niveau treibt die Inflation und drückt auf Gewinne." : brent >= 80 ? "Erhöht, aber kein Schock. Die Energiepreise bleiben der Punkt, an dem die Lage am schnellsten kippen kann." : "Energie ist kein Belastungsfaktor.");
if (realzins != null) amp("Alternative Tagesgeld", 1, "Geldmarktzins unter der Inflation → grün fürs Anlegen · darüber → gelb", `${f(estr - 0.1)} % Zins gegen ${f(infl[1], 1)} % Inflation`, realzins < 0 ? "gruen" : "gelb",
  realzins < 0 ? `Liegenlassen kostet aktuell rund ${f(-realzins, 1)} % Kaufkraft im Jahr — das spricht für das Anlegen von Geld, das du lange nicht brauchst.` : "Sicheres Geld hält gerade die Kaufkraft. Der Druck, ins Risiko zu gehen, ist klein.");
const punkte = A.reduce((a, x) => a + x.gewicht * (x.ampel === "gruen" ? 1 : x.ampel === "gelb" ? 0.5 : 0), 0) / A.reduce((a, x) => a + x.gewicht, 0);
const ampelGesamt = punkte >= 0.67 ? "gruen" : punkte >= 0.4 ? "gelb" : "rot";
const ampelText = { gruen: "Gute Ausgangslage für einen Einstieg. Einmalanlage oder Sparplan — beides vertretbar.", gelb: "Investieren ja, aber gestaffelt und mit gedämpfter Erwartung: größere Beträge auf mehrere Monate verteilen, Sparpläne unverändert laufen lassen.", rot: "Schwierige Ausgangslage für große Einmalbeträge. Sparpläne laufen weiter, Neues nur in kleinen Raten. Das ist ausdrücklich kein Verkaufssignal." }[ampelGesamt];

const teile = [
  ["Nervosität (VIX)", K.vix ? skala(K.vix.wert, 12, 40) : 30, 0.35, K.vix ? `VIX ${f(K.vix.wert, 1)}` : "nicht verfügbar"],
  ["Abstand zum Hoch", skala(kWelt.unterHoch, 0, 20), 0.25, `${f(kWelt.unterHoch, 1)} % unter 52-Wochen-Hoch`],
  ["Bewertung", cape != null ? skala(cape, 20, 45) : 50, 0.15, cape != null ? `CAPE ${f(cape, 1)}` : "nicht verfügbar"],
  ["Ölpreis", skala(brent, 70, 110), 0.15, `Brent ${f(brent)} $`],
  ["Inflation", infl ? skala(infl[1], 2, 5) : 30, 0.10, infl ? `${f(infl[1], 1)} %` : "nicht verfügbar"]
];
const baro = Math.round(teile.reduce((a, t) => a + t[1] * t[2], 0));
const baroText = baro < 30 ? "Ruhig. Geringe Schwankungen, keine akuten Belastungen." : baro < 50 ? "Normal. Die üblichen Sorgen, nichts Außergewöhnliches." : baro < 70 ? "Erhöht. Mehrere Belastungen gleichzeitig — eine Umgebung zum planmäßigen Weiterinvestieren, nicht zum Nachlegen aus Angst, etwas zu verpassen." : "Stress. Starke Ausschläge sind wahrscheinlich. Genau jetzt gilt der Plan — nicht das Bauchgefühl.";

/* Signale — jedes mit der Regel, die es ausgelöst hat */
const signale = [];
const sig = (stufe, titel, text, regelText, betrifft) => signale.push({ stufe, titel, text, regel: regelText, betrifft });
if (kWelt.unterHoch >= 20) sig("dringend", `Kursrutsch: Welt-Aktien ${f(kWelt.unterHoch, 0)} % unter ihrem Hoch — nicht verkaufen`, "Das ist ein Bärenmarkt. Historisch der Moment, in dem Privatanleger am meisten Geld verlieren — nicht durch den Rückgang, sondern durch den Verkauf. Sparpläne laufen lassen; wer Reserve und Nerven hat, kauft gestaffelt nach.", "Welt-ETF ≥ 20 % unter 52-Wochen-Hoch", "Aktien");
else if (kWelt.unterHoch >= 10) sig("beobachten", `Rücksetzer: Welt-Aktien ${f(kWelt.unterHoch, 0)} % unter ihrem Hoch`, "Eine Korrektur dieser Größe kommt im Schnitt etwa alle ein bis zwei Jahre vor. Kein Handlungsbedarf — Sparpläne kaufen jetzt günstiger ein als vor ein paar Wochen.", "Welt-ETF 10–20 % unter 52-Wochen-Hoch", "Aktien");
else if (kWelt.unterHoch < 1.5) sig("info", "Welt-Aktien nahe Rekord — kein Verkaufssignal", "Einstiege nahe einem Hoch sind historisch im Mittel nicht schlechter gelaufen als andere, weil Märkte die meiste Zeit in der Nähe ihrer Hochs stehen. Wer einen Sparplan hat: einfach laufen lassen.", "Welt-ETF weniger als 1,5 % unter 52-Wochen-Hoch", "Aktien");
if (kWelt.tag <= -3) sig("beobachten", `Absturztag: Welt-Aktien ${vz(kWelt.tag, 1)} %`, "Ein einzelner sehr schwacher Tag sagt nichts über die nächsten Monate. Die stärksten Erholungstage liegen statistisch direkt neben den schwächsten — wer heute verkauft, verpasst sie.", "Tagesverlust Welt-ETF größer als 3 %", "Aktien");
if (K.gold) { if (K.gold.unterHoch < 5) sig("beobachten", "Gold nahe Rekord — nur gestaffelt aufbauen", `Bei ${f(K.gold.wert, 0)} $ ist viel Krisenangst im Preis. Als Versicherung bis etwa 10 % des Depots sinnvoll, aber über mehrere Monatsraten statt auf einen Schlag.`, "Gold weniger als 5 % unter 52-Wochen-Hoch", "Gold");
  else if (K.gold.unterHoch > 12) sig("info", `Gold ${f(K.gold.unterHoch, 0)} % unter seinem Hoch`, "Gold schwankt stärker, als sein Ruf vermuten lässt, und zahlt keine Zinsen. Es bleibt eine Versicherung, kein Renditebringer — die Zielquote ändert sich durch den Rückgang nicht.", "Gold mehr als 12 % unter 52-Wochen-Hoch", "Gold"); }
if (dfrAenderung && tageZwischen(dfrAenderung.datum, heute) <= 90) sig(dfrAenderung.auf > dfrAenderung.von ? "beobachten" : "info",
  `EZB hat den Leitzins ${dfrAenderung.auf > dfrAenderung.von ? "erhöht" : "gesenkt"}: ${f(dfrAenderung.von)} → ${f(dfrAenderung.auf)} %`,
  dfrAenderung.auf > dfrAenderung.von ? "Höhere Zinsen drücken die Kurse lang laufender Anleihen. Kurzläufer und Geldmarkt-ETFs liefern fast dieselbe Rendite bei einem Bruchteil des Kursrisikos — und Tagesgeldzinsen sollten nachziehen: Angebot prüfen." : "Fallende Zinsen heben die Kurse lang laufender Anleihen und senken die Tagesgeldzinsen. Wer Zinsen sichern will, schaut jetzt auf Festgeld.",
  "Änderung des EZB-Einlagesatzes in den letzten 90 Tagen", "Anleihen");
if (realzins != null && realzins < 0) sig("info", "Tagesgeld verliert real an Wert", `${f(estr - 0.1)} % Zins gegen ${f(infl[1], 1)} % Inflation bedeutet rund ${f(realzins, 1)} % Kaufkraft pro Jahr. Für den Notgroschen ist das der Preis der Verfügbarkeit und völlig in Ordnung. Für Geld, das du Jahre nicht brauchst, ist es die teuerste sichere Option.`, "Geldmarktzins nach Kosten kleiner als Inflationsrate", "Geldmarkt");
if (brent > 95) sig("beobachten", `Ölpreis über 95 $ (aktuell ${f(brent)} $)`, "Teures Öl treibt die Inflation und belastet Unternehmen wie Verbraucher. Für ein breit gestreutes Depot kein Grund zum Umbau — der Testdepot-Bot schichtet nach Regel 1 einen Teil in Gold und Kurzläufer um.", "Brent-Schlusskurs über 95 $", "Aktien");
if (K.vix && K.vix.wert > 30) sig("beobachten", `Hohe Nervosität am Markt (VIX ${f(K.vix.wert, 0)})`, "Starke Tagesschwankungen in beide Richtungen sind jetzt normal. Kurse seltener anschauen hilft nachweislich mehr als jede Umschichtung.", "VIX über 30", "Aktien");
if (K.btc && K.btc.unterHoch > 30) sig("info", `Bitcoin ${f(K.btc.unterHoch, 0)} % unter seinem Jahreshoch`, "Rückgänge dieser Größe sind bei Krypto der Normalfall, nicht die Ausnahme. Deshalb gilt die Grenze: höchstens ein kleiner einstelliger Prozentanteil, und nur Geld, dessen Verlust nichts an deinem Plan ändert.", "Bitcoin mehr als 30 % unter 52-Wochen-Hoch", "Krypto");
if (trades.length) sig("info", "Der Testdepot-Bot hat heute gehandelt", trades.map(t => `${t.aktion} ${t.position} (${f(t.betrag)} €)`).join(", ") + ". Begründung und Kosten stehen im Bereich „Bot“.", "Eine Handelsregel des Bots wurde ausgelöst", "Bot");
const rang = { dringend: 0, beobachten: 1, info: 2 };
signale.sort((a, b) => rang[a.stufe] - rang[b.stufe]);

/* Aktionen — die klare Ansage: was, wie viel, warum. Beträge rechnet die App aus den Angaben des Nutzers. */
const aktionen = [];
const WELT = "VGWL.DE", monatId = heute.slice(0, 7);
aktionen.push({ id: "plan-" + monatId, typ: "kaufen", sym: WELT, basis: "plan", prozent: 100, ab_stufe: 1, herkunft: "regel", titel: "Monatsrate wie geplant investieren",
  warum: "Regelmäßig kaufen schlägt Abwarten in den allermeisten Fällen — du kaufst automatisch mehr Anteile, wenn es billig ist. Kein Ereignis der letzten Tage ändert daran etwas.", ausloeser: "Dein Plan — gilt jeden Monat" });
buche("plan-" + monatId, "kaufen", WELT, "Monatsrate investieren", "regel", "Bot hält seine Aufteilung");
const raten = { gruen: 1, gelb: 6, rot: 12 }[ampelGesamt];
aktionen.push({ id: "einmal", typ: "kaufen", sym: WELT, basis: "frei", prozent: Math.round(100 / raten), ab_stufe: 2, herkunft: "regel",
  titel: raten === 1 ? "Größeren Betrag jetzt auf einmal anlegen" : `Größeren Betrag in ${raten} Monatsraten anlegen`,
  warum: ampelText, ausloeser: `Kaufampel steht auf ${ampelGesamt === "gruen" ? "Grün" : ampelGesamt === "gelb" ? "Gelb" : "Rot"} (${Math.round(punkte * 100)} von 100 Punkten)` });
const dip = kWelt.unterHoch >= 30 ? 3 : kWelt.unterHoch >= 20 ? 2 : kWelt.unterHoch >= 10 ? 1 : 0;
if (kWelt.unterHoch < 5) Z.merker.dip = 0;
if (dip) {
  aktionen.unshift({ id: "dip" + dip, typ: "kaufen", sym: WELT, basis: "frei", prozent: 33, ab_stufe: 2, herkunft: "regel", wichtig: true, titel: `Nachkaufen: Welt-Aktien ${f(kWelt.unterHoch, 0)} % unter ihrem Hoch`,
    warum: "Rücksetzer dieser Größe waren historisch gute Einstiege für Geld, das zehn Jahre und länger liegen bleiben kann. Ein Drittel deiner freien Reserve — nicht alles, denn es kann weiter fallen.", ausloeser: `Welt-ETF ${f(kWelt.unterHoch, 1)} % unter 52-Wochen-Hoch (Stufe ${dip} von 3)` });
  if (dip > (Z.merker.dip || 0)) { buche(`dip${dip}-${kursDatum}`, "kaufen", WELT, `Nachkauf-Stufe ${dip}: ${f(kWelt.unterHoch, 0)} % unter Hoch`, "regel", "Bot-Regel 2"); Z.merker.dip = dip; }
}
if (kWelt.tag <= -3) {
  aktionen.unshift({ id: "absturz", typ: "kaufen", sym: WELT, basis: "plan", prozent: 100, ab_stufe: 2, herkunft: "regel", wichtig: true, titel: `Absturztag (${vz(kWelt.tag, 1)} %): eine Monatsrate extra kaufen`,
    warum: "Nicht verkaufen. Die stärksten Erholungstage liegen statistisch direkt neben den schwächsten. Wer Reserve hat, legt eine zusätzliche Monatsrate nach.", ausloeser: `Welt-ETF ${vz(kWelt.tag, 1)} % an einem Tag` });
  buche("absturz-" + kursDatum, "kaufen", WELT, `Absturztag ${vz(kWelt.tag, 1)} %: extra kaufen`, "regel", "Bot-Regel 5");
}
if (brent > 95) {
  aktionen.unshift({ id: "oel", typ: "verkaufen", sym: WELT, basis: "position", prozent: 20, ab_stufe: 3, herkunft: "regel", wichtig: true, titel: "Ölpreisschock: ein Fünftel der Aktien in Gold und Kurzläufer umschichten",
    warum: "Öl über 95 $ treibt die Inflation und drückt auf Unternehmensgewinne. Ein Teilverkauf senkt das Risiko, ohne den Markt zu verlassen. Zurück, sobald Brent unter 85 $ fällt.", ausloeser: `Brent schließt bei ${f(brent)} $` });
  if (!Z.merker.oel) { buche("oel-" + kursDatum, "verkaufen", WELT, `Ölpreisschock: Brent ${f(brent)} $`, "regel", "Bot-Regel 1"); Z.merker.oel = true; }
} else if (brent < 85) Z.merker.oel = false;
if (K.gold && K.gold.unterHoch < 5) aktionen.push({ id: "gold", typ: "halten", sym: "PPFB.DE", basis: "", prozent: 0, ab_stufe: 2, herkunft: "regel", titel: "Gold: halten, nicht nachkaufen",
  warum: `Bei ${f(K.gold.wert, 0)} $ steckt viel Krisenangst im Preis. Wer schon bis zu 10 % Gold hat, lässt es liegen; wer keins hat, baut höchstens in kleinen Monatsraten auf.`, ausloeser: "Gold weniger als 5 % unter seinem Rekord" });

// Signalbuch nachrechnen: Was ist aus jeder Ansage geworden?
const buchAnzeige = Z.buch.filter(e => S[e.sym]).map(e => {
  const jetzt = letzter(e.sym)[1], seit = (jetzt / e.kurs - 1) * 100, w0 = preisAm(WELT, e.datum), weltSeit = w0 ? (kWelt.wert / w0 - 1) * 100 : null;
  const alter = tageZwischen(e.datum, kursDatum);
  const urteil = alter < 5 ? "zu früh" : (e.typ === "kaufen" ? seit > 0 : seit < 0) ? "richtig" : "falsch";
  return { ...e, jetzt: +jetzt.toPrecision(7), seit: r2(seit), welt_seit: weltSeit == null ? null : r2(weltSeit), tage: alter, urteil, w: S[e.sym].waehrung };
}).reverse().slice(0, 40);
Z.buch = Z.buch.slice(-80);
const gewertet = buchAnzeige.filter(e => e.urteil !== "zu früh");
const buchBilanz = { gesamt: gewertet.length, richtig: gewertet.filter(e => e.urteil === "richtig").length, quote: gewertet.length ? Math.round(gewertet.filter(e => e.urteil === "richtig").length / gewertet.length * 100) : null };

/* Prognosen — maschinell prüfbar */
const PR = Z.prognosen;
function pruefe(p) {
  const t = p.test; if (!t || t.typ === "manuell") return null;
  const r = reihe(MARKT.find(m => m.id === t.markt)?.sym).filter(x => x[0] > p.gestellt && x[0] <= p.pruefen);
  if (!r.length) return null;
  const max = r.reduce((a, x) => x[1] > a[1] ? x : a), min = r.reduce((a, x) => x[1] < a[1] ? x : a), ende = r.at(-1);
  const ein = t.einheit || "";
  if (t.typ === "nie_ueber") return max[1] > t.schwelle ? [false, `Am ${deDatum(max[0])} wurden ${f(max[1])} ${ein} erreicht — über der Schwelle von ${f(t.schwelle)} ${ein}.`] : [true, `Höchster Schlussstand im Zeitraum: ${f(max[1])} ${ein} am ${deDatum(max[0])}.`];
  if (t.typ === "nie_unter") return min[1] < t.schwelle ? [false, `Am ${deDatum(min[0])} wurden ${f(min[1])} ${ein} erreicht — unter der Schwelle von ${f(t.schwelle)} ${ein}.`] : [true, `Tiefster Schlussstand im Zeitraum: ${f(min[1])} ${ein} am ${deDatum(min[0])}.`];
  const txt = `Schlussstand am ${deDatum(ende[0])}: ${f(ende[1])} ${ein} (Schwelle ${f(t.schwelle)} ${ein}).`;
  if (t.typ === "ende_ueber") return [ende[1] > t.schwelle, txt];
  if (t.typ === "ende_unter") return [ende[1] < t.schwelle, txt];
  return null;
}
for (const p of PR.offen) if (p.test && p.test.schwelle == null && p.test.faktor) p.test.schwelle = r2(preisAm(MARKT.find(m => m.id === p.test.markt).sym, p.gestellt) * p.test.faktor);
for (const p of [...PR.offen]) {
  // Eine „nie über/unter“-Prognose ist sofort widerlegt, sobald die Schwelle reißt — nicht erst am Prüftag
  const faellig = p.pruefen <= kursDatum, erg = pruefe(p);
  const vorzeitig = erg && !erg[0] && /^nie_/.test(p.test?.typ || "");
  if (!erg || !(faellig || vorzeitig)) continue;
  PR.offen.splice(PR.offen.indexOf(p), 1);
  PR.abgeschlossen.unshift({ ...p, ergebnis: erg[0] ? "getroffen" : "daneben", ausgang: erg[1], geprueft: faellig ? p.pruefen : kursDatum });
}
// Jeden Monat eine Basisraten-Prognose, damit eine ehrliche Trefferbilanz entsteht
const monat = heute.slice(0, 7);
if (PR.monat !== monat) {
  PR.monat = monat;
  PR.offen.push({ id: "M-" + monat, gestellt: kursDatum, pruefen: tagPlus(kursDatum, 30), wahrscheinlichkeit: 62,
    behauptung: `Der Welt-ETF schließt am ${deDatum(tagPlus(kursDatum, 30))} höher als heute (${f(kWelt.wert)} €).`,
    begruendung: "Reine Basisrate, keine Marktmeinung: Seit 1950 endeten rund 62 von 100 Monaten im S&P 500 im Plus. Diese Prognose wird jeden Monat gestellt — liegt die App langfristig deutlich öfter oder seltener richtig als in 62 % der Fälle, stimmt etwas mit der Annahme nicht.",
    widerlegt_wenn: `Schlusskurs am Prüftag bei oder unter ${f(kWelt.wert)} €.`, was_dann: "Nichts. Ein schwacher Monat ist kein Signal. Die Prognose dient der Kalibrierung, nicht dem Handeln.",
    test: { typ: "ende_ueber", markt: "welt", schwelle: r2(kWelt.wert), einheit: "€" } });
}
PR.abgeschlossen = PR.abgeschlossen.slice(0, 30);
const treffer = PR.abgeschlossen.filter(p => p.ergebnis === "getroffen").length, anzahl = PR.abgeschlossen.length;
const bilanz = { gesamt: anzahl, getroffen: treffer, daneben: anzahl - treffer, quote: anzahl ? Math.round(treffer / anzahl * 100) : null,
  erwartet: anzahl ? Math.round(PR.abgeschlossen.reduce((a, p) => a + p.wahrscheinlichkeit, 0) / anzahl) : null };

/* Termine */
const termine = [];
const term = (iso, termin, warum, relevanz, ca = false) => { if (iso >= heute && iso <= tagPlus(heute, 75)) termine.push({ iso, termin, warum, relevanz, ca }); };
for (const t of inhalt.termine || []) term(t.iso, t.termin, t.warum, t.relevanz, !!t.ca);
for (let i = 0; i < 3; i++) {
  const d = new Date(heute + "T12:00:00Z"); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + i);
  const ersterFr = new Date(d); ersterFr.setUTCDate(1 + ((5 - d.getUTCDay() + 7) % 7));
  term(ersterFr.toISOString().slice(0, 10), "US-Arbeitsmarktbericht", "Wichtigster Einzelwert für den Kurs der US-Notenbank. Starke Zahlen schieben Zinssenkungen weiter weg.", 4, true);
  const mitte = new Date(d); mitte.setUTCDate(12);
  term(mitte.toISOString().slice(0, 10), "US-Verbraucherpreise", "Zeigt, ob die Inflation in den USA nachlässt — bewegt Anleihen und Tech-Aktien am stärksten.", 4, true);
  const anfang = new Date(d); anfang.setUTCDate(2);
  term(anfang.toISOString().slice(0, 10), "Euroraum-Inflation (Schnellschätzung)", "Die Zahl, an der die EZB ihre nächste Zinsentscheidung ausrichtet.", 4, true);
}
term((+heute.slice(0, 4) + 1) + "-01-02", "Vorabpauschale wird eingezogen", "Broker buchen die Steuer auf thesaurierende Fonds vom Verrechnungskonto ab. Sorge dafür, dass dort etwas Geld liegt — und dass dein Freistellungsauftrag gestellt ist.", 3);
termine.sort((a, b) => a.iso < b.iso ? -1 : 1);

/* =============================================================================
   4. Datenblock zusammenstellen
   ============================================================================= */
const markt = MARKT.filter(m => K[m.id]).map(m => { const k = K[m.id];
  return { id: m.id, name: m.name, kurz: m.kurz, gruppe: m.gruppe, einheit: m.einheit, nk: m.nk, wert: k.wert, delta: m.pp ? r2(k.tagAbs) : r2(k.tag), pp: !!m.pp, monat: m.pp ? null : r2(k.monat), unterHoch: r2(k.unterHoch), datum: k.datum, verlauf: reihe(m.sym).slice(-60).map(x => +x[1].toPrecision(6)) }; });
const zins = (id, name, kurz, wert, datum, hinweis, verlauf) => wert != null && markt.push({ id, name, kurz, gruppe: "zinsen", einheit: "%", nk: 2, wert, delta: null, pp: true, datum, hinweis, verlauf: verlauf || [] });
if (yc10R?.length) { const a = yc10R.at(-1), b = yc10R.at(-2); markt.push({ id: "eu10", name: "Euro-Staatsanleihen 10 Jahre (AAA)", kurz: "Euro 10 J.", gruppe: "zinsen", einheit: "%", nk: 2, wert: r2(a[1]), delta: b ? r2(a[1] - b[1]) : null, pp: true, datum: a[0], verlauf: yc10R.slice(-60).map(x => r2(x[1])) }); }
zins("ezb", "EZB-Einlagesatz", "EZB-Zins", dfr, dfrR?.at(-1)?.[0] ?? null, dfrAenderung ? `zuletzt geändert am ${deDatum(dfrAenderung.datum)}` : "");
zins("estr", "Tagesgeld-Referenz (€STR)", "€STR", estr, estrR?.at(-1)?.[0] ?? null, "dem folgen Geldmarkt-ETFs");
if (infl) zins("infl", "Inflation im Euroraum", "Inflation", infl[1], infl[0], `Kernrate ${kern.length ? f(kern.at(-1)[1], 1) : "–"} %`);

const kurse = {};
for (const sym of katalogSyms) {
  const k = kennzahlen(sym); if (!k) continue;
  const w = S[sym].waehrung, fx = eurJe(w);
  kurse[sym] = { k: +k.wert.toPrecision(7), w, e: fx ? +(k.wert * fx).toPrecision(7) : null, d: r2(k.tag), m: r2(k.monat), j: k.jahr == null ? null : r2(k.jahr), a: r2(k.unterHoch), dt: k.datum, v: reihe(sym).slice(-60).map(x => +x[1].toPrecision(5)) };
}

const platz = { gold: f(K.gold?.wert, 0), brent: f(brent), btc: f(K.btc?.wert, 0), btc_unter_hoch: f(K.btc?.unterHoch, 0), estr_netto: estr != null ? f(estr - 0.1, 1) : "–", inflation: infl ? f(infl[1], 1) : "–",
  kurz_rendite: estr != null ? f(estr + 0.15, 1) : "–", ezb: f(dfr), cape: f(cape, 1), welt_unter_hoch: f(kWelt.unterHoch, 1), real: realzins != null ? f(realzins, 1) : "–" };

const autoLage = (() => {
  const richtung = kWelt.tag > 0.3 ? "legen zu" : kWelt.tag < -0.3 ? "geben nach" : "treten auf der Stelle";
  const titel = `Welt-Aktien ${richtung} (${vz(kWelt.tag, 1)} %) — Ampel ${ampelGesamt === "gruen" ? "grün" : ampelGesamt}`;
  const s = [];
  s.push(`Der weltweite Aktienmarkt schloss am ${deDatum(kWelt.datum)} ${vz(kWelt.tag)} % und liegt ${f(kWelt.unterHoch, 1)} % unter seinem 52-Wochen-Hoch; auf Monatssicht sind es ${vz(kWelt.monat, 1)} %.`);
  if (K.dax && K.spx) s.push(`DAX ${vz(K.dax.tag, 1)} %, S&P 500 ${vz(K.spx.tag, 1)} %.`);
  s.push(`Brent-Öl kostet ${f(brent)} $, Gold ${f(K.gold?.wert, 0)} $.`);
  if (dfr != null && infl) s.push(`Die EZB hält den Einlagesatz bei ${f(dfr)} %, die Inflation im Euroraum liegt bei ${f(infl[1], 1)} %.`);
  s.push(ampelText);
  return { titel, text: s.join(" ") };
})();

const D = {
  version: 2, stand: jetzt.toISOString(), lauf_datum: heute, lauf_uhr: uhr, lauf: (Z.lauf = (Z.lauf || 0) + 1), kurs_datum: kursDatum,
  platz, markt,
  lage: { ...autoLage, auto_titel: autoLage.titel, auto_text: autoLage.text, vonKI: false },
  barometer: { wert: baro, text: baroText, teile: teile.map(t => ({ name: t[0], wert: Math.round(t[1]), ist: t[3] })) },
  ampel: { gesamt: ampelGesamt, text: ampelText, punkte: Math.round(punkte * 100), faktoren: A },
  aktionen, buch: { liste: buchAnzeige, bilanz: buchBilanz },
  signale: signale.slice(0, 6),
  news: (rssR || []).map(({ _kurz, ...n }) => n),
  termine: termine.slice(0, 7),
  bewertung: { cape: cape != null ? { wert: cape, stand: capeDatum } : null, inflation: infl ? { wert: infl[1], monat: infl[0], kern: kern.at(-1)?.[1] ?? null } : null, welt_unter_hoch: r2(kWelt.unterHoch) },
  prognosen: { offen: PR.offen, abgeschlossen: PR.abgeschlossen, bilanz },
  kurse,
  bot: {
    name: B.name, start_kapital: B.start_kapital, start_datum: B.start_datum, wert: r2(botWert), cash: r2(B.cash),
    benchmark: { name: BM.name, wert: r2(bmWert), beschreibung: BM.beschreibung },
    positionen: B.positionen.filter(p => stueck(p) > 1e-6).map(p => ({ name: p.name, kurzname: p.kurzname, isin: p.isin, klasse: p.klasse, ter: p.ter, ziel: p.ziel, these: p.these, stueck: r4(stueck(p)), kurs: r2(letzter(p.sym)[1]), einstand: r2(einstand(p)), wert: r2(wertVon(p)), tag: r2(kennzahlen(p.sym).tag) })),
    transaktionen: B.transaktionen, journal: B.journal, regeln,
    budget: { pro_woche: B.budget.pro_woche, pro_jahr: B.budget.pro_jahr, verbraucht_woche: B.budget.verbraucht_woche, verbraucht_jahr: B.budget.verbraucht_jahr },
    kosten: { orders: r2(orderSumme), spreads: r2(spreadSumme), steuern: r2(B.steuern_gezahlt), ter_info: r2(B.ter_info), ter_jahr: r2(B.positionen.reduce((a, p) => a + wertVon(p) * p.ter / 100, 0)), ausschuettungen: r2(B.transaktionen.filter(t => t.aktion === "Ausschüttung").reduce((a, t) => a + t.betrag, 0)), freibetrag_rest: r2(B.freibetrag_rest) },
    verlauf: B.verlauf, heute_gehandelt: trades.length
  },
  quellen: ["Kurse: Yahoo Finance (Schlusskurse, Xetra bzw. Heimatbörse)", "Zinsen: Europäische Zentralbank", "Inflation: Eurostat", "CAPE: multpl.com (Shiller-Daten)", "Meldungen: tagesschau.de"],
  fehler
};

schreibe("daten/zustand.json", Z);
schreibe("daten/tag.json", D);
const bau = baue();

/* =============================================================================
   5. Kurzbericht (bewusst knapp — das ist alles, was der KI-Schritt lesen muss)
   ============================================================================= */
const z = [];
z.push(`FINANZKOMPASS ${heute} ${uhr} · Lauf ${D.lauf} · Schlusskurse vom ${deDatum(kursDatum)} · web/ gebaut (daten.js ${Math.round(bau.bytes / 1024)} KB)`);
z.push("MARKT: " + markt.filter(m => m.delta != null).slice(0, 12).map(m => `${m.kurz} ${f(m.wert, m.nk)}${m.einheit === "%" ? " %" : ""} (${vz(m.delta, m.pp ? 2 : 1)}${m.pp ? " Pkt" : " %"})`).join(" · "));
z.push(`LAGE: Welt-ETF ${f(kWelt.unterHoch, 1)} % unter 52W-Hoch, Monat ${vz(kWelt.monat, 1)} % · EZB ${f(dfr)} % · Inflation ${infl ? f(infl[1], 1) : "–"} % · CAPE ${f(cape, 1)} · Barometer ${baro}/100 · Ampel ${ampelGesamt}`);
z.push("SIGNALE: " + (signale.map(s => `[${s.stufe}] ${s.titel}`).join(" | ") || "keine"));
z.push(`BOT: ${f(botWert)} € (${vz((botWert / B.start_kapital - 1) * 100)} %), passiver Vergleich ${f(bmWert)} € · ${trades.length ? "HEUTE GEHANDELT: " + trades.map(t => t.aktion + " " + t.position).join(", ") : "kein Handel"}`);
z.push("ANSAGEN: " + aktionen.map(a => `[${a.typ}] ${a.titel}`).join(" | ") + ` · Signalbuch: ${buchBilanz.richtig}/${buchBilanz.gesamt} richtig`);
z.push("KÜRZEL FÜR NEWS-SIGNALE: " + inhalt.katalog.filter(k => k.sym && kurse[k.sym]).map(k => k.k).join(" "));
z.push("DRINGEND: " + (signale.some(s => s.stufe === "dringend") ? "JA — " + signale.find(s => s.stufe === "dringend").titel : "nein"));
if (fehler.length) z.push("NICHT ABRUFBAR (bleibt in der App leer): " + fehler.join("; "));
z.push("MELDUNGEN:");
(rssR || []).forEach((n, i) => z.push(`${i + 1}. ${n.titel} — ${n._kurz}`));
console.log(z.join("\n"));
