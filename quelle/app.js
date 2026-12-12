"use strict";
const I = window.FK_I;
const D = window.FK_D;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const zahl = (x, n = 2) => x == null || !isFinite(x) ? "–" : Number(x).toLocaleString("de-DE", { minimumFractionDigits: n, maximumFractionDigits: n });
const eur = (x, n = 0) => x == null || !isFinite(x) ? "–" : zahl(x, n) + " €";
const pz = (x, n = 1) => x == null || !isFinite(x) ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + zahl(Math.abs(x), n) + " %";
const kl = x => x > 0 ? "plus" : x < 0 ? "minus" : "";
const datum = iso => { if (!iso) return "–"; const [j, m, t] = iso.slice(0, 10).split("-"); return t ? `${t}.${m}.${j.slice(2)}` : `${m}/${j}`; };
const wtag = iso => new Date(iso + "T12:00:00").toLocaleDateString("de-DE", { weekday: "short", day: "numeric", month: "short" });

/* ---------- Speicher (nur in diesem Browser) ---------- */
const LEER = { profil: null, depot: [], merk: [], gelernt: [], tab: "heute" };
let Sp = { ...LEER };
try {
  const roh = localStorage.getItem("fk2");
  if (roh) Sp = { ...LEER, ...JSON.parse(roh) };
  else { // Einträge aus der alten Version übernehmen
    const alt = JSON.parse(localStorage.getItem("fk_depot") || "[]");
    if (Array.isArray(alt)) Sp.depot = alt.filter(p => p && p.isin).map(p => ({ isin: p.isin, wert: +(p.wert ?? p.betrag ?? 0) || 0 }));
    const m = JSON.parse(localStorage.getItem("fk_merk") || "[]"); if (Array.isArray(m)) Sp.merk = m.filter(x => typeof x === "string");
  }
} catch (e) {}
const sichern = () => { try { localStorage.setItem("fk2", JSON.stringify(Sp)); } catch (e) {} };

const KAT = I.katalog, katIsin = isin => KAT.find(k => k.isin === isin), katSym = sym => KAT.find(k => k.sym === sym);
const kurs = k => k && k.sym ? D.kurse[k.sym] : null;
const RISIKO = { "Geldmarkt": "sehr gering", "Anleihen": "gering", "Gold": "mittel", "Aktien welt": "mittel", "Aktien Region": "mittel bis hoch", "Aktien Thema": "hoch", "Einzelaktie": "hoch", "Krypto": "sehr hoch" };

