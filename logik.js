// Reine Rechenlogik ohne Netz und ohne Oberfläche. Getestet in tests/logik.test.mjs.
const MIN = 60000;
export const plus = (zeit, min) => new Date(zeit.getTime() + min * MIN);
export const minuten = (von, bis) => Math.round((bis - von) / MIN);

// --- Zeit: gerechnet wird mit Date, angezeigt und abgefragt in Berliner Zeit ---
const BERLIN = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export function berlin(zeit) {
  const [datum, uhr] = BERLIN.format(zeit).split(' ');
  return { datum, zeit: uhr };
}
export function ausBerlin(datum, zeit) {
  const wunsch = Date.parse(`${datum}T${zeit}:00Z`);
  const b = berlin(new Date(wunsch));
  return new Date(wunsch - (Date.parse(`${b.datum}T${b.zeit}:00Z`) - wunsch));
}

// --- Stundenplan ---
export function lerntage(termine) {
  const tage = new Map();
  for (const t of termine) tage.set(t.datum, [...(tage.get(t.datum) ?? []), t]);
  return [...tage].sort(([a], [b]) => a.localeCompare(b)).map(([datum, liste]) => {
    liste.sort((a, b) => a.von.localeCompare(b.von));
    return { datum, von: liste[0].von, bis: liste.map((t) => t.bis).sort().at(-1), termine: liste };
  });
}
// Vor der ersten Vorlesung zählt der Hinweg, danach der Rückweg, zwei Stunden nach Schluss der nächste Tag.
export function waehleTag(tage, jetzt) {
  for (const t of tage) {
    if (jetzt < ausBerlin(t.datum, t.von)) return { datum: t.datum, richtung: 'hin' };
    if (jetzt < plus(ausBerlin(t.datum, t.bis), 120)) return { datum: t.datum, richtung: 'rueck' };
  }
  return null;
}

// --- Antwort der Fahrplanauskunft (EFA) in eine einfache Fahrt übersetzen ---
const ARTEN = { 0: 'zug', 1: 'sbahn', 2: 'ubahn', 3: 'ubahn', 4: 'ubahn', 5: 'bus', 6: 'bus', 7: 'bus', 13: 'zug', 14: 'zug', 15: 'zug', 16: 'zug' };
export function abschnitt(leg) {
  const klasse = leg.transportation?.product?.class;
  if (klasse === undefined || klasse >= 99) return null;
  const halt = (o, was) => {
    const soll = new Date(o[was + 'TimePlanned']);
    const p = o.properties ?? {};
    return { ort: o.parent?.name ?? o.name, soll, ist: o[was + 'TimeEstimated'] ? new Date(o[was + 'TimeEstimated']) : soll,
      gleis: p.platformName ?? '', gleisSoll: p.plannedPlatformName ?? p.platformName ?? '' };
  };
  const ab = halt(leg.origin, 'departure'), an = halt(leg.destination, 'arrival');
  const linie = leg.transportation.number || leg.transportation.disassembledName || leg.transportation.product.name;
  return {
    id: `${linie}|${ab.soll.toISOString()}`, linie, art: ARTEN[klasse] ?? 'bus',
    ziel: leg.transportation.destination?.name ?? '', live: leg.isRealtimeControlled === true, ab, an,
    ausfall: [leg, leg.origin, leg.destination].some((x) => x.isCancelled === true)
      || (leg.realtimeStatus ?? []).some((s) => /CANCEL/.test(s)),
    hinweise: (leg.infos ?? []).filter((i) => i.type !== 'infrastructure')
      .flatMap((i) => (i.infoLinks ?? []).map((l) => ({ titel: l.subtitle || l.urlText || '', text: l.content || '' })))
      .filter((h) => h.titel),
  };
}
export function fahrtAusEfa(journey) {
  const teile = journey.legs.map(abschnitt).filter(Boolean);
  return teile.length === 1 ? teile[0] : null;
}

