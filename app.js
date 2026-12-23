import { ausBerlin, berlin, plus, minuten, lerntage, waehleTag, verbindungenHin, verbindungenRueck, empfehleHin, empfehleRueck } from './logik.js';
import { HBF_TIEF, HBF_BUS, UNI, sbahnen, busse, andereWege, sucheBahnhof } from './efa.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const uhr = (d) => berlin(d).zeit;
const jetzt = () => new Date(Date.now());
const TAKT = 60000;

// --- Gespeichertes ---
const lies = (k, sonst) => { try { return JSON.parse(localStorage.getItem(k)) ?? sonst; } catch { return sonst; } };
const merke = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privater Modus */ } };
let ein = { start: null, vorher: 10, reserve: 1, fussStart: 0, umstieg: 5, fussUni: 4, ...lies('einstellungen', {}) };
// Persönlicher Link: #start=<Haltestellen-ID>~<Name> trägt den Bahnhof einmalig ein.
const anker = (() => { try { return decodeURIComponent(location.hash); } catch { return ''; } })();
const ausLink = anker.match(/^#start=(de:[\d:]+)~(.{1,60})$/);
if (ausLink) { ein.start = { id: ausLink[1], name: ausLink[2] }; merke('einstellungen', ein); history.replaceState(null, '', location.pathname + location.search); }

let tage = [], letzterEintrag = '', planText = '', planStand = null, planGeholt = null;
let wahl = null;               // { datum, richtung, nr?, frei?, eigen?, zeit? }
let vonHand = null;            // Zeitpunkt, zu dem Tag oder Richtung selbst gewählt wurden
// Letzte Antwort bleibt gespeichert: im Tunnel und beim Öffnen ist sofort etwas zu sehen
const alsZeit = (k, v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? new Date(v) : v);
const DATEN_VERSION = 1;
let daten = (() => {           // { version, schluessel, bahnen, busse, stand }
  try { const d = JSON.parse(localStorage.getItem('letzte'), alsZeit); return d?.version === DATEN_VERSION && minuten(d.stand, jetzt()) < 360 ? d : null; } catch { return null; }
})();
let verpasst = new Set(lies('verpasst', []).filter((id) => minuten(new Date(id.split('|')[1]), jetzt()) < 720));
let fehler = '', laeuft = 0, gewaehlt = null, wege = null, wegeStand = null;

const tagText = (datum, lang) => {
  const heute = berlin(jetzt()).datum, morgen = berlin(plus(ausBerlin(heute, '12:00'), 1440)).datum;
  if (datum === heute) return 'Heute';
  if (datum === morgen) return 'Morgen';
  return new Intl.DateTimeFormat('de-DE', { weekday: lang ? 'long' : 'short', day: 'numeric', month: lang ? 'long' : 'numeric', timeZone: 'Europe/Berlin' })
    .format(ausBerlin(datum, '12:00'));
};

const deDatum = (d) => d.split('-').reverse().join('.');

// --- Was ist gerade gemeint? ---
function rahmen() {
  const hin = wahl.richtung === 'hin';
  const tag = wahl.eigen ? { datum: wahl.datum, von: wahl.zeit, bis: wahl.zeit, termine: [] } : tage.find((t) => t.datum === wahl.datum);
  // Ohne eigene Auswahl zählt hin die erste und zurück die letzte Vorlesung
  const nr = wahl.nr ?? (hin ? 0 : tag.termine.findIndex((t) => t.bis === tag.bis));
  const termin = tag.termine[nr];
  const beginn = ausBerlin(tag.datum, termin?.von ?? tag.von), ende = wahl.frei ?? ausBerlin(tag.datum, termin?.bis ?? tag.bis);
  return { hin, tag, nr, beginn, ende, ziel: plus(beginn, -ein.vorher), bereit: plus(ende, ein.fussUni) };
}
const schluessel = () => [ein.start?.id, wahl.richtung, (wahl.richtung === 'hin' ? rahmen().beginn : rahmen().ende).toISOString()].join('|');
const KRITISCH = ['zu-spaet', 'keine'];

async function lade() {
  if (!wahl || !ein.start) return zeige();
  const lauf = ++laeuft, r = rahmen(), s = schluessel();
  try {
    let bahnen, bus;
    if (r.hin) {
      // Fenster: genug Bahnen vor dem Ziel, aber nie weiter zurück als eine laufende Fahrt
      const ab = new Date(Math.max(plus(r.ziel, -165), Math.min(plus(jetzt(), -50), plus(r.beginn, -60))));
      bahnen = await sbahnen(ein.start.id, HBF_TIEF, ab);
      const ersteAn = bahnen[0]?.an.ist ?? r.ziel;
      bus = await busse(HBF_BUS, UNI, ersteAn, 32);
    } else {
      const ab = new Date(Math.max(r.bereit, Math.min(plus(jetzt(), -45), plus(r.bereit, 300))));
      [bus, bahnen] = await Promise.all([busse(UNI, HBF_BUS, ab, 24), sbahnen(HBF_TIEF, ein.start.id, plus(ab, 8))]);
    }
    if (lauf !== laeuft) return;
    daten = { version: DATEN_VERSION, schluessel: s, bahnen, busse: bus, stand: jetzt() };
    merke('letzte', daten);
    fehler = '';
  } catch (e) {
    if (lauf !== laeuft) return;
    console.warn('Abfrage fehlgeschlagen:', e);
    fehler = navigator.onLine === false ? 'Kein Internet.' : 'Die Fahrplanauskunft antwortet gerade nicht.';
  }
  zeige();
  // Kommt man mit S-Bahn und Bus nicht mehr pünktlich an, gleich nach anderen Wegen suchen
  const b = berechne();
  if (b && !fehler && KRITISCH.includes(b.rat.lage) && (!wegeStand || minuten(wegeStand, jetzt()) >= 5)) sucheWege();
}
// Minütlich nur, wenn die Fahrt näher rückt. Für morgen reicht alle zehn Minuten.
function faellig() {
  const b = daten && !fehler ? berechne() : null;
  return !b?.plan || minuten(jetzt(), b.plan.ab) < 120 || minuten(daten.stand, jetzt()) >= 10;
}

function berechne() {
  if (daten?.schluessel !== schluessel()) return null;
  const r = rahmen(), opt = { jetzt: jetzt(), verpasst };
  const alle = r.hin ? verbindungenHin(daten.bahnen, daten.busse, ein) : verbindungenRueck(daten.bahnen, daten.busse, { ...ein, bereit: r.bereit });
  const rat = r.hin ? empfehleHin(alle, { ...opt, ziel: r.ziel, beginn: r.beginn, reserve: ein.reserve }) : empfehleRueck(alle, opt);
  const eigene = alle.find((v) => v.id === gewaehlt);
  return { r, alle, rat, plan: eigene ?? rat.plan };
}

// --- Bausteine ---
const spaet = (p) => minuten(p.soll, p.ist);
const zeitHtml = (p, f) => {
  const d = spaet(p);
  if (f.ausfall) return `<s>${uhr(p.soll)}</s>`;
  if (!f.live) return `<b>${uhr(p.soll)}</b>`;
  return d ? `<s>${uhr(p.soll)}</s> <b class="${d > 0 ? 'spaet' : 'gut'}">${uhr(p.ist)}</b>` : `<b class="gut">${uhr(p.soll)}</b>`;
};
const marke = (f) => `<span class="linie ${f.art}">${esc(f.linie)}</span>`;
const dauer = (m) => (m < 60 ? `${m} Min.` : m < 1440 ? `${Math.floor(m / 60)} Std. ${m % 60 ? m % 60 + ' Min.' : ''}`.trim() : '');
const bahnhofName = (o) => o.replace(/^Stuttgart (Hauptbahnhof)/, '$1');

function lageText(f) {
  const d = spaet(f.ab);
  if (f.ausfall) return ['Fällt aus', 'alarm'];
  if (f.ab.gleis && f.ab.gleisSoll && f.ab.gleis !== f.ab.gleisSoll) return [`Gleis ${f.ab.gleis} statt ${f.ab.gleisSoll}` + (d > 0 ? `, ${d} Min. später` : ''), 'alarm'];
  if (!f.live) return ['Laut Fahrplan, noch keine Live-Daten', ''];
  if (d > 0) return [`${d} Min. später als geplant`, 'alarm'];
  if (d < 0) return [`${-d} Min. früher als geplant`, 'alarm'];
  return ['Pünktlich', 'gruen'];
}
// Karte mit dem nächsten Fahrzeug zum Einsteigen und der Ankunft am Ziel
function karte(b) {
  const { r, rat, plan: v } = b;
  const f = v.teile.find((t) => t.ab.ist >= jetzt()) ?? v.teile.at(-1);
  const faehrt = f.ab.ist < jetzt();
  const m = minuten(jetzt(), faehrt ? f.an.ist : f.ab.ist);
  const los = r.hin && ein.fussStart && v.ab >= jetzt() ? minuten(jetzt(), plus(v.ab, -ein.fussStart)) : null;
  const da = v.teile.at(-1).an.ist <= jetzt() && v.an > jetzt();
  const wann = da ? 'gleich da' : los !== null && los >= 0 && los < 1440 ? (los ? `Losgehen in ${dauer(los)}` : 'Jetzt losgehen') : m <= 0 ? 'jetzt' : dauer(m) ? `${faehrt ? 'Ausstieg ' : ''}in ${dauer(m)}` : tagText(berlin(f.ab.ist).datum);
  const [text, art] = lageText(f);
  // Störungen beim Anschluss gleich mit nennen, nicht erst im Verlauf
  const spaeter = v.teile.slice(v.teile.indexOf(f) + 1).map((t) => [t, ...lageText(t)]).filter((x) => x[2] === 'alarm')
    .map(([t, was]) => `<span class="lage alarm">${esc(t.linie)}: ${esc(was)}</span>`).join('');
  const vorher = v.teile.find((t) => t !== f && t.ab.ist < jetzt() && t.an.ist > jetzt());
  const gleis = f.ab.gleis.replace(/^(Pos\.|Bstg\.|Gleis)\s*/, '');
  const frueh = minuten(v.an, r.beginn);
  const ziel = v.ausfall ? '' : !r.hin ? `${dauer(minuten(v.ab, v.an))} unterwegs` : frueh >= 0 ? `${dauer(frueh)} vor Beginn` : `${dauer(-frueh)} zu spät`;
  const zielArt = !r.hin || v.ausfall ? '' : frueh < 0 ? 'schlecht' : v.an > r.ziel ? 'knapp' : '';
  return `<div class="karte">
    <div class="oben"><span>${marke(f)}<span>Richtung ${esc(f.ziel)}</span></span><span>${esc(wann)}</span></div>
    <div class="zeiten">
      <div><small>${faehrt ? 'Abgefahren' : 'Abfahrt'}${spaet(f.ab) && f.live && !f.ausfall ? ` (geplant ${uhr(f.ab.soll)})` : ''}</small><strong class="${f.ausfall || (f.live && spaet(f.ab) > 0) ? 'spaet' : ''}">${uhr(f.ausfall ? f.ab.soll : f.ab.ist)}</strong>
        <span>${esc(bahnhofName(f.ab.ort)).replace('/', '/<wbr>')}${gleis ? `, ${f.art === 'bus' ? 'Steig' : 'Gleis'} ${esc(gleis)}` : ''}</span></div>
      <div><small>Ankunft ${r.hin ? 'DHBW' : esc(ein.start.name)}</small><strong>${v.ausfall ? '–' : uhr(v.an)}</strong><span class="${zielArt}">${ziel}</span></div>
    </div>
    <div class="lagen"><span class="lage ${art}">${esc(text)}</span>${spaeter}</div>${vorher ? `<p class="dazu">Du sitzt in ${vorher.art === 'bus' ? 'Bus' : 'der'} ${esc(vorher.linie)}: ${esc(bahnhofName(vorher.an.ort))} um ${uhr(vorher.an.ist)}${spaet(vorher.an) > 0 ? ` (+${spaet(vorher.an)})` : ''}, dann umsteigen.</p>` : ''}${reserveHtml(b)}${knoepfe(b)}
  </div>`;
}
function knoepfe({ r, rat, plan: v }) {
  const k = [];
  if (v.ab < jetzt() && v.an > jetzt()) k.push(['verpasst', 'Nicht erwischt? Nächste zeigen']);
  if (v !== rat.plan && rat.plan) k.push(['empfehlung', 'Zurück zur Empfehlung']);
  if (!r.hin && !wahl.eigen && !wahl.frei && r.ende > jetzt() && r.beginn < jetzt()) k.push(['frei', 'Schon Schluss? Ab jetzt zeigen']);
  return k.length ? `<div class="knoepfe">${k.map(([t, x]) => `<button type="button" class="taste" data-tun="${t}">${x}</button>`).join('')}</div>` : '';
}
function reserveHtml({ r, rat, plan }) {
  if (plan !== rat.plan) return '';
  const x = rat.reserve;
  let t = '';
  if (x && r.hin) t = `Reserve: Bahn um ${uhr(x.bahn.ab.soll)}${spaet(x.bahn.ab) > 0 ? ` (+${spaet(x.bahn.ab)})` : ''}, Ankunft ${uhr(x.an)}`;
  else if (x) t = `Danach: Bus um ${uhr(x.ab)}, Ankunft ${uhr(x.an)}`;
  else if (rat.lage === 'ohne-reserve') t = 'Keine Reserve: Danach kommt keine Bahn mehr, die rechtzeitig da ist.';
  else if (rat.lage === 'knapp') t = `Weniger Luft als deine ${ein.vorher} Minuten.`;
  return t && `<p class="dazu">${t}</p>`;
}
function losgehen(b) {
  const v = b.plan;
  if (!b.r.hin || !ein.fussStart || v.ab < jetzt()) return '';
  return `<li class="fuss"><span class="zeit"><b>${uhr(plus(v.ab, -ein.fussStart))}</b></span><span>Zu Hause los, ${ein.fussStart} Min. zu Fuß</span></li>`;
}
function verlauf(b) {
  const v = b.plan, [a, z] = v.teile;
  const gleis = (p, f) => (p.gleis ? `<span class="gleis${p.gleis !== p.gleisSoll ? ' neu' : ''}">${f.art === 'bus' ? 'Steig' : 'Gl.'} ${esc(p.gleis.replace(/^(Pos\.|Bstg\.)\s*/, ''))}</span>` : '');
  const teil = (f) => `
    <li class="halt ${f.art}"><span class="zeit">${zeitHtml(f.ab, f)}</span><span class="ort">${esc(bahnhofName(f.ab.ort))} ${gleis(f.ab, f)}</span></li>
    <li class="fahrt ${f.art}"><span class="zeit"></span><span>${marke(f)} Richtung ${esc(f.ziel)}, ${minuten(f.ab.ist, f.an.ist)} Min.${f.ausfall ? ' <b class="spaet">Fällt aus</b>' : ''}</span></li>
    <li class="halt ende ${f.art}"><span class="zeit">${zeitHtml(f.an, f)}</span><span class="ort">${esc(bahnhofName(f.an.ort))} ${f.art === 'bus' ? '' : gleis(f.an, f)}</span></li>`;
  const eng = v.umstieg < ein.umstieg + 2;
  return `<h2 class="nurlesen">Dein Weg</h2><ol class="verlauf">${losgehen(b)}${teil(a)}
    <li class="fuss${eng ? ' eng' : ''}"><span class="zeit"></span><span>${v.umstieg} Min. zum Umsteigen${eng ? ', wird eng' : ''}${v.busVerpasst ? `. Der Bus um ${uhr(v.busVerpasst.ab.soll)} ist dann weg` : ''}</span></li>
    ${teil(z)}
    ${b.r.hin && ein.fussUni ? `<li class="fuss"><span class="zeit"><b>${uhr(v.an)}</b></span><span>DHBW, ${ein.fussUni} Min. zu Fuß</span></li>` : ''}</ol>`;
}
function zeile(v, b) {
  const f = b.r.hin ? v.bahn : v.teile[0], { rat, r } = b;
  const rolle = v.ausfall ? 'Fällt aus' : v === rat.plan ? (rat.lage === 'unterwegs' ? 'Unterwegs' : 'Empfohlen') : v === rat.reserve ? 'Reserve'
    : r.hin && v.an > r.beginn ? 'Zu spät' : r.hin && v.an > r.ziel ? 'Knapp' : '';
  return `<li><button type="button" data-id="${esc(v.id)}" aria-pressed="${v === b.plan}" class="${v.ausfall ? 'aus' : v.ab < jetzt() ? 'weg' : ''}">
    <span class="z-ab">${zeitHtml(f.ab, f)}</span>${marke(f)}
    <span class="z-an">an ${v.ausfall ? '–' : uhr(v.an)}</span><span class="rolle ${rolle.replace(/\W/g, '').toLowerCase()}">${rolle}</span></button></li>`;
}

function wegeHtml({ r }) {
  if (wege === null) return '<h2>Andere Wege</h2><p>Falls S-Bahn oder Bus ausfallen.</p><button type="button" class="taste" data-tun="wege">Andere Wege suchen</button>';
  if (typeof wege === 'string') return `<h2>Andere Wege</h2><p>${esc(wege)}</p>`;
  return `<h2>Andere Wege</h2><ul class="wege">${wege.map((t) => {
    const an = plus(t.at(-1).an.ist, r.hin ? ein.fussUni : 0), frueh = minuten(an, r.beginn);
    return `<li><span><b>${uhr(t[0].ab.ist)}</b> ab ${esc(bahnhofName(t[0].ab.ort))}</span><span class="linien">${t.map(marke).join('')}</span>
      <span><b>${uhr(an)}</b> an</span><span class="rolle${r.hin && frueh < 0 ? ' schlecht' : ''}">${r.hin ? (frueh < 0 ? `${dauer(-frueh)} zu spät` : `${dauer(frueh)} vor Beginn`) : ''}</span></li>`;
  }).join('')}</ul>`;
}

// --- Anzeige ---
// Nur ersetzen, was sich geändert hat, und den Tastaturfokus auf demselben Knopf lassen
const gezeigt = new Map();
function setze(id, h) {
  if (gezeigt.get(id) === h) return;
  const el = $(id), a = document.activeElement;
  const merkmal = a && el.contains(a) ? Object.entries(a.dataset)[0] : null;
  el.innerHTML = h; gezeigt.set(id, h);
  if (merkmal) [...el.querySelectorAll('button')].find((k) => k.dataset[merkmal[0]] === merkmal[1])?.focus({ preventScroll: true });
}
function zeigeWahl() {
  const heute = berlin(jetzt()).datum;
  setze('tage', tage.filter((t) => t.datum >= heute).slice(0, 10).map((t) =>
    `<button type="button" data-tag="${t.datum}" aria-pressed="${!wahl.eigen && t.datum === wahl.datum}"><b>${tagText(t.datum)}</b><span>${t.von}–${t.bis}</span></button>`).join('') +
    `<button type="button" data-tag="eigen" aria-pressed="${!!wahl.eigen}"><b>Andere Zeit</b><span>selbst wählen</span></button>`);
  for (const k of $('richtung').children) k.setAttribute('aria-pressed', k.dataset.richtung === wahl.richtung);
  $('eigen').hidden = !wahl.eigen;
  if (wahl.eigen) {
    if (!$('eigen').contains(document.activeElement)) { $('eigen-datum').value = wahl.datum; $('eigen-zeit').value = wahl.zeit; }
    $('eigen-text').textContent = wahl.richtung === 'hin' ? 'Beginn' : 'Ende';
  }
}
function zeige() {
  zeigeWahl();
  const r = rahmen(), b = berechne();
  const warnung = fehler ? `<p class="hinweis${b ? ' ruhig' : ''}">${esc(fehler)} ${b ? `Du siehst den Stand von ${uhr(daten.stand)} Uhr.` : ''} <button type="button" class="taste" data-tun="neu">Erneut versuchen</button></p>` : '';

  const planAlt = planStand && minuten(ausBerlin(planStand, '12:00'), jetzt()) > 10 * 1440
    ? `<p class="klein">Zuletzt am ${esc(deDatum(planStand))} mit Rapla abgeglichen, der Plan kann veraltet sein.</p>` : '';
  setze('vorlesungen', (r.tag.termine.length ? `<h2>Vorlesungen ${esc(tagText(r.tag.datum, true).replace(/^(Heute|Morgen)$/, (x) => x.toLowerCase()))}</h2><ul class="plan">${r.tag.termine.map((t, i) =>
    `<li><button type="button" data-nr="${i}" aria-pressed="${i === r.nr && !wahl.frei}"><span class="zeit">${t.von}<br>${t.bis}</span><span><b>${esc(t.titel)}</b><br>${esc(t.raum)}</span></button></li>`).join('')}</ul>${r.tag.termine.length > 1
    ? `<p class="klein">${r.hin ? 'Erst später da? Tippe auf die Vorlesung, zu der du fährst.' : 'Früher weg? Tippe auf die letzte Vorlesung, die du besuchst.'}</p>` : ''}`
    : !tage.some((t) => t.datum >= berlin(jetzt()).datum) ? `<h2>Stundenplan</h2><p>Der Plan ist leer. Der letzte Eintrag war am ${esc(letzterEintrag)}. Bis neue Wochen drin sind, wählst du oben die Zeit selbst.</p>` : '') + planAlt);

  if (!ein.start) {
    setze('anzeige', '<div class="leer"><p class="satz">Wo steigst du ein?</p><p>Wähle deinen Bahnhof, dann siehst du die passende S-Bahn zur nächsten Vorlesung.</p><button type="button" class="haupttaste" data-tun="einstellen">Bahnhof wählen</button></div>');
    for (const id of ['weg', 'notfall', 'liste', 'andere', 'meldungen']) setze(id, '');
    $('stand').textContent = '';
    return;
  }
  if (!b) {
    setze('anzeige', warnung || '<div class="laedt">Verbindungen werden geladen …</div>');
    for (const id of ['weg', 'notfall', 'liste', 'andere', 'meldungen']) setze(id, '');
    return;
  }
  const v = b.plan;
  setze('anzeige', warnung + (v ? karte(b)
    : `<div class="leer"><p class="satz">Keine passende Verbindung mehr.</p><p>Mit S-Bahn und Bus geht es für diese Zeit nicht.</p></div>`));
  setze('weg', v ? verlauf(b) : '');
  const mitte = Math.max(0, b.alle.indexOf(b.rat.plan));
  const sichtbar = b.alle.slice(Math.max(0, mitte - 2), mitte + 5);
  setze('liste', sichtbar.length ? `<h2>${b.r.hin ? 'Alle Bahnen' : 'Alle Verbindungen'}</h2><ul class="liste">${sichtbar.map((x) => zeile(x, b)).join('')}</ul>` : '');
  const kritisch = KRITISCH.includes(b.rat.lage);
  setze('notfall', kritisch ? wegeHtml(b) : '');
  setze('andere', kritisch ? '' : wegeHtml(b));
  const texte = new Map();
  if (v) for (const f of v.teile) for (const h of f.hinweise) texte.set(h.titel, h.text);
  setze('meldungen', texte.size ? `<details><summary><b>${texte.size === 1 ? 'Eine Meldung' : `${texte.size} Meldungen`} zu deinen Linien</b></summary>${[...texte].map(([t, x]) => `<details><summary>${esc(t)}</summary><p>${esc(klartext(x))}</p></details>`).join('')}</details>` : '');
  $('stand').textContent = `Stand ${uhr(daten.stand)} Uhr, aktualisiert sich von selbst.`;
}
function klartext(html) {
  const doc = new DOMParser().parseFromString(html.replace(/<\/(div|p|li)>|<br\s*\/?>/gi, '\n'), 'text/html');
  return doc.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

// --- Bedienung ---
function wechsle(neu) {
  wahl = neu; vonHand = jetzt(); gewaehlt = null; wege = null; wegeStand = null; fehler = '';
  zeige(); lade();
  // Gewählten Tag in der Leiste sichtbar halten
  const leiste = $('tage').getBoundingClientRect(), tag = $('tage').querySelector('[aria-pressed=true]')?.getBoundingClientRect();
  if (tag) $('tage').scrollLeft += tag.left + tag.width / 2 - leiste.left - leiste.width / 2;
}
const eigeneZeit = () => ({ eigen: true, richtung: 'hin', datum: berlin(plus(jetzt(), 1440)).datum, zeit: '09:30' });
document.addEventListener('click', (e) => {
  const k = e.target.closest('button');
  if (!k) return;
  if (k.dataset.tag === 'eigen') wechsle({ ...eigeneZeit(), richtung: wahl.richtung });
  else if (k.dataset.tag) wechsle({ datum: k.dataset.tag, richtung: wahl.richtung });
  else if (k.dataset.richtung) wechsle({ ...wahl, richtung: k.dataset.richtung, nr: undefined, frei: undefined });
  else if (k.dataset.nr) wechsle({ datum: wahl.datum, richtung: wahl.richtung, nr: Number(k.dataset.nr) });
  else if (k.dataset.id) { gewaehlt = k.dataset.id; zeige(); }
  else if (k.id === 'einstellen' || k.dataset.tun === 'einstellen') oeffne();
  else if (k.dataset.tun === 'neu') lade();
  else if (k.dataset.tun === 'verpasst') { for (const v of berechne().alle) if (v.ab < jetzt()) verpasst.add(v.id); merke('verpasst', [...verpasst]); gewaehlt = null; zeige(); lade(); }
  else if (k.dataset.tun === 'empfehlung') { gewaehlt = null; zeige(); }
  else if (k.dataset.tun === 'frei') wechsle({ ...wahl, frei: jetzt() });
  else if (k.dataset.tun === 'wege') sucheWege();
});
$('eigen').addEventListener('change', () => {
  // Beim Tippen entstehen Zwischenstände wie das Jahr 0002, die nicht abgefragt werden sollen
  if ($('eigen-datum').value > '2020' && $('eigen-zeit').value) wechsle({ ...wahl, datum: $('eigen-datum').value, zeit: $('eigen-zeit').value });
});
$('eigen').addEventListener('submit', (e) => e.preventDefault());
async function sucheWege() {
  const b = berechne(), s = schluessel();
  if (!b) return;
  if (!Array.isArray(wege)) wege = 'Wird gesucht …';
  wegeStand = jetzt(); zeige();
  let neu;
  try {
    const frueh = KRITISCH.includes(b.rat.lage) ? (b.r.hin ? plus(b.r.ziel, -90) : b.r.bereit) : plus(b.plan.ab, -10);
    const ab = new Date(Math.max(jetzt(), frueh));
    neu = await (b.r.hin ? andereWege(ein.start.id, UNI, ab) : andereWege(UNI, ein.start.id, ab));
    // Nur was noch zu schaffen ist und nicht schon oben in der Liste steht
    const bekannt = new Set(b.alle.flatMap((v) => v.teile.map((t) => t.id)));
    neu = neu.filter((t) => t[0].ab.ist > jetzt() && !t.every((f) => bekannt.has(f.id)));
    if (!neu.length) neu = 'Gerade nichts gefunden.';
  } catch { neu = 'Die Fahrplanauskunft antwortet gerade nicht.'; }
  if (s !== schluessel()) return;
  wege = neu; zeige();
}

// --- Einstellungen ---
const ZAHLEN = ['vorher', 'reserve', 'fussStart', 'umstieg', 'fussUni'];
let neuerStart = null, tippen = 0;
function oeffne() {
  neuerStart = ein.start; $('suche').value = ein.start?.name ?? ''; $('treffer').innerHTML = '';
  for (const z of ZAHLEN) $(z).value = ein[z];
  $('dialog').showModal();
}
$('suche').addEventListener('input', () => {
  const text = $('suche').value.trim(), lauf = ++tippen;
  if (text.length < 3) { $('treffer').innerHTML = ''; return; }
  setTimeout(async () => {
    if (lauf !== tippen) return;
    let h;
    try {
      const t = await sucheBahnhof(text);
      h = t.length ? t.map((o) => `<button type="button" data-halt="${esc(o.id)}" data-name="${esc(o.name)}">${esc(o.name)}${o.ort && o.ort !== o.name ? `<small>${esc(o.ort)}</small>` : ''}</button>`).join('')
        : '<p class="klein">Kein S-Bahnhof mit diesem Namen gefunden.</p>';
    } catch { h = '<p class="klein">Suche gerade nicht möglich.</p>'; }
    if (lauf === tippen) $('treffer').innerHTML = h;
  }, 300);
});
$('treffer').addEventListener('click', (e) => {
  const k = e.target.closest('[data-halt]');
  if (!k) return;
  neuerStart = { id: k.dataset.halt, name: k.dataset.name };
  $('suche').value = neuerStart.name; $('treffer').innerHTML = '';
});
$('formular').addEventListener('submit', (e) => {
  // Name getippt, aber keinen Treffer angetippt: den ersten nehmen, sonst Dialog offen lassen
  if ($('suche').value.trim() !== (neuerStart?.name ?? '')) {
    const erster = $('treffer').querySelector('[data-halt]');
    if (!erster) { e.preventDefault(); $('suche').focus(); return; }
    neuerStart = { id: erster.dataset.halt, name: erster.dataset.name };
  }
  for (const z of ZAHLEN) { const n = $(z).valueAsNumber; if (Number.isFinite(n)) ein[z] = Math.max(0, Math.round(n)); }
  ein.start = neuerStart; merke('einstellungen', ein);
  gewaehlt = null; wege = null; wegeStand = null; zeige(); lade();
});
$('dialog').addEventListener('click', (e) => { if (e.target === $('dialog')) $('dialog').close(); });

// --- Start und Takt ---
function automatik() {
  // Eigene Auswahl gilt anderthalb Stunden, sonst zeigt die offene App am nächsten Morgen noch den alten Tag
  if (vonHand && minuten(vonHand, jetzt()) < 90) return;
  const nochGueltig = wahl?.eigen && ausBerlin(wahl.datum, wahl.zeit) > jetzt() ? wahl : null;
  const neu = waehleTag(tage, jetzt()) ?? nochGueltig ?? eigeneZeit();
  if (!wahl || neu.datum !== wahl.datum || neu.richtung !== wahl.richtung || vonHand) { wahl = neu; gewaehlt = null; wege = null; wegeStand = null; }
  vonHand = null;
}
async function takt() {
  if (document.visibilityState !== 'visible') return;
  if (!planGeholt || minuten(planGeholt, jetzt()) >= 30) await holePlan();
  automatik();
  if (faellig()) await lade(); else zeige();
}
// Der Plan wird mehrmals täglich mit Rapla abgeglichen, deshalb auch in der offenen App ab und zu neu lesen
async function holePlan() {
  try {
    const text = await (await fetch('stundenplan.json', { cache: 'no-cache' })).text();
    const plan = JSON.parse(text);
    planGeholt = jetzt();
    if (text === planText) return;
    planText = text; planStand = plan.stand ?? null; tage = lerntage(plan.termine);
    letzterEintrag = tage.length ? deDatum(tage.at(-1).datum) : '';
    // Verschobene oder gestrichene Vorlesungen können die gewählte ungültig machen
    if (wahl && !wahl.eigen && (wahl.nr !== undefined || !tage.some((t) => t.datum === wahl.datum))) { wahl = null; vonHand = null; gewaehlt = null; wege = null; wegeStand = null; }
  } catch { /* ohne Netz und ohne Plan bleibt die eigene Zeit */ }
}
await holePlan();
automatik(); zeige(); lade();
setInterval(takt, TAKT);
setInterval(() => { if (document.visibilityState === 'visible') zeige(); }, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (!daten || jetzt() - daten.stand > 20000)) takt(); });
window.addEventListener('online', () => lade());
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
