import { ausBerlin, berlin, plus, minuten, lerntage, waehleTag, verbindungenHin, verbindungenRueck, empfehleHin, empfehleRueck } from './logik.js';
import { HBF_TIEF, HBF_BUS, UNI, sbahnen, busse, andereWege, sucheBahnhof } from './efa.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const uhr = (d) => berlin(d).zeit;
const jetzt = () => new Date();
const TAKT = 60000;

// --- Gespeichertes ---
const lies = (k, sonst) => { try { return JSON.parse(localStorage.getItem(k)) ?? sonst; } catch { return sonst; } };
const merke = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privater Modus */ } };
let ein = { start: null, vorher: 10, reserve: 1, fussStart: 0, umstieg: 5, fussUni: 4, ...lies('einstellungen', {}) };
// Persönlicher Link: #start=<Haltestellen-ID>~<Name> trägt den Bahnhof einmalig ein.
const ausLink = decodeURIComponent(location.hash).match(/^#start=(de:[\d:]+)~(.{1,60})$/);
if (ausLink) { ein.start = { id: ausLink[1], name: ausLink[2] }; merke('einstellungen', ein); history.replaceState(null, '', location.pathname + location.search); }

let tage = [], letzterEintrag = '';
let wahl = null;               // { datum, richtung, eigen }
let vonHand = false;           // hat der Nutzer Tag oder Richtung selbst gewählt?
let daten = null;              // { schluessel, bahnen, busse, stand }
let fehler = '', laeuft = 0, verpasst = new Set(), gewaehlt = null, wege = null;

const tagText = (datum, lang) => {
  const heute = berlin(jetzt()).datum, morgen = berlin(plus(ausBerlin(heute, '12:00'), 1440)).datum;
  if (datum === heute) return 'Heute';
  if (datum === morgen) return 'Morgen';
  return new Intl.DateTimeFormat('de-DE', { weekday: lang ? 'long' : 'short', day: 'numeric', month: lang ? 'long' : 'numeric', timeZone: 'Europe/Berlin' })
    .format(ausBerlin(datum, '12:00'));
};

// --- Was ist gerade gemeint? ---
function rahmen() {
  const hin = wahl.richtung === 'hin';
  const tag = wahl.eigen ? { datum: wahl.datum, von: wahl.zeit, bis: wahl.zeit, termine: [] } : tage.find((t) => t.datum === wahl.datum);
  const beginn = ausBerlin(tag.datum, tag.von), ende = ausBerlin(tag.datum, tag.bis);
  return { hin, tag, beginn, ziel: plus(beginn, -ein.vorher), bereit: plus(ende, ein.fussUni) };
}
const schluessel = () => [ein.start?.id, wahl.datum, wahl.richtung, wahl.zeit ?? '', wahl.eigen ? 1 : 0].join('|');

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
    daten = { schluessel: s, bahnen, busse: bus, stand: jetzt() };
    fehler = '';
  } catch (e) {
    if (lauf !== laeuft) return;
    fehler = navigator.onLine === false ? 'Kein Internet.' : 'Die Fahrplanauskunft antwortet gerade nicht.';
  }
  zeige();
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
  return ['Pünktlich', 'gruen'];
}
// Karte mit dem nächsten Fahrzeug zum Einsteigen und der Ankunft am Ziel
function karte(b) {
  const { r, rat, plan: v } = b;
  const f = v.teile.find((t) => t.ab.ist >= jetzt()) ?? v.teile.at(-1);
  const faehrt = f.ab.ist < jetzt();
  const m = minuten(jetzt(), faehrt ? f.an.ist : f.ab.ist);
  const wann = m <= 0 ? 'jetzt' : dauer(m) ? `${faehrt ? 'Ausstieg ' : ''}in ${dauer(m)}` : tagText(berlin(f.ab.ist).datum);
  const [text, art] = lageText(f);
  // Störungen beim Anschluss gleich mit nennen, nicht erst im Verlauf
  const spaeter = v.teile.slice(v.teile.indexOf(f) + 1).map((t) => [t, ...lageText(t)]).filter((x) => x[2] === 'alarm')
    .map(([t, was]) => `<span class="lage alarm">${esc(t.linie)}: ${esc(was)}</span>`).join('');
  const gleis = f.ab.gleis.replace(/^(Pos\.|Bstg\.|Gleis)\s*/, '');
  const frueh = minuten(v.an, r.beginn);
  const ziel = !r.hin ? `${dauer(minuten(v.ab, v.an))} unterwegs` : frueh >= 0 ? `${dauer(frueh)} vor Beginn` : `${dauer(-frueh)} zu spät`;
  const zielArt = !r.hin ? '' : frueh < 0 ? 'schlecht' : v.an > r.ziel ? 'knapp' : '';
  return `<div class="karte">
    <div class="oben"><span>${marke(f)}<span>Richtung ${esc(f.ziel)}</span></span><span>${esc(wann)}</span></div>
    <div class="zeiten">
      <div><small>Abfahrt${spaet(f.ab) && f.live && !f.ausfall ? ` (geplant ${uhr(f.ab.soll)})` : ''}</small><strong class="${f.ausfall || (f.live && spaet(f.ab) > 0) ? 'spaet' : ''}">${uhr(f.ausfall ? f.ab.soll : f.ab.ist)}</strong>
        <span>${esc(bahnhofName(f.ab.ort)).replace('/', '/<wbr>')}${gleis ? `, ${f.art === 'bus' ? 'Steig' : 'Gleis'} ${esc(gleis)}` : ''}</span></div>
      <div><small>Ankunft ${r.hin ? 'DHBW' : esc(ein.start.name)}</small><strong>${uhr(v.an)}</strong><span class="${zielArt}">${ziel}</span></div>
    </div>
    <div class="lagen"><span class="lage ${art}">${esc(text)}</span>${spaeter}</div>${reserveHtml(b)}
  </div>`;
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
    ${b.r.hin && ein.fussUni ? `<li class="fuss"><span class="zeit"><b>${uhr(v.an)}</b></span><span>DHBW, ${ein.fussUni} Min. zu Fuß</span></li>` : ''}</ol>
    ${v.ab < jetzt() && v.an > jetzt() ? '<button type="button" class="taste" data-tun="verpasst">Nicht erwischt? Nächste zeigen</button>' : ''}`;
}
function zeile(v, b) {
  const f = b.r.hin ? v.bahn : v.teile[0], { rat, r } = b;
  const rolle = v.ausfall ? 'Fällt aus' : v === rat.plan ? (rat.lage === 'unterwegs' ? 'Unterwegs' : 'Empfohlen') : v === rat.reserve ? 'Reserve'
    : r.hin && v.an > r.beginn ? 'Zu spät' : r.hin && v.an > r.ziel ? 'Knapp' : '';
  return `<li><button type="button" data-id="${esc(v.id)}" aria-pressed="${v === b.plan}" class="${v.ausfall ? 'aus' : v.ab < jetzt() ? 'weg' : ''}">
    <span class="z-ab">${zeitHtml(f.ab, f)}</span>${marke(f)}
    <span class="z-an">an ${v.ausfall ? '–' : uhr(v.an)}</span><span class="rolle ${rolle.replace(/\W/g, '').toLowerCase()}">${rolle}</span></button></li>`;
}

// --- Anzeige ---
function zeigeWahl() {
  const heute = berlin(jetzt()).datum;
  $('tage').innerHTML = tage.filter((t) => t.datum >= heute).slice(0, 14).map((t) =>
    `<button type="button" data-tag="${t.datum}" aria-pressed="${!wahl.eigen && t.datum === wahl.datum}"><b>${tagText(t.datum)}</b><span>${t.von}–${t.bis}</span></button>`).join('') +
    `<button type="button" data-tag="eigen" aria-pressed="${!!wahl.eigen}"><b>Andere Zeit</b><span>selbst wählen</span></button>`;
  for (const k of $('richtung').children) k.setAttribute('aria-pressed', k.dataset.richtung === wahl.richtung);
  $('eigen').hidden = !wahl.eigen;
  if (wahl.eigen) {
    $('eigen-datum').value = wahl.datum; $('eigen-zeit').value = wahl.zeit;
    $('eigen-text').textContent = wahl.richtung === 'hin' ? 'Beginn' : 'Ende';
  }
}
function zeige() {
  zeigeWahl();
  const r = rahmen(), b = berechne();
  const setze = (id, h) => { if ($(id).dataset.h !== h) { $(id).innerHTML = h; $(id).dataset.h = h; } };
  const warnung = fehler ? `<p class="hinweis">${esc(fehler)} ${daten && b ? `Du siehst den Stand von ${uhr(daten.stand)}.` : ''} <button type="button" class="taste" data-tun="neu">Erneut versuchen</button></p>` : '';

  setze('vorlesungen', r.tag.termine.length ? `<h2>Vorlesungen ${esc(tagText(r.tag.datum, true).replace(/^(Heute|Morgen)$/, (x) => x.toLowerCase()))}</h2><ul class="plan">${r.tag.termine.map((t) =>
    `<li><span class="zeit">${t.von}<br>${t.bis}</span><span><b>${esc(t.titel)}</b><br>${esc(t.raum)}</span></li>`).join('')}</ul>`
    : !tage.some((t) => t.datum >= berlin(jetzt()).datum) ? `<h2>Stundenplan</h2><p>Der Plan ist leer. Der letzte Eintrag war am ${esc(letzterEintrag)}. Bis neue Wochen drin sind, wählst du oben die Zeit selbst.</p>` : '');

  if (!ein.start) {
    setze('anzeige', '<div class="leer"><p class="satz">Wo steigst du ein?</p><p>Wähle deinen Bahnhof, dann siehst du die passende S-Bahn zur nächsten Vorlesung.</p><button type="button" class="haupttaste" data-tun="einstellen">Bahnhof wählen</button></div>');
    for (const id of ['weg', 'liste', 'andere', 'meldungen']) setze(id, '');
    $('stand').textContent = '';
    return;
  }
  if (!b) {
    setze('anzeige', warnung || '<div class="laedt">Verbindungen werden geladen …</div>');
    for (const id of ['weg', 'liste', 'andere', 'meldungen']) setze(id, '');
    return;
  }
  const v = b.plan;
  setze('anzeige', warnung + (v ? karte(b)
    : `<div class="leer"><p class="satz">Keine passende Verbindung mehr.</p><p>Mit S-Bahn und Bus geht es für diese Zeit nicht. Schau unter „Andere Wege“.</p></div>`));
  setze('weg', v ? verlauf(b) : '');
  const mitte = Math.max(0, b.alle.indexOf(b.rat.plan));
  const sichtbar = b.alle.slice(Math.max(0, mitte - 2), mitte + 5);
  setze('liste', sichtbar.length ? `<h2>${b.r.hin ? 'Alle Bahnen' : 'Alle Verbindungen'}</h2><ul class="liste">${sichtbar.map((x) => zeile(x, b)).join('')}</ul>` : '');
  setze('andere', `<h2>Andere Wege</h2>` + (wege === null ? '<p>Falls S-Bahn oder Bus ausfallen.</p><button type="button" class="taste" data-tun="wege">Andere Wege suchen</button>'
    : wege === 'laedt' ? '<p>Wird gesucht …</p>' : typeof wege === 'string' ? `<p>${esc(wege)}</p>`
    : `<ul class="wege">${wege.map((t) => `<li><b>${uhr(t[0].ab.ist)}–${uhr(t.at(-1).an.ist)}</b><span>${t.map(marke).join(' ')}</span></li>`).join('')}</ul>`));
  const texte = new Map();
  if (v) for (const f of v.teile) for (const h of f.hinweise) texte.set(h.titel, h.text);
  setze('meldungen', texte.size ? `<h2>Meldungen zu deinen Linien</h2>${[...texte].map(([t, x]) => `<details><summary>${esc(t)}</summary><p>${esc(klartext(x))}</p></details>`).join('')}` : '');
  $('stand').textContent = `Stand ${uhr(daten.stand)} Uhr, wird jede Minute aktualisiert.`;
}
function klartext(html) {
  const doc = new DOMParser().parseFromString(html.replace(/<\/(div|p|li)>|<br\s*\/?>/gi, '\n'), 'text/html');
  return doc.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

// --- Bedienung ---
function wechsle(neu) {
  wahl = neu; vonHand = true; gewaehlt = null; wege = null; fehler = '';
  zeige(); lade();
}
const eigeneZeit = () => ({ eigen: true, richtung: 'hin', datum: berlin(plus(jetzt(), 1440)).datum, zeit: '09:30' });
document.addEventListener('click', (e) => {
  const k = e.target.closest('button');
  if (!k) return;
  if (k.dataset.tag === 'eigen') wechsle({ ...eigeneZeit(), richtung: wahl.richtung });
  else if (k.dataset.tag) wechsle({ datum: k.dataset.tag, richtung: wahl.richtung });
  else if (k.dataset.richtung) wechsle({ ...wahl, richtung: k.dataset.richtung });
  else if (k.dataset.id) { gewaehlt = k.dataset.id; zeige(); }
  else if (k.id === 'einstellen' || k.dataset.tun === 'einstellen') oeffne();
  else if (k.dataset.tun === 'neu') lade();
  else if (k.dataset.tun === 'verpasst') { for (const v of berechne().alle) if (v.ab < jetzt()) verpasst.add(v.id); gewaehlt = null; zeige(); }
  else if (k.dataset.tun === 'wege') sucheWege();
});
$('eigen').addEventListener('change', () => {
  if ($('eigen-datum').value && $('eigen-zeit').value) wechsle({ ...wahl, datum: $('eigen-datum').value, zeit: $('eigen-zeit').value });
});
$('eigen').addEventListener('submit', (e) => e.preventDefault());
async function sucheWege() {
  const b = berechne(), s = schluessel();
  wege = 'laedt'; zeige();
  try {
    const ab = new Date(Math.max(jetzt(), b.plan?.ab ?? plus(b.r.hin ? b.r.ziel : b.r.bereit, b.r.hin ? -75 : 0)));
    const t = await (b.r.hin ? andereWege(ein.start.id, UNI, ab) : andereWege(UNI, ein.start.id, ab));
    if (s !== schluessel()) return;
    wege = t.length ? t : 'Gerade nichts gefunden.';
  } catch { if (s !== schluessel()) return; wege = 'Die Fahrplanauskunft antwortet gerade nicht.'; }
  zeige();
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
  daten = null; gewaehlt = null; wege = null; zeige(); lade();
});
$('dialog').addEventListener('click', (e) => { if (e.target === $('dialog')) $('dialog').close(); });

// --- Start und Takt ---
function automatik() {
  if (vonHand) return;
  const neu = waehleTag(tage, jetzt()) ?? wahl ?? eigeneZeit();
  if (!wahl || neu.datum !== wahl.datum || neu.richtung !== wahl.richtung) { wahl = neu; gewaehlt = null; wege = null; }
}
async function takt() { automatik(); if (document.visibilityState === 'visible') await lade(); }
try {
  const plan = await (await fetch('stundenplan.json', { cache: 'no-cache' })).json();
  tage = lerntage(plan.termine);
  letzterEintrag = tage.length ? tage.at(-1).datum.split('-').reverse().join('.') : '';
} catch { /* ohne Plan bleibt die eigene Zeit */ }
automatik(); zeige(); lade();
setInterval(takt, TAKT);
setInterval(() => { if (document.visibilityState === 'visible') zeige(); }, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && (!daten || jetzt() - daten.stand > 20000)) takt(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