/* ---------- Grafik ---------- */
function funke(v, farbe) {
  if (!v || v.length < 2) return "";
  const a = Math.min(...v), b = Math.max(...v), s = b - a || 1;
  const p = v.map((y, i) => `${(i / (v.length - 1) * 100).toFixed(1)},${(28 - (y - a) / s * 26).toFixed(1)}`).join(" ");
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points="${p}" fill="none" stroke="${farbe || (v.at(-1) >= v[0] ? "var(--gut)" : "var(--schlecht)")}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}
function linien(reihen, tage) { // reihen: [{name, farbe, werte}]
  const W = 600, H = 260, L = 78, R = 10, O = 12, U = 34, alle = reihen.flatMap(r => r.werte);
  let a = Math.min(...alle), b = Math.max(...alle); const rand = (b - a) * .08 || 1; a -= rand; b += rand;
  const x = i => L + i / Math.max(1, tage.length - 1) * (W - L - R), y = v => O + (1 - (v - a) / (b - a)) * (H - O - U);
  let g = "";
  for (let i = 0; i <= 3; i++) { const v = a + (b - a) * i / 3; g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--linie)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="19" fill="var(--leise)">${zahl(v, 0)}</text>`; }
  [0, Math.floor((tage.length - 1) / 2), tage.length - 1].forEach((i, n) => g += `<text x="${x(i)}" y="${H - 4}" text-anchor="${["start", "middle", "end"][n]}" font-size="19" fill="var(--leise)">${datum(tage[i])}</text>`);
  for (const r of reihen) g += `<polyline fill="none" stroke="${r.farbe}" stroke-width="2.4" stroke-linejoin="round" points="${r.werte.map((v, i) => x(i).toFixed(1) + "," + y(v).toFixed(1)).join(" ")}"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Wertverlauf">${g}</svg><div class="legende">${reihen.map(r => `<span><i style="background:${r.farbe}"></i>${esc(r.name)}</span>`).join("")}</div>`;
}

/* ---------- Kopf ---------- */
const TABS = [["heute", "Heute"], ["markt", "Markt"], ["plan", "Mein Plan"], ["bot", "Bot"], ["depot", "Depot"], ["lernen", "Lernen"]];
const gezeichnet = {};
function zeige(tab) {
  if (!TABS.some(t => t[0] === tab)) tab = "heute";
  Sp.tab = tab; sichern();
  for (const [id] of TABS) $("v-" + id).classList.toggle("an", id === tab);
  $("tabs").querySelectorAll("button").forEach(b => b.setAttribute("aria-selected", b.dataset.t === tab));
  if (!gezeichnet[tab]) { ZEICHNE[tab](); gezeichnet[tab] = true; }
  window.scrollTo(0, 0);
}
const neu = tab => { gezeichnet[tab] = false; if (Sp.tab === tab) { ZEICHNE[tab](); gezeichnet[tab] = true; } };
$("tabs").innerHTML = TABS.map(([id, n]) => `<button role="tab" data-t="${id}">${n}</button>`).join("");
$("tabs").addEventListener("click", e => { const b = e.target.closest("button"); if (b) zeige(b.dataset.t); });
const alterTage = (Date.now() - new Date(D.stand)) / 864e5;
$("stand").innerHTML = `Kurse vom ${datum(D.kurs_datum)}<br>aktualisiert ${datum(D.lauf_datum)}, ${esc(D.lauf_uhr)} Uhr`;
if (alterTage > 3.5) $("alt").innerHTML = `<div class="banner">Achtung: Diese Daten sind ${Math.floor(alterTage)} Tage alt. Der automatische Morgenlauf ist ausgefallen — er läuft, sobald die Claude-App auf deinem Rechner geöffnet ist. Bis dahin bitte keine Ansage hier als aktuell ansehen.</div>`;
$("fuss").innerHTML = `Keine Anlageberatung. FinanzKompass wertet öffentlich zugängliche Kurse und Meldungen nach festen Regeln aus und dient der Bildung und Simulation. Der Bot handelt nur mit Spielgeld. Entscheidungen triffst du selbst; ISIN vor jedem Kauf beim eigenen Broker prüfen.<br>Quellen: ${D.quellen.map(esc).join(" · ")}${D.fehler.length ? "<br>Heute nicht abrufbar: " + D.fehler.map(esc).join("; ") : ""}`;

/* ---------- Ansagen ---------- */
function depotWert(p) { const k = katIsin(p.isin), c = kurs(k); return p.stueck != null && c && c.e ? p.stueck * c.e : (p.wert || 0); }
function menge(a) {
  const P = Sp.profil, k = katSym(a.sym), name = k ? `${k.n}${k.k ? " (" + k.k + ")" : ""}` : "";
  if (a.typ === "halten") return ["Nichts tun", name];
  if (a.basis === "plan") return P && P.rate ? ["≈ " + eur(P.rate * a.prozent / 100), "deine Monatsrate, aufgeteilt nach deinem Plan"] : ["Deine Monatsrate", "Betrag festlegen unter „Mein Plan“"];
  if (a.basis === "frei") return P && P.betrag ? ["≈ " + eur(P.betrag * a.prozent / 100), `${a.prozent} % deines Anlagebetrags · ${name}`] : [`${a.prozent} % deines freien Geldes`, name];
  if (a.basis === "position") {
    const eigen = Sp.depot.filter(p => { const q = katIsin(p.isin); return q && (q.sym === a.sym || (k && k.kl === "Aktien welt" && q.kl.startsWith("Aktien"))); }).reduce((s, p) => s + depotWert(p), 0);
    return eigen > 0 ? ["≈ " + eur(eigen * a.prozent / 100), `${a.prozent} % deiner Position laut „Depot“ · ${name}`] : [`${a.prozent} % deiner Position`, name + " — nur falls du sie hältst"];
  }
  return ["", name];
}
function ansageKarte(a) {
  const [m1, m2] = menge(a), b = D.buch.liste.find(e => e.id.startsWith(a.id));
  const wort = { kaufen: "KAUFEN", verkaufen: "VERKAUFEN", halten: "HALTEN" }[a.typ];
  return `<article class="karte ansage ${a.typ}">
    <div class="ansage-kopf"><span class="pille ${a.typ}">${wort}</span>${a.herkunft === "news" ? '<span class="pille news">WEGEN NACHRICHT</span>' : ""}${a.wichtig && a.herkunft !== "news" ? '<span class="pille beobachten">NEU</span>' : ""}</div>
    <h2>${esc(a.titel)}</h2>
    <div class="menge"><b class="num">${esc(m1)}</b><span>${esc(m2)}</span></div>
    <p>${esc(a.warum)}</p>
    <p class="wegen"><b>Auslöser:</b> ${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(a.ausloeser)}</a>` : esc(a.ausloeser)}${b ? `<br><b>Bot-Test:</b> ${esc(b.bot)}${b.tage >= 1 ? ` · seit der Ansage ${pz(b.seit)}` : ""}` : ""}${a.herkunft === "news" ? "<br>Einschätzung der KI aus der Nachrichtenlage — bewusst klein dosiert. Ob solche Signale taugen, zeigt die Trefferquote im Bereich „Bot“." : ""}</p>
  </article>`;
}

const ZEICHNE = {};
ZEICHNE.heute = () => {
  const P = Sp.profil, stufe = P ? P.stufe : 5;
  const passend = D.aktionen.filter(a => a.ab_stufe <= stufe), weg = D.aktionen.length - passend.length;
  const b = D.bot, vor = b.wert - b.benchmark.wert, bb = D.buch.bilanz;
  const welt = D.markt.find(m => m.id === "welt");
  $("v-heute").innerHTML = `
    ${!P ? `<div class="karte" style="background:var(--akzent-bg);border-color:transparent"><h2>In 2 Minuten zu deinem Plan</h2><p class="unter" style="color:var(--text)">Sag mir, wie viel du anlegen willst und wie lange — dann stehen hier Euro-Beträge statt Prozentzahlen.</p><div class="knoepfe"><button class="knopf" data-geh="plan">Fragebogen starten</button></div></div>` : ""}
    <div class="titel">Was jetzt tun?</div>
    ${passend.map(ansageKarte).join("")}
    ${weg ? `<p class="klein" style="margin:-4px 2px 14px">${weg} weitere Ansage${weg > 1 ? "n passen" : " passt"} nicht zu deiner Sicherheitsstufe ${stufe} und ${weg > 1 ? "werden" : "wird"} ausgeblendet.</p>` : ""}
    <div class="raster zwei">
      <div class="karte"><h2>${esc(D.lage.titel)}</h2><p style="margin-top:6px">${esc(D.lage.text)}</p></div>
      <div>
        <div class="karte"><h2>Kaufampel: ${{ gruen: "Grün", gelb: "Gelb", rot: "Rot" }[D.ampel.gesamt]}</h2>
          <div class="ampel">${["rot", "gelb", "gruen"].map(f => `<i class="${f}${D.ampel.gesamt === f ? " an" : ""}"></i>`).join("")}</div>
          <p class="unter">${esc(D.ampel.text)}</p>
          <details><summary>Woraus sich das ergibt</summary><div>${D.ampel.faktoren.map(f => `<div class="zeile"><div><b>${esc(f.name)}</b><div class="klein">${esc(f.ist)} — ${esc(f.text)}</div></div><span class="pille ${f.ampel}">${{ gruen: "GUT", gelb: "NEUTRAL", rot: "BREMST" }[f.ampel]}</span></div>`).join("")}</div></details>
        </div>
        <div class="karte"><h2>Stress am Markt: ${D.barometer.wert} von 100</h2><div class="tacho"><i style="left:${D.barometer.wert}%"></i></div><p class="unter">${esc(D.barometer.text)}</p></div>
      </div>
    </div>
    <div class="karte"><h2>Der Bot prüft mit Spielgeld</h2>
      <div class="zeile"><div><b>Bot-Depot</b><div class="klein">Start mit 10.000 € am ${datum(b.start_datum)}</div></div><div class="r"><b class="num">${eur(b.wert)}</b><div class="klein ${kl(b.wert - b.start_kapital)}">${pz((b.wert / b.start_kapital - 1) * 100, 2)}</div></div></div>
      <div class="zeile"><div><b>Zum Vergleich: nur Welt-ETF</b><div class="klein">${vor >= 0 ? "Der Bot liegt vorn" : "Der Bot liegt zurück"} um ${eur(Math.abs(vor))}</div></div><div class="r"><b class="num">${eur(b.benchmark.wert)}</b></div></div>
      <div class="zeile"><div><b>Trefferquote der Ansagen</b><div class="klein">${bb.gesamt ? `${bb.richtig} von ${bb.gesamt} lagen richtig` : "Noch keine Ansage alt genug für ein Urteil"}</div></div><div class="r"><b class="num">${bb.quote == null ? "–" : bb.quote + " %"}</b></div></div>
      <div class="knoepfe"><button class="knopf zwei" data-geh="bot">Zum Bot</button></div>
    </div>
    ${D.signale.length ? `<div class="titel">Im Auge behalten</div><div class="karte">${D.signale.map(s => `<details><summary><span><span class="pille ${s.stufe}">${{ dringend: "DRINGEND", beobachten: "BEOBACHTEN", info: "INFO" }[s.stufe]}</span>&nbsp; ${esc(s.titel)}</span></summary><div>${esc(s.text)}<div class="klein" style="margin-top:6px">Regel: ${esc(s.regel)}</div></div></details>`).join("")}</div>` : ""}
    <div class="titel">Nachrichten und was sie bedeuten</div>
    <div class="karte">${D.news.length ? D.news.map(n => `<div class="zeile" style="align-items:flex-start"><div><a href="${esc(n.link)}" target="_blank" rel="noopener"><b>${esc(n.titel)}</b></a>${n.warum ? `<div class="unter" style="margin-top:3px">${esc(n.warum)}</div>` : ""}<div class="klein">${esc(n.quelle)} · ${new Date(n.zeit).toLocaleDateString("de-DE", { day: "numeric", month: "short" })}</div></div>${n.warum ? `<span class="pille ${{ positiv: "gruen", negativ: "rot", neutral: "" }[n.wirkung]}">${{ positiv: "GUT FÜR KURSE", negativ: "BELASTET", neutral: "NEUTRAL" }[n.wirkung]}</span>` : ""}</div>`).join("") : '<p class="unter">Heute konnten keine Meldungen geladen werden.</p>'}</div>
    <div class="titel">Termine, die Kurse bewegen</div>
    <div class="karte">${D.termine.map(t => `<div class="zeile"><div><b>${esc(t.termin)}</b><div class="klein">${esc(t.warum)}</div></div><div class="r"><b>${t.ca ? "ca. " : ""}${wtag(t.iso)}</b></div></div>`).join("")}</div>`;
};

/* ---------- Markt ---------- */
let marktFilter = "etf", suche = "";
function wertBlatt(k) {
  const c = kurs(k), gemerkt = Sp.merk.includes(k.isin);
  $("blatt-in").innerHTML = `<h2 style="font-size:19px">${esc(k.n)}</h2><p class="klein">${esc(k.kl)} · ${k.isin && k.isin.length === 12 ? "ISIN " + esc(k.isin) : esc(k.isin || "")}${k.ter ? " · Kosten " + zahl(k.ter) + " % pro Jahr" : ""}</p>
    ${c ? `<div class="gross num" style="margin-top:12px">${zahl(c.e ?? c.k)} €</div><p class="klein">${c.w !== "EUR" ? `umgerechnet aus ${zahl(c.k)} ${esc(c.w)} · ` : ""}Schlusskurs vom ${datum(c.dt)}</p>
    <div style="height:70px;margin:10px 0">${funke(c.v).replace('viewBox', 'style="width:100%;height:70px" viewBox')}</div><p class="klein">Verlauf der letzten 60 Handelstage</p>
    <div class="zeile"><div>Letzter Tag</div><b class="num ${kl(c.d)}">${pz(c.d, 2)}</b></div><div class="zeile"><div>1 Monat</div><b class="num ${kl(c.m)}">${pz(c.m)}</b></div><div class="zeile"><div>1 Jahr</div><b class="num ${kl(c.j)}">${pz(c.j)}</b></div><div class="zeile"><div>Abstand zum Jahreshoch</div><b class="num">−${zahl(c.a, 1)} %</b></div>` : `<p style="margin-top:12px">Für diesen Eintrag gibt es keinen Börsenkurs.</p>`}
    <div class="zeile"><div>Risiko</div><b>${esc(RISIKO[k.kl] || "–")}</b></div>
    <div class="knoepfe"><button class="knopf zwei" id="b-merk">${gemerkt ? "Von Merkliste entfernen" : "Auf die Merkliste"}</button><button class="knopf" id="b-zu">Schließen</button></div>`;
  $("b-zu").onclick = () => $("blatt").close();
  $("b-merk").onclick = () => { Sp.merk = gemerkt ? Sp.merk.filter(i => i !== k.isin) : [...Sp.merk, k.isin]; sichern(); neu("depot"); $("blatt").close(); };
  $("blatt").showModal();
}
$("blatt").addEventListener("click", e => { if (e.target === $("blatt")) $("blatt").close(); });
ZEICHNE.markt = () => {
  const gruppe = (g, t) => `<div class="titel">${t}</div><div class="kacheln">${D.markt.filter(m => m.gruppe === g).map(m => `<div class="kachel"><div class="n">${esc(m.kurz)}</div><div class="w num">${zahl(m.wert, m.nk)}${m.einheit === "%" ? " %" : m.einheit === "€" || m.einheit === "$" ? " " + m.einheit : ""}</div><div class="d num ${m.delta == null ? "" : kl(m.delta)}">${m.delta == null ? esc(m.hinweis || "&nbsp;") : m.pp ? (m.delta > 0 ? "+" : m.delta < 0 ? "−" : "") + zahl(Math.abs(m.delta), 2) + " Pkt" : pz(m.delta, 2)}</div>${funke(m.verlauf)}</div>`).join("")}</div>`;
  const liste = KAT.filter(k => kurs(k) && kurs(k).j != null && (marktFilter === "etf" ? k.art !== "aktie" : k.art === "aktie")).sort((a, b) => kurs(b).j - kurs(a).j);
  const zeile = k => { const c = kurs(k); return `<button class="zeile" data-isin="${esc(k.isin)}" data-n="${esc(k.n)}"><div><b>${esc(k.n)}</b><div class="klein">Risiko ${esc(RISIKO[k.kl] || "–")} · 1 Monat ${pz(c.m)} · ${zahl(c.a, 0)} % unter Hoch</div></div><div class="r"><b class="num ${kl(c.j)}">${pz(c.j)}</b><div class="klein">1 Jahr</div></div></button>`; };
  $("v-markt").innerHTML = `${gruppe("aktien", "Aktienmärkte")}${gruppe("weitere", "Gold, Öl, Krypto, Währung")}${gruppe("zinsen", "Zinsen und Inflation")}
    <div class="titel">Was lief am besten — und am schlechtesten?</div>
    <div class="karte"><p class="unter">Was ein Jahr lang stark war, bleibt oft noch eine Weile stark — sicher ist das nie. Je höher der Gewinn hier, desto tiefer kann derselbe Wert auch fallen. Die Rangliste ist ein Wegweiser, keine Kaufliste.</p>
      <div class="chips"><button data-f="etf" aria-pressed="${marktFilter === "etf"}">ETFs, Gold, Krypto</button><button data-f="aktie" aria-pressed="${marktFilter === "aktie"}">Einzelaktien</button></div>
      <h3>Die 5 stärksten</h3>${liste.slice(0, 5).map(zeile).join("")}<h3>Die 5 schwächsten</h3>${liste.slice(-5).reverse().map(zeile).join("")}</div>
    <div class="titel">Alle ${KAT.length} Werte durchsuchen</div>
    <div class="karte"><input type="search" id="m-suche" placeholder="Name, ISIN oder Kürzel — z. B. SAP oder MSCI World" value="${esc(suche)}" aria-label="Wertpapier suchen"><div id="m-treffer"></div></div>`;
  const treffer = () => { const q = suche.trim().toLowerCase(); const t = q.length < 2 ? [] : KAT.filter(k => (k.n + " " + k.isin + " " + k.k).toLowerCase().includes(q)).slice(0, 12);
    $("m-treffer").innerHTML = q.length < 2 ? "" : t.length ? `<div class="treffer">${t.map(k => { const c = kurs(k); return `<button data-isin="${esc(k.isin)}" data-n="${esc(k.n)}"><span><b>${esc(k.n)}</b><br><span class="klein">${esc(k.kl)}</span></span><span class="num" style="text-align:right">${c ? zahl(c.e ?? c.k) + " €<br><span class='klein " + kl(c.d) + "'>" + pz(c.d, 2) + "</span>" : ""}</span></button>`; }).join("")}</div>` : '<p class="klein" style="margin-top:8px">Nichts gefunden. Das Verzeichnis enthält die gängigsten ETFs und rund 60 große Aktien.</p>'; };
  $("m-suche").oninput = e => { suche = e.target.value; treffer(); }; treffer();
};
document.addEventListener("click", e => {
  const g = e.target.closest("[data-geh]"); if (g) return zeige(g.dataset.geh);
  const w = e.target.closest("#v-markt [data-isin]"); if (w) { const k = KAT.find(k => k.isin === w.dataset.isin && k.n === w.dataset.n); if (k) wertBlatt(k); return; }
  const f = e.target.closest("#v-markt [data-f]"); if (f) { marktFilter = f.dataset.f; ZEICHNE.markt(); }
});

/* ---------- Mein Plan (Fragebogen) ---------- */
const FRAGEN = I.assistent.filter(q => q.typ === "wahl");
let fb = null; // {schritt, betrag, rate, a:{}}
function auswerten(a) {
  const punkte = FRAGEN.reduce((s, q) => s + (q.o[a[q.k]]?.p ?? 0), 0), max = FRAGEN.reduce((s, q) => s + Math.max(...q.o.map(o => o.p)), 0), q = punkte / max;
  let stufe = q < .22 ? 1 : q < .42 ? 2 : q < .62 ? 3 : q < .82 ? 4 : 5; const hinweise = [];
  if (a.horizont === 0 && stufe > 1) { stufe = 1; hinweise.push("Weil du das Geld innerhalb von zwei Jahren brauchst, bleibt es bei Stufe 1. Aktien können in zwei Jahren 30 % verlieren — dann müsstest du im Minus verkaufen."); }
  if (a.notgroschen <= 1 && stufe > 2) { stufe = 2; hinweise.push("Ohne vollen Notgroschen ist bei Stufe 2 Schluss. Bau zuerst drei Monatsausgaben auf dem Tagesgeldkonto auf — sonst wird dein Depot bei der ersten kaputten Waschmaschine zum Notfallkonto."); }
  if (a.nerven === 0 && stufe > 2) { stufe = 2; hinweise.push("Du würdest bei −25 % verkaufen. Genau das kostet die meiste Rendite — deshalb stufe ich dich vorsichtiger ein."); }
  return { stufe, jahre: FRAGEN[0].o[a.horizont]?.j ?? 10, hinweise };
}
const endwert = (start, rate, pa, jahre) => { let w = start; const m = Math.pow(1 + pa / 100, 1 / 12) - 1; for (let i = 0; i < Math.round(jahre * 12); i++) w = w * (1 + m) + rate; return w; };
ZEICHNE.plan = () => {
  const el = $("v-plan"), P = Sp.profil;
  if (fb) {
    const n = FRAGEN.length + 1, punkte = `<div class="schritte">${Array.from({ length: n }, (_, i) => `<i class="${i <= fb.schritt ? "an" : ""}"></i>`).join("")}</div>`;
    if (fb.schritt === 0) {
      el.innerHTML = `<div class="karte">${punkte}<h2>Um wie viel Geld geht es?</h2><p class="unter">Grobe Zahlen reichen. Nichts davon verlässt dein Gerät.</p>
        <label class="feld">Betrag, den du jetzt anlegen könntest (€)<input type="number" id="f-betrag" inputmode="numeric" min="0" step="100" value="${fb.betrag || ""}" placeholder="z. B. 5000"></label>
        <label class="feld">Was du jeden Monat zusätzlich sparen kannst (€)<input type="number" id="f-rate" inputmode="numeric" min="0" step="25" value="${fb.rate || ""}" placeholder="z. B. 150"></label>
        <div class="knoepfe"><button class="knopf" id="f-weiter">Weiter</button>${P ? '<button class="knopf zwei" id="f-ab">Abbrechen</button>' : ""}</div><p class="klein" id="f-fehler" style="color:var(--schlecht);margin-top:8px"></p></div>`;
      $("f-weiter").onclick = () => { fb.betrag = Math.max(0, +$("f-betrag").value || 0); fb.rate = Math.max(0, +$("f-rate").value || 0); if (!fb.betrag && !fb.rate) { $("f-fehler").textContent = "Trag mindestens einen der beiden Beträge ein."; return; } fb.schritt = 1; ZEICHNE.plan(); window.scrollTo(0, 0); };
      if ($("f-ab")) $("f-ab").onclick = () => { fb = null; ZEICHNE.plan(); };
      return;
    }
    const q = FRAGEN[fb.schritt - 1];
    el.innerHTML = `<div class="karte">${punkte}<h2>${esc(q.f)}</h2><p class="unter">${esc(q.hilfe || "")}</p><div class="wahl">${q.o.map((o, i) => `<button data-i="${i}" aria-pressed="${fb.a[q.k] === i}"><b>${esc(o.t)}</b><small>${esc(o.u || "")}</small></button>`).join("")}</div><div class="knoepfe"><button class="knopf zwei" id="f-zur">Zurück</button></div></div>`;
    el.querySelector(".wahl").onclick = e => { const b = e.target.closest("button"); if (!b) return; fb.a[q.k] = +b.dataset.i;
      if (fb.schritt < FRAGEN.length) fb.schritt++; else { const r = auswerten(fb.a); Sp.profil = { betrag: fb.betrag, rate: fb.rate, a: fb.a, stufe: r.stufe, jahre: r.jahre, hinweise: r.hinweise }; sichern(); fb = null; neu("heute"); }
      ZEICHNE.plan(); window.scrollTo(0, 0); };
    $("f-zur").onclick = () => { fb.schritt--; ZEICHNE.plan(); };
    return;
  }
  if (!P) { el.innerHTML = `<div class="karte"><h2>Dein persönlicher Plan in 6 Fragen</h2><p class="unter">Wie viel Geld, wie lange, wie viel Risiko — daraus entsteht eine Aufteilung in Euro, und die Ansagen auf der Startseite rechnen mit deinen Zahlen. Dauert zwei Minuten.</p><div class="knoepfe"><button class="knopf" id="f-start">Los geht's</button></div></div>`; $("f-start").onclick = () => { fb = { schritt: 0, a: {} }; ZEICHNE.plan(); }; return; }
  const st = I.stufen.find(s => s.id === P.stufe), emp = I.empfehlungen[P.stufe], rm = I.risikomodell[P.stufe];
  const gesamt = P.betrag + P.rate * 12 * P.jahre, sz = [["Läuft es schlecht", rm.schlecht], ["Normalfall", rm.med], ["Läuft es gut", rm.gut]].map(([n, pa]) => [n, pa, endwert(P.betrag, P.rate, pa, P.jahre)]);
  el.innerHTML = `
    <div class="karte"><span class="pille info">DEINE STUFE ${P.stufe} VON 5</span><div class="gross" style="margin-top:8px">${esc(st.name)}</div><p class="unter">${esc(st.kurz)} · passt für ${esc(st.horizont)} · Schwankung ${esc(st.schwankung)}</p>
      ${P.hinweise.map(h => `<p class="merk" style="background:var(--warn-bg)">${esc(h)}</p>`).join("")}
      <p style="margin-top:10px">${esc(st.regel)}</p><div class="knoepfe"><button class="knopf zwei" id="f-neu">Fragebogen neu ausfüllen</button><button class="knopf zwei" id="f-stufe">Stufe selbst wählen</button></div></div>
    <div class="titel">So teilst du dein Geld auf</div>
    <div class="karte">${emp.map(e => `<details><summary><span><b>${e.anteil} %</b> &nbsp;${esc(e.name)}</span><span class="num" style="white-space:nowrap">${P.betrag ? eur(P.betrag * e.anteil / 100) : ""}${P.betrag && P.rate ? " + " : ""}${P.rate ? eur(P.rate * e.anteil / 100) + "/Monat" : ""}</span></summary><div><div class="balken"><i style="width:${e.anteil}%"></i></div><p style="margin-top:8px">${esc(e.warum)}</p><p class="klein" style="margin-top:6px">${esc(e.typ)}${e.isin && e.isin.length === 12 ? " · ISIN " + esc(e.isin) : ""}${e.ter ? " · Kosten " + zahl(e.ter) + " % pro Jahr" : ""} · erwartet ${esc(e.rendite)}</p><p class="klein"><b>Dafür spricht:</b> ${e.chancen.map(esc).join(" · ")}</p><p class="klein"><b>Dagegen:</b> ${e.risiken.map(esc).join(" · ")}</p></div></details>`).join("")}</div>
    <div class="titel">Was daraus werden kann — in ${zahl(P.jahre, P.jahre % 1 ? 1 : 0)} Jahren</div>
    <div class="karte"><p class="unter">Du zahlst insgesamt ${eur(gesamt)} ein. Das sind Spannen aus der Geschichte, keine Versprechen.</p>
      ${sz.map(([n, pa, w]) => `<div class="zeile"><div><b>${n}</b><div class="klein">${pz(pa)} pro Jahr</div></div><div class="r"><b class="num">${eur(w)}</b><div class="klein ${kl(w - gesamt)}">${w >= gesamt ? "+" : "−"}${eur(Math.abs(w - gesamt))}</div></div></div>`).join("")}
      <p class="merk">Zwischendurch kann dein Depot bis zu ${rm.rueck} % im Minus stehen${P.betrag ? ` — das wären rund ${eur(P.betrag * rm.rueck / 100)} von deinem Startbetrag` : ""}. Wer dann nicht verkauft, hat das bisher immer aufgeholt.</p></div>
    <div class="titel">So setzt du es um</div>
    <div class="karte">${[["Depot eröffnen", "Bei einem günstigen Onlinebroker, kostenlos und in zehn Minuten erledigt. Freistellungsauftrag über 1.000 € gleich mit einrichten."], ["Sparplan anlegen", P.rate ? `${eur(P.rate)} im Monat, aufgeteilt wie oben. Ausführung am Monatsanfang, direkt nach dem Gehalt.` : "Auch 25 € im Monat sind ein Anfang — der Automatismus zählt mehr als der Betrag."], ["Einmalbetrag einzahlen", P.betrag ? `Die ${eur(P.betrag)} so, wie es die Kaufampel auf der Startseite gerade vorgibt: auf einmal oder in Raten.` : "Entfällt — du startest mit dem Sparplan."], ["Einmal im Jahr prüfen", "Weicht ein Teil mehr als 5 Prozentpunkte von der Aufteilung ab, die Sparrate eine Weile dorthin lenken. Sonst nichts anfassen."]].map(([t, x], i) => `<div class="zeile" style="align-items:flex-start"><div><b>${i + 1}. ${t}</b><div class="unter">${x}</div></div></div>`).join("")}</div>`;
  $("f-neu").onclick = () => { fb = { schritt: 0, betrag: P.betrag, rate: P.rate, a: { ...P.a } }; ZEICHNE.plan(); };
  $("f-stufe").onclick = () => { $("blatt-in").innerHTML = `<h2>Stufe selbst wählen</h2><p class="unter">Der Fragebogen ist bewusst vorsichtig. Du darfst ihn überstimmen.</p><div class="wahl">${I.stufen.map(s => `<button data-s="${s.id}" aria-pressed="${s.id === P.stufe}"><b>${s.id} · ${esc(s.name)}</b><small>${esc(s.horizont)} · Schwankung ${esc(s.schwankung)}</small></button>`).join("")}</div>`;
    $("blatt-in").querySelector(".wahl").onclick = e => { const b = e.target.closest("button"); if (!b) return; P.stufe = +b.dataset.s; P.hinweise = []; sichern(); $("blatt").close(); ZEICHNE.plan(); neu("heute"); }; $("blatt").showModal(); };
};

