// Liest die Wochenansicht eines Rapla-Kalenders (HTML) in Termine um. Ohne Netz, getestet in tests/rapla.test.mjs.
const ZEICHEN = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß' };
const text = (html) => html.replace(/<[^>]*>/g, ' ')
  .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (ganz, dez, hex, name) => (dez ? String.fromCodePoint(dez) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ZEICHEN[name] ?? ganz))
  .replace(/\s+/g, ' ').trim();
const zahl = (attribute, name) => Number(attribute.match(new RegExp(`${name}\\s*=\\s*"?(\\d+)`))?.[1] ?? 1);
const gewaehlt = (html, feld) => {
  const auswahl = html.match(new RegExp(`<select name="${feld}"[^>]*>([\\s\\S]*?)</select>`))?.[1] ?? '';
  const option = auswahl.match(/<option([^>]*\bselected\b[^>]*)>([^<]*)/);
  return Number(option?.[1].match(/value="(\d+)"/)?.[1] ?? option?.[2]);
};

// Die Köpfe nennen nur Tag und Monat. Das Jahr ist das, mit dem der Tag am nächsten am gewählten Datum liegt.
function datum(kopf, bezug) {
  const [, t, m] = kopf.match(/(\d{1,2})\.(\d{1,2})\./) ?? [];
  if (!t) return null;
  const jahr = new Date(bezug).getUTCFullYear();
  const naechstes = [jahr - 1, jahr, jahr + 1].map((j) => Date.UTC(j, m - 1, t)).sort((a, b) => Math.abs(a - bezug) - Math.abs(b - bezug))[0];
  return new Date(naechstes).toISOString().slice(0, 10);
}

export function termineAusRapla(html) {
  const bezug = Date.UTC(gewaehlt(html, 'year'), gewaehlt(html, 'month') - 1, gewaehlt(html, 'day'));
  const tabellen = html.match(/<table class="week_table">[\s\S]*?<\/table>/g) ?? [];
  if (Number.isNaN(bezug) || !tabellen.length) throw new Error('Das ist keine Rapla-Wochenansicht.');
  const termine = [];
  for (const tabelle of tabellen) {
    const tage = [];      // Spalte -> Datum
    const belegt = [];    // Spalte -> so viele Zeilen reicht eine Zelle von oben noch herein
    for (const zeile of tabelle.split(/<tr[^>]*>/).slice(1)) {
      let spalte = 0;
      const neu = [];
      for (const [, attribute, inhalt] of zeile.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/g)) {
        while (belegt[spalte] > 0) spalte++;
        const breite = zahl(attribute, 'colspan'), hoehe = zahl(attribute, 'rowspan');
        if (attribute.includes('week_header')) for (let i = 0; i < breite; i++) tage[spalte + i] = datum(text(inhalt), bezug);
        if (attribute.includes('week_block')) termine.push({ datum: tage[spalte], ...termin(inhalt) });
        for (let i = 0; i < breite; i++) neu[spalte + i] = hoehe;
        spalte += breite;
      }
      // Leere Zeilen (<tr></tr>) zählen in Raplas Tabelle nicht mit
      if (!neu.length && !belegt.some((n) => n > 0)) continue;
      for (let i = 0; i < Math.max(belegt.length, neu.length); i++) belegt[i] = Math.max(0, (neu[i] ?? belegt[i] ?? 0) - 1);
    }
  }
  return termine.sort((a, b) => (a.datum + a.von + a.titel).localeCompare(b.datum + b.von + b.titel));
}

function termin(inhalt) {
  const [, kopf = inhalt] = inhalt.match(/<a\b[^>]*>([\s\S]*?)<\/a>/) ?? [];
  const [zeit, ...titel] = kopf.split(/<br\s*\/?>/);
  const [von, bis] = text(zeit).match(/\d{1,2}:\d\d/g)?.map((z) => z.padStart(5, '0')) ?? [];
  const mittel = [...inhalt.matchAll(/<span class="resource">([\s\S]*?)<\/span>/g)].map((m) => text(m[1]));
  return { von, bis, titel: text(titel.join(' ')), mittel };
}

// Nur was die App zeigt: ohne Kursnamen, mit kurzem Titel und Raum. Einträge ohne Uhrzeit (ganztägig) fallen weg.
export function fuerApp(termine) {
  return termine.filter((t) => t.datum && t.von && t.bis).map(({ datum, von, bis, titel, mittel }) => ({
    datum, von, bis,
    titel: titel.replace(/^Vorlesung\s+(?=\S)/, '').replace(/\s*\([^)]*\)$/, '').replace('Forschunsprojekt', 'Forschungsprojekt') || 'Vorlesung',   // Tippfehler steht so in Rapla
    raum: (mittel.find((m) => !m.startsWith('STG-')) ?? '').split(',')[0].replace(/ Vorlesung$/, ''),
  }));
}
