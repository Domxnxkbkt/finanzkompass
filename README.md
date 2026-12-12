# FinanzKompass

Finanz-App für Handy und Laptop: sagt jeden Morgen klar, **was du kaufen oder verkaufen solltest und wie viel**,
mit einem Spielgeld-Bot, der jede Ansage nachrechnet und eine ehrliche Trefferquote führt.

**App:** https://claude.ai/code/artifact/93fcdb5e-3433-4b16-9ae5-471b7a8f9884 (als Lesezeichen aufs Handy)

## Bereiche
- **Heute** – Ansagen (KAUFEN / VERKAUFEN / HALTEN) mit Euro-Betrag nach deinem Plan, Kaufampel, Stress-Barometer, Bot-Kurzstand, Nachrichten mit Einordnung, Termine.
- **Markt** – Kacheln (Aktien, Gold, Öl, Bitcoin, Zinsen, Inflation), Top/Flop über 1 Jahr, Suche in 88 Werten mit echten Kursen.
- **Mein Plan** – Fragebogen (Betrag, Monatsrate, 5 Fragen) → Sicherheitsstufe, Aufteilung in Euro, Szenarien, Umsetzung.
- **Bot** – 10.000 € Spielgeld seit 04.08.2026, Verlauf gegen „nur Welt-ETF“, Trefferquote aller Ansagen, Regeln mit Nähe-Balken, Tagebuch, alle Kosten.
- **Depot** – eigene Positionen per Stückzahl oder Wert, täglich neu bewertet, Depot-Check, Merkliste, Abgleich Handy↔Laptop per Code.
- **Lernen** – 8 Lektionen mit Testfrage, Sparplan-Rechner, Forschungsergebnisse, Glossar.

## Aufbau
| Pfad | Zweck |
|---|---|
| `quelle/index.html`, `app.css`, `app.js` | Oberfläche (von Hand gepflegt) |
| `daten/inhalt.json` | feste Inhalte: Stufen, Empfehlungen, Lektionen, Glossar, Katalog mit Börsenkürzeln, Termine, Basiszins |
| `daten/zustand.json` | Gedächtnis: Bot-Lose, Cash, Buchungen, Tagebuch, Verlauf, Signalbuch, Prognosen |
| `daten/kommentar.json` | täglicher KI-Kommentar (Lage, News-Einordnung, max. 2 News-Ansagen) |
| `daten/tag.json` | berechnete Tagesdaten |
| `tools/tagesupdate.mjs` | holt alles, rechnet, baut `web/` |
| `web/` | veröffentlichte Dateien; täglich wird nur `daten.js` ersetzt |
| `archiv/` | alte Fassung, Migration, Hilfsskripte |

## Tageslauf (geplanter Task „FinanzKompass Morgenlauf“, 07:20)
1. `node tools/tagesupdate.mjs` – Kurse (Yahoo), EZB-Zinsen, Eurostat-Inflation, CAPE (multpl), Meldungen (tagesschau.de). Rechnet Bot (echte Schlusskurse, Ausschüttungen, Order 1 €, Spread, Steuer mit Teilfreistellung/Freibetrag/Verlusttopf, Vorabpauschale im Januar), Regeln, Ampel, Barometer, Ansagen, Signalbuch, Prognosen. Kein KI-Token.
2. KI schreibt `daten/kommentar.json` (einziger Token-Verbrauch, wenige Tausend Tokens).
3. `node tools/tagesupdate.mjs --bauen`, dann `web/daten.js` veröffentlichen.

Läuft, solange die Claude-App offen ist; verpasste Läufe werden beim Start nachgeholt. Die App zeigt einen Warnhinweis, wenn Daten älter als 3,5 Tage sind.

Manuell: `node tools/tagesupdate.mjs` · nur neu bauen: `--bauen` · lokal ansehen: launch-Config `finanzkompass` (Port 8391).

## Wichtig
Keine Anlageberatung. Regelbasierte Auswertung öffentlicher Daten, Bot handelt nur mit Spielgeld. Basiszins für die Vorabpauschale steht in `daten/inhalt.json` → `basiszins` und muss jedes Jahr ergänzt werden (2026: 3,20 % — vor Januar 2027 prüfen, 2027er Wert eintragen).