/* ---------- Bot ---------- */
ZEICHNE.bot = () => {
  const b = D.bot, k = b.kosten, v = b.verlauf, ges = k.orders + k.spreads + k.steuern, bb = D.buch;
  const status = { ruhig: ["", "RUHIG"], "nah dran": ["gelb", "NAH DRAN"], gehandelt: ["gruen", "GEHANDELT"], gesperrt: ["rot", "GESPERRT"], wartet: ["gelb", "WARTET"] };
  $("v-bot").innerHTML = `
    <div class="karte"><p class="unter">Der Bot hat 10.000 € Spielgeld und handelt nach festen Regeln — mit echten Kursen und allen echten Kosten. Er zeigt, ob die Ansagen dieser App in der Praxis etwas taugen.</p>
      <div class="gross num" style="margin-top:10px">${eur(b.wert, 2)}</div><p class="${kl(b.wert - b.start_kapital)}" style="font-weight:600">${pz((b.wert / b.start_kapital - 1) * 100, 2)} seit dem ${datum(b.start_datum)} · ${b.wert >= b.benchmark.wert ? "vor" : "hinter"} dem einfachen Welt-ETF (${eur(b.benchmark.wert, 2)})</p>
      <div style="margin-top:12px">${v.length > 1 ? linien([{ name: "Bot", farbe: "var(--akzent)", werte: v.map(x => x[1]) }, { name: "Nur Welt-ETF kaufen und liegen lassen", farbe: "var(--leise)", werte: v.map(x => x[2]) }], v.map(x => x[0])) : ""}</div></div>
    <div class="titel">Trefferquote der Ansagen</div>
    <div class="karte"><div class="zeile"><div><b>${bb.bilanz.gesamt ? `${bb.bilanz.richtig} von ${bb.bilanz.gesamt} Ansagen lagen richtig` : "Noch kein Urteil möglich"}</b><div class="klein">Jede Kauf- oder Verkaufsansage wird hier festgehalten — auch die falschen. Gewertet wird nach fünf Tagen: Kaufen war richtig, wenn der Kurs gestiegen ist.</div></div><div class="r gross num">${bb.bilanz.quote == null ? "–" : bb.bilanz.quote + " %"}</div></div>
      ${bb.liste.map(e => `<div class="zeile" style="align-items:flex-start"><div><span class="pille ${e.typ}">${e.typ === "kaufen" ? "KAUFEN" : "VERKAUFEN"}</span> <b>${esc(e.titel)}</b><div class="klein">${datum(e.datum)} · ${esc(e.name)}${e.herkunft === "news" ? " · wegen Nachricht" : ""} · Bot: ${esc(e.bot)}</div></div><div class="r"><span class="pille ${e.urteil}">${e.urteil.toUpperCase()}</span><div class="klein num ${kl(e.seit)}">${e.tage ? pz(e.seit) : ""}</div></div></div>`).join("")}</div>
    <div class="titel">Was im Depot liegt</div>
    <div class="karte">${b.positionen.map(p => `<div class="zeile"><div><b>${esc(p.kurzname)}</b> <span class="klein">${zahl(p.wert / b.wert * 100, 0)} %${p.ziel ? " (Ziel " + p.ziel + " %)" : ""}</span><div class="klein">${esc(p.name)} · ${esc(p.these)}</div></div><div class="r"><b class="num">${eur(p.wert, 2)}</b><div class="klein num ${kl(p.wert - p.einstand)}">${pz((p.wert / p.einstand - 1) * 100)}</div></div></div>`).join("")}
      <div class="zeile"><div><b>Bargeld</b></div><div class="r"><b class="num">${eur(b.cash, 2)}</b></div></div></div>
    <div class="titel">Die Regeln — und wie nah sie am Auslösen sind</div>
    <div class="karte">${b.regeln.map(r => `<div class="zeile" style="display:block"><div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start"><b>${r.nr}. ${esc(r.bedingung)}</b><span class="pille ${status[r.status][0]}">${status[r.status][1]}</span></div><div class="klein">Dann: ${esc(r.aktion)}</div><div class="balken"><i class="${r.naehe >= 100 ? "heiss" : r.naehe >= 80 ? "warm" : ""}" style="width:${Math.min(100, r.naehe)}%"></i></div><div class="klein" style="margin-top:4px">Heute: ${esc(r.ist)}</div></div>`).join("")}</div>
    <div class="titel">Tagebuch</div>
    <div class="karte">${[...b.journal].reverse().map((j, i) => `<details${i === 0 ? " open" : ""}><summary><span>${esc(j.titel)}</span><span class="klein" style="white-space:nowrap">${datum(j.datum)}</span></summary><div>${esc(j.text)}</div></details>`).join("")}</div>
    <div class="titel">Alle Kosten, nichts versteckt</div>
    <div class="karte"><div class="zeile"><div><b>Ordergebühren</b><div class="klein">1 € je Kauf und Verkauf</div></div><b class="num">${eur(k.orders, 2)}</b></div><div class="zeile"><div><b>Spread</b><div class="klein">Unterschied zwischen Kauf- und Verkaufskurs</div></div><b class="num">${eur(k.spreads, 2)}</b></div><div class="zeile"><div><b>Steuern</b><div class="klein">Freibetrag übrig: ${eur(k.freibetrag_rest, 2)}</div></div><b class="num">${eur(k.steuern, 2)}</b></div><div class="zeile"><div><b>Summe direkt bezahlt</b></div><b class="num">${eur(ges, 2)}</b></div>
      <div class="zeile"><div><b>Laufende Fondskosten</b><div class="klein">Stecken schon im Kurs und sind oben im Depotwert berücksichtigt — hier nur zur Information. Aktuell rund ${eur(k.ter_jahr, 2)} pro Jahr.</div></div><b class="num">${eur(k.ter_info, 2)}</b></div>
      <div class="zeile"><div><b>Erhaltene Ausschüttungen</b></div><b class="num plus">+${eur(k.ausschuettungen, 2)}</b></div>
      <details><summary>So wird gerechnet</summary><div>${I.kostenmodell.map(p => `<p style="margin-bottom:8px"><b>${esc(p.posten)}: ${esc(p.wert)}</b><br><span class="unter">${esc(p.text)}</span></p>`).join("")}</div></details>
      <details><summary>Alle ${b.transaktionen.length} Buchungen</summary><div class="tabelle"><table><tr><th>Datum</th><th>Was</th><th class="r">Betrag</th><th class="r">Kosten</th></tr>${[...b.transaktionen].reverse().map(t => `<tr><td>${datum(t.datum)}</td><td class="um">${esc(t.aktion)} ${esc(t.position)}<div class="klein">${esc(t.grund)}</div></td><td class="r num">${eur(t.betrag, 2)}</td><td class="r num">${eur(t.order + t.spread + (t.steuer || 0), 2)}</td></tr>`).join("")}</table></div></details></div>
    <div class="titel">Vorhersagen auf dem Prüfstand</div>
    <div class="karte"><p class="unter">Jede Vorhersage steht mit Wahrscheinlichkeit und Prüfdatum fest, bevor das Ergebnis bekannt ist. Danebenliegende bleiben stehen.${D.prognosen.bilanz.gesamt ? ` Bisher ${D.prognosen.bilanz.getroffen} von ${D.prognosen.bilanz.gesamt} getroffen.` : ""}</p>
      ${D.prognosen.offen.map(p => `<details><summary><span><span class="pille">OFFEN</span>&nbsp; ${esc(p.behauptung)}</span><span class="klein" style="white-space:nowrap">${p.wahrscheinlichkeit} %</span></summary><div>${esc(p.begruendung)}<div class="klein" style="margin-top:6px">Wird geprüft am ${datum(p.pruefen)}. Widerlegt, wenn: ${esc(p.widerlegt_wenn)}</div></div></details>`).join("")}
      ${D.prognosen.abgeschlossen.map(p => `<details><summary><span><span class="pille ${p.ergebnis === "getroffen" ? "richtig" : "falsch"}">${p.ergebnis.toUpperCase()}</span>&nbsp; ${esc(p.behauptung)}</span><span class="klein" style="white-space:nowrap">${p.wahrscheinlichkeit} %</span></summary><div>${esc(p.ausgang)}</div></details>`).join("")}</div>`;
};

/* ---------- Depot ---------- */
let dSuche = "";
ZEICHNE.depot = () => {
  const pos = Sp.depot.map((p, i) => ({ p, i, k: katIsin(p.isin), w: depotWert(p) })).filter(x => x.k), summe = pos.reduce((s, x) => s + x.w, 0);
  const klassen = {}; pos.forEach(x => { const g = x.k.kl.startsWith("Aktien") ? "Aktien-ETFs" : x.k.kl === "Einzelaktie" ? "Einzelaktien" : x.k.kl; klassen[g] = (klassen[g] || 0) + x.w; });
  const tag = pos.reduce((s, x) => { const c = kurs(x.k); return s + (c ? x.w * c.d / 100 : 0); }, 0);
  const checks = [];
  if (summe > 0) {
    const gr = [...pos].sort((a, b) => b.w - a.w)[0], ant = g => (klassen[g] || 0) / summe * 100, kosten = pos.reduce((s, x) => s + x.w * (x.k.ter || 0) / 100, 0);
    if (gr.k.art === "aktie" && gr.w / summe > .1) checks.push(["rot", `${gr.k.n} macht ${zahl(gr.w / summe * 100, 0)} % deines Depots aus. Bei einer einzelnen Aktie gilt alles über 10 % als Klumpenrisiko.`]);
    if (ant("Einzelaktien") > 30) checks.push(["gelb", `${zahl(ant("Einzelaktien"), 0)} % stecken in Einzelaktien. Ein breiter ETF als Kern würde die Schwankungen deutlich senken.`]);
    if (ant("Krypto") > 5) checks.push(["rot", `Krypto liegt bei ${zahl(ant("Krypto"), 0)} %. Mehr als 5 % heißt: Ein normaler Krypto-Absturz reißt ein sichtbares Loch.`]);
    if (ant("Gold") > 15) checks.push(["gelb", `Gold liegt bei ${zahl(ant("Gold"), 0)} %. Über 15 % wird aus der Versicherung eine Wette.`]);
    if (!pos.some(x => x.k.kl === "Aktien welt")) checks.push(["gelb", "Kein weltweiter Aktien-ETF im Depot. Er ist der einfachste Weg zu breiter Streuung."]);
    if (!checks.length) checks.push(["gruen", "Keine Klumpen, keine Auffälligkeiten. So darf es bleiben."]);
    checks.push(["", `Laufende Fondskosten: rund ${eur(kosten, 2)} pro Jahr (${zahl(kosten / summe * 100)} % vom Depot).`]);
  }
  $("v-depot").innerHTML = `
    <div class="karte"><p class="unter">Trag ein, was du besitzt — die App bewertet es jeden Morgen neu und rechnet die Ansagen auf der Startseite in Euro um. Alles bleibt auf diesem Gerät.</p>
      ${summe ? `<div class="gross num" style="margin-top:10px">${eur(summe, 2)}</div><p class="${kl(tag)}" style="font-weight:600">${tag >= 0 ? "+" : "−"}${eur(Math.abs(tag), 2)} am letzten Handelstag</p>` : ""}</div>
    ${pos.length ? `<div class="karte">${pos.map(x => { const c = kurs(x.k); return `<div class="zeile"><div><b>${esc(x.k.n)}</b><div class="klein">${x.p.stueck != null ? zahl(x.p.stueck, 3) + " Stück" + (c && c.e ? " × " + zahl(c.e) + " €" : "") : "Wert von Hand eingetragen"} · ${zahl(x.w / summe * 100, 0)} %</div></div><div class="r"><b class="num">${eur(x.w, 2)}</b><div><button class="knopf klein" data-weg="${x.i}" aria-label="${esc(x.k.n)} entfernen">Entfernen</button></div></div></div>`; }).join("")}</div>
    <div class="raster zwei"><div class="karte"><h2>Aufteilung</h2>${Object.entries(klassen).sort((a, b) => b[1] - a[1]).map(([g, w]) => `<div style="margin-top:10px"><div style="display:flex;justify-content:space-between"><span>${esc(g)}</span><b class="num">${zahl(w / summe * 100, 0)} %</b></div><div class="balken"><i style="width:${w / summe * 100}%"></i></div></div>`).join("")}</div>
    <div class="karte"><h2>Depot-Check</h2>${checks.map(([f, t]) => `<div class="zeile" style="justify-content:flex-start;align-items:flex-start">${f ? `<span class="pille ${f}">${{ rot: "ACHTUNG", gelb: "HINWEIS", gruen: "GUT" }[f]}</span>` : ""}<div>${esc(t)}</div></div>`).join("")}</div></div>` : ""}
    <div class="titel">Position hinzufügen</div>
    <div class="karte"><input type="search" id="d-suche" placeholder="Name, ISIN oder Kürzel suchen" value="${esc(dSuche)}" aria-label="Wertpapier suchen"><div id="d-treffer"></div></div>
    <div class="titel">Merkliste</div>
    <div class="karte">${Sp.merk.map(katIsin).filter(Boolean).length ? Sp.merk.map(katIsin).filter(Boolean).map(k => { const c = kurs(k); return `<div class="zeile"><div><b>${esc(k.n)}</b><div class="klein">${esc(k.kl)}</div></div><div class="r">${c ? `<b class="num">${zahl(c.e ?? c.k)} €</b><div class="klein num ${kl(c.d)}">${pz(c.d, 2)}</div>` : ""}</div></div>`; }).join("") : '<p class="unter">Noch leer. Im Bereich „Markt“ einen Wert antippen und „Auf die Merkliste“ wählen.</p>'}</div>
    <div class="titel">Handy und Laptop abgleichen</div>
    <div class="karte"><p class="unter">Plan, Depot und Merkliste liegen nur im Browser. Mit einem Code nimmst du sie auf ein anderes Gerät mit.</p><div class="knoepfe"><button class="knopf zwei" id="d-ex">Code erzeugen</button><button class="knopf zwei" id="d-im">Code einfügen</button></div><textarea id="d-code" rows="3" style="display:none;margin-top:10px" aria-label="Abgleich-Code"></textarea><p class="klein" id="d-info" style="margin-top:6px"></p></div>`;
  const treffer = () => { const q = dSuche.trim().toLowerCase(), t = q.length < 2 ? [] : KAT.filter(k => (k.n + " " + k.isin + " " + k.k).toLowerCase().includes(q)).slice(0, 10);
    $("d-treffer").innerHTML = q.length < 2 ? "" : t.length ? `<div class="treffer">${t.map(k => `<button data-i="${KAT.indexOf(k)}"><span><b>${esc(k.n)}</b><br><span class="klein">${esc(k.kl)}</span></span><span class="num">${kurs(k) ? zahl(kurs(k).e ?? kurs(k).k) + " €" : ""}</span></button>`).join("")}</div>` : '<p class="klein" style="margin-top:8px">Nichts gefunden.</p>'; };
  $("d-suche").oninput = e => { dSuche = e.target.value; treffer(); }; treffer();
  $("d-treffer").onclick = e => { const b = e.target.closest("button"); if (!b) return; const k = KAT[+b.dataset.i], c = kurs(k), mitKurs = !!(c && c.e);
    $("blatt-in").innerHTML = `<h2>${esc(k.n)}</h2><p class="klein">${esc(k.kl)}${mitKurs ? " · aktuell " + zahl(c.e) + " € je Stück" : ""}</p>
      ${mitKurs ? '<label class="feld">Wie viele Stück besitzt du?<input type="number" id="p-st" inputmode="decimal" min="0" step="any" placeholder="z. B. 12,5"></label><p class="klein" style="margin-top:8px">oder, wenn du die Stückzahl nicht kennst:</p>' : ""}
      <label class="feld">Aktueller Wert in Euro<input type="number" id="p-w" inputmode="decimal" min="0" step="any" placeholder="z. B. 2000"></label>
      <p class="klein" id="p-f" style="color:var(--schlecht);margin-top:8px"></p><div class="knoepfe"><button class="knopf" id="p-ok">Hinzufügen</button><button class="knopf zwei" id="p-ab">Abbrechen</button></div>`;
    $("p-ab").onclick = () => $("blatt").close();
    $("p-ok").onclick = () => { const st = mitKurs ? +$("p-st").value : 0, w = +$("p-w").value; if (!(st > 0) && !(w > 0)) { $("p-f").textContent = "Bitte Stückzahl oder Wert eintragen."; return; }
      Sp.depot.push(st > 0 ? { isin: k.isin, stueck: st } : { isin: k.isin, wert: w }); sichern(); dSuche = ""; $("blatt").close(); ZEICHNE.depot(); neu("heute"); };
    $("blatt").showModal(); };
  $("v-depot").querySelectorAll("[data-weg]").forEach(b => b.onclick = () => { Sp.depot.splice(+b.dataset.weg, 1); sichern(); ZEICHNE.depot(); neu("heute"); });
  const code = $("d-code"), info = $("d-info");
  $("d-ex").onclick = () => { code.style.display = "block"; code.value = btoa(unescape(encodeURIComponent(JSON.stringify({ profil: Sp.profil, depot: Sp.depot, merk: Sp.merk, gelernt: Sp.gelernt })))); code.select(); info.textContent = "Code kopieren und auf dem anderen Gerät hier über „Code einfügen“ eintragen."; try { navigator.clipboard.writeText(code.value).then(() => info.textContent = "Code kopiert. Auf dem anderen Gerät hier über „Code einfügen“ eintragen.", () => {}); } catch (e) {} };
  $("d-im").onclick = () => { if (code.style.display === "none" || !code.value.trim()) { code.style.display = "block"; code.value = ""; code.focus(); info.textContent = "Code hier einfügen und noch einmal auf „Code einfügen“ tippen."; return; }
    try { const o = JSON.parse(decodeURIComponent(escape(atob(code.value.trim())))); if (!o || !Array.isArray(o.depot)) throw 0; Sp = { ...Sp, profil: o.profil || null, depot: o.depot.filter(p => p && katIsin(p.isin)), merk: Array.isArray(o.merk) ? o.merk : [], gelernt: Array.isArray(o.gelernt) ? o.gelernt : [] }; sichern(); ["heute", "plan", "lernen"].forEach(neu); ZEICHNE.depot(); $("d-info").textContent = "Übernommen."; }
    catch (e) { info.textContent = "Das ist kein gültiger Code."; } };
};

/* ---------- Lernen ---------- */
ZEICHNE.lernen = () => {
  const fertig = Sp.gelernt.length;
  $("v-lernen").innerHTML = `
    <div class="karte"><h2>Akademie: ${fertig} von ${I.module.length} Lektionen geschafft</h2><div class="balken"><i style="width:${fertig / I.module.length * 100}%"></i></div><p class="unter" style="margin-top:8px">Jede Lektion dauert ein paar Minuten und endet mit einer Frage. Danach kannst du die Ansagen der App selbst beurteilen.</p></div>
    <div class="karte">${I.module.map((m, i) => `<details data-m="${i}"><summary><span>${Sp.gelernt.includes(i) ? "✓ " : ""}${i + 1}. ${esc(m.t)}</span><span class="klein" style="white-space:nowrap">${m.min} Min.</span></summary><div><p class="unter">${esc(m.u)}</p>${m.l.map(l => `<h3>${esc(l.t)}</h3><p>${esc(l.x)}</p>${l.m ? `<p class="merk">${esc(l.m)}</p>` : ""}`).join("")}
      ${m.q.map((q, qi) => `<h3>Testfrage: ${esc(q.f)}</h3><div class="wahl" data-q="${i}-${qi}">${q.o.map((o, oi) => `<button data-o="${oi}">${esc(o)}</button>`).join("")}</div><p class="merk" id="q-${i}-${qi}" hidden></p>`).join("")}</div></details>`).join("")}</div>
    <div class="titel">Rechner: Was wird aus meinem Sparplan?</div>
    <div class="karte"><div class="raster drei"><label class="feld">Startbetrag (€)<input type="number" id="r-s" value="${Sp.profil?.betrag || 1000}" min="0" inputmode="numeric"></label><label class="feld">Monatlich (€)<input type="number" id="r-m" value="${Sp.profil?.rate || 100}" min="0" inputmode="numeric"></label><label class="feld">Jahre<input type="number" id="r-j" value="15" min="1" max="60" inputmode="numeric"></label></div>
      <label class="feld">Rendite pro Jahr: <span id="r-pt"></span><input type="range" id="r-p" min="0" max="10" step="0.5" value="6" style="width:100%;margin-top:8px"></label><div id="r-aus" style="margin-top:12px"></div></div>
    <div class="titel">Was die Forschung sagt</div>
    <div class="karte"><p class="unter">${esc(I.evidenz.einleitung)}</p>${I.evidenz.themen.map(t => `<details><summary><span>${esc(t.frage)}</span></summary><div><p class="merk">${esc(t.antwort)}</p>${t.belege.map(b => `<div class="zeile" style="align-items:flex-start"><div><b>${esc(b.zahl)}</b> — ${esc(b.text)}<div class="klein">${esc(b.quelle)}</div></div></div>`).join("")}<p style="margin-top:8px"><b>Was dagegen spricht:</b> ${esc(t.aber)}</p><p style="margin-top:6px"><b>Für dich heißt das:</b> ${esc(t.praxis)}</p></div></details>`).join("")}</div>
    <div class="titel">Begriffe nachschlagen</div>
    <div class="karte"><input type="search" id="g-suche" placeholder="z. B. TER, Spread, Thesaurierend" aria-label="Begriff suchen"><div id="g-liste"></div></div>`;
  $("v-lernen").querySelectorAll("[data-q]").forEach(w => w.onclick = e => { const b = e.target.closest("button"); if (!b) return; const [mi, qi] = w.dataset.q.split("-").map(Number), q = I.module[mi].q[qi], ok = +b.dataset.o === q.r;
    w.querySelectorAll("button").forEach((x, i) => { x.setAttribute("aria-pressed", i === q.r); x.disabled = true; });
    const a = $("q-" + w.dataset.q); a.hidden = false; a.textContent = (ok ? "Richtig. " : "Nicht ganz. ") + q.a;
    if (ok && !Sp.gelernt.includes(mi) && I.module[mi].q.length - 1 === qi) { Sp.gelernt.push(mi); sichern(); } });
  const rechne = () => { const s = +$("r-s").value || 0, m = +$("r-m").value || 0, j = Math.min(60, Math.max(1, +$("r-j").value || 1)), p = +$("r-p").value, w = endwert(s, m, p, j), ein = s + m * 12 * j;
    $("r-pt").textContent = zahl(p, 1) + " %"; $("r-aus").innerHTML = `<div class="gross num">${eur(w)}</div><p class="unter">Eingezahlt ${eur(ein)} · Ertrag <b class="plus">${eur(w - ein)}</b> · nach Kaufkraft von heute (2 % Inflation) rund ${eur(w / Math.pow(1.02, j))}</p>`; };
  ["r-s", "r-m", "r-j", "r-p"].forEach(id => $(id).oninput = rechne); rechne();
  const glossar = () => { const q = $("g-suche").value.trim().toLowerCase(); $("g-liste").innerHTML = I.glossar.filter(g => !q || (g[0] + " " + g[1]).toLowerCase().includes(q)).map(g => `<details><summary><span>${esc(g[0])}</span></summary><div>${esc(g[1])}</div></details>`).join("") || '<p class="klein" style="margin-top:8px">Kein Begriff gefunden.</p>'; };
  $("g-suche").oninput = glossar; glossar();
};

zeige(Sp.tab);