// --- S-Bahn und Bus zu ganzen Wegen verbinden, immer mit den aktuellen Zeiten ---
const nachAb = (a, b) => a.ab.ist - b.ab.ist;
export function verbindungenHin(bahnen, busse, { umstieg, fussUni }) {
  const sortiert = [...busse].sort(nachAb);
  return [...bahnen].sort((a, b) => a.ab.soll - b.ab.soll).flatMap((bahn) => {
    const bereit = plus(bahn.an.ist, umstieg);
    const bus = sortiert.find((b) => !b.ausfall && b.ab.ist >= bereit);
    if (!bus) return [];
    const geplant = sortiert.find((b) => b.ab.soll >= plus(bahn.an.soll, umstieg));
    return [{ id: bahn.id, bahn, bus, teile: [bahn, bus], ab: bahn.ab.ist, an: plus(bus.an.ist, fussUni),
      umstieg: minuten(bahn.an.ist, bus.ab.ist), ausfall: bahn.ausfall,
      busVerpasst: geplant && geplant !== bus && geplant.ab.soll < bus.ab.soll ? geplant : null }];
  });
}
export function verbindungenRueck(bahnen, busse, { umstieg, bereit }) {
  const moeglich = busse.filter((b) => !b.ausfall && b.ab.ist >= bereit).sort(nachAb);
  return [...bahnen].sort((a, b) => a.ab.soll - b.ab.soll).flatMap((bahn) => {
    // Lieber drei Minuten Luft am Hauptbahnhof; nur wenn das nicht geht, der knappe Bus
    const passt = (luft) => moeglich.filter((b) => plus(b.an.ist, umstieg + luft) <= bahn.ab.ist).at(-1);
    const bus = passt(3) ?? passt(0);
    if (!bus) return [];
    return [{ id: bahn.id, bahn, bus, teile: [bus, bahn], ab: bus.ab.ist, an: bahn.an.ist,
      umstieg: minuten(bus.an.ist, bahn.ab.ist), ausfall: bahn.ausfall, busVerpasst: null }];
  });
}

// --- Welche Verbindung soll es sein? ---
// Hinweg: so viele Bahnen Reserve wie eingestellt, und auch die Reserve ist noch bis `ziel` da.
export function empfehleHin(alle, { ziel, beginn, reserve, jetzt, verpasst }) {
  const faehrt = alle.filter((v) => !v.ausfall && !verpasst.has(v.id));
  const rechtzeitig = faehrt.filter((v) => v.an <= ziel);
  const plan = rechtzeitig[Math.max(0, rechtzeitig.length - 1 - reserve)];
  const drin = [plan, ...rechtzeitig, ...faehrt].find((v) => v && v.ab < jetzt && v.an > jetzt);
  const kommend = rechtzeitig.filter((v) => v.ab >= jetzt);
  const danach = (v) => rechtzeitig.find((w) => w.ab > v.ab) ?? null;
  if (plan && plan.ab >= jetzt) return { plan, reserve: danach(plan), lage: danach(plan) ? 'reserve' : 'ohne-reserve' };
  if (drin) return { plan: drin, reserve: null, lage: 'unterwegs' };
  if (kommend.length) return { plan: kommend[0], reserve: danach(kommend[0]), lage: danach(kommend[0]) ? 'reserve' : 'ohne-reserve' };
  const naechste = faehrt.find((v) => v.ab >= jetzt);
  if (!naechste) return { plan: null, reserve: null, lage: 'keine' };
  return { plan: naechste, reserve: null, lage: naechste.an <= beginn ? 'knapp' : 'zu-spaet' };
}
export function empfehleRueck(alle, { jetzt, verpasst }) {
  const faehrt = alle.filter((v) => !v.ausfall && !verpasst.has(v.id) && v.an > jetzt);
  const plan = faehrt[0] ?? null;
  if (!plan) return { plan: null, reserve: null, lage: 'keine' };
  return { plan, reserve: faehrt[1] ?? null, lage: plan.ab < jetzt ? 'unterwegs' : 'rueck' };
}
