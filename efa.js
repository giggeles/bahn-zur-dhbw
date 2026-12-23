// Zugriff auf die Fahrplanauskunft Baden-Württemberg (EFA-JSON, MobiData BW). Kein Schlüssel nötig.
import { berlin, fahrtAusEfa, abschnitt } from './logik.js';

const BASIS = 'https://www.efa-bw.de/mobidata-bw/';
export const HBF_TIEF = 'de:08111:6118';
export const HBF_BUS = 'de:08111:6112';   // Hauptbahnhof (Arnulf-Klett-Platz)
export const UNI = 'de:08111:6072';       // Rosenberg-/Seidenstraße
const IMMER = { outputFormat: 'rapidJSON', coordOutputFormat: 'WGS84[dd.ddddd]', locationServerActive: 1 };

async function frage(dienst, werte) {
  const hole = async () => {
    const antwort = await fetch(BASIS + dienst + '?' + new URLSearchParams({ ...IMMER, ...werte }), { signal: AbortSignal.timeout(12000) });
    if (!antwort.ok) throw new Error('Fahrplanauskunft antwortet mit Fehler ' + antwort.status);
    return antwort.json();
  };
  // Direkt nach dem Aufwachen des Geräts scheitert die erste Abfrage oft, deshalb ein zweiter Versuch
  try { return await hole(); } catch { await new Promise((r) => setTimeout(r, 1500)); return hole(); }
}
const reise = (von, nach, zeit, anzahl, mehr) => {
  const b = berlin(zeit);
  return frage('XML_TRIP_REQUEST2', { type_origin: 'any', name_origin: von, type_destination: 'any', name_destination: nach,
    itdDate: b.datum.replaceAll('-', ''), itdTime: b.zeit.replace(':', ''), itdTripDateTimeDepArr: 'dep',
    useRealtime: 1, calcNumberOfTrips: anzahl, genC: 0, ...mehr });
};
// Nur umsteigefreie Fahrten eines Verkehrsmittels (1 = S-Bahn, 5 = Stadtbus)
async function direkt(von, nach, zeit, anzahl, mittel) {
  const a = await reise(von, nach, zeit, anzahl, { maxChanges: 0, includedMeans: 'checkbox', ['inclMOT_' + mittel]: 'true' });
  return (a.journeys ?? []).map(fahrtAusEfa).filter(Boolean);
}
export const sbahnen = (von, nach, zeit) => direkt(von, nach, zeit, 10, 1);
export const busse = (von, nach, zeit, anzahl = 24) => direkt(von, nach, zeit, anzahl, 5);

// Freie Auskunft ohne feste Strecke, für den Fall, dass S-Bahn oder Bus ausfallen
export async function andereWege(von, nach, zeit) {
  const a = await reise(von, nach, zeit, 6, {});
  return (a.journeys ?? []).map((j) => j.legs.map(abschnitt).filter(Boolean))
    .filter((t) => t.length && !t.some((f) => f.ausfall)).sort((x, y) => x.at(-1).an.ist - y.at(-1).an.ist);
}
export async function sucheBahnhof(text) {
  const a = await frage('XML_STOPFINDER_REQUEST', { type_sf: 'any', name_sf: text, anyObjFilter_sf: 2 });
  return (a.locations ?? []).filter((o) => o.type === 'stop' && o.productClasses?.includes(1))
    .sort((x, y) => y.matchQuality - x.matchQuality).slice(0, 6)
    .map((o) => ({ id: o.id, name: o.disassembledName || o.name, ort: o.parent?.name ?? '' }));
}
