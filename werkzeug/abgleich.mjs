// Gleicht stundenplan.json mit dem Rapla-Kalender ab. Aufruf: RAPLA_URL='https://rapla…?key=…' node werkzeug/abgleich.mjs
// Der Link ist nicht öffentlich und darf deshalb weder ins Repo noch in eine Ausgabe.
import { readFileSync, writeFileSync } from 'node:fs';
import { termineAusRapla, fuerApp } from './rapla.mjs';

const DATEI = new URL('../stundenplan.json', import.meta.url);
const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
const abbruch = (grund) => { console.error('Abgleich abgebrochen: ' + grund); process.exit(1); };

let adresse;
try { adresse = new URL(process.env.RAPLA_URL); } catch { abbruch('RAPLA_URL fehlt oder ist kein Link.'); }
const schluessel = adresse.searchParams.get('key');
if (adresse.hostname !== 'rapla.dhbw.de' || !schluessel) abbruch('RAPLA_URL ist kein Kalender-Link von rapla.dhbw.de.');
const [jahr, monat, tag] = heute.split('-').map(Number);
adresse.search = new URLSearchParams({ key: schluessel, day: tag, month: monat, year: jahr, pages: 20 });

const alt = JSON.parse(readFileSync(DATEI, 'utf8'));
const alter = alt.stand ? (Date.parse(heute) - Date.parse(alt.stand)) / 864e5 : Infinity;   // Tage seit dem letzten Eintrag

// Rapla ist manchmal stundenlang weg. Das ist erst ein Fehler (mit Mail von GitHub), wenn der Plan dadurch veraltet.
let html, stoerung;
for (let versuch = 1; versuch <= 3 && !html; versuch++) {
  if (versuch > 1) await new Promise((weiter) => setTimeout(weiter, 30000));
  try {
    const antwort = await fetch(adresse, { signal: AbortSignal.timeout(30000) });
    if (antwort.ok) html = await antwort.text();
    else if (antwort.status < 500) abbruch('Rapla antwortet mit Fehler ' + antwort.status + '. Ist der Link noch gültig?');
    else stoerung = 'Fehler ' + antwort.status;
  } catch (e) { stoerung = e.cause?.code ?? e.name; }
}
if (!html) {
  if (alter > 10) abbruch(`Rapla ist nicht erreichbar (${stoerung}), der Plan ist vom ${alt.stand}.`);
  console.log(`::warning::Rapla ist nicht erreichbar (${stoerung}). Der Plan vom ${alt.stand} bleibt, der nächste Lauf versucht es wieder.`);
  process.exit();
}

const kuenftig = (termine) => termine.filter((t) => t.datum >= heute);
let neu;
try { neu = kuenftig(fuerApp(termineAusRapla(html))); } catch (e) { abbruch(e.message); }
// Ein plötzlich leerer Plan ist eher ein Fehler in Rapla oder beim Lesen als ein freies Semester
if (!neu.length && kuenftig(alt.termine).length) abbruch('Rapla liefert keine Termine mehr, der alte Plan bleibt stehen.');

const zeile = (t) => JSON.stringify(t);
const vorher = kuenftig(alt.termine).map(zeile), nachher = neu.map(zeile);
const weg = vorher.filter((z) => !nachher.includes(z)).length, dazu = nachher.filter((z) => !vorher.includes(z)).length;
// Ohne Änderung reicht alle drei Tage ein Eintrag. Daran erkennt die App, dass der Abgleich noch läuft.
if (!weg && !dazu && alter < 3) { console.log(`Keine Änderung, ${neu.length} Termine.`); process.exit(); }
writeFileSync(DATEI, `{ "stand": "${heute}", "termine": [\n${(neu.length ? neu : alt.termine).map(zeile).join(',\n')}\n] }\n`);
console.log(`${neu.length} Termine, ${dazu} neu, ${weg} weggefallen.`);
