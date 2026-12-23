import test from 'node:test';
import assert from 'node:assert/strict';
import { ausBerlin, berlin, lerntage, waehleTag, fahrtAusEfa, verbindungenHin, verbindungenRueck,
  empfehleHin, empfehleRueck, minuten } from '../logik.js';

const D = '2027-01-12';
const t = (z) => ausBerlin(D, z);
const fahrt = (linie, ab, an, mehr = {}) => ({
  id: linie + ab, linie, art: linie[0] === 'S' ? 'sbahn' : 'bus', ziel: 'Ziel', live: true, ausfall: false, hinweise: [],
  ab: { ort: 'A', soll: t(ab), ist: t(mehr.abIst ?? ab), gleis: '1', gleisSoll: '1' },
  an: { ort: 'B', soll: t(an), ist: t(mehr.anIst ?? an), gleis: '', gleisSoll: '' }, ...mehr.feld });
const S = [fahrt('S6', '07:47', '08:12'), fahrt('S6', '08:17', '08:42'), fahrt('S6', '08:47', '09:12')];
const BUS = ['08:15', '08:20', '08:25', '08:45', '08:50', '08:55', '09:15', '09:20']
  .map((z) => fahrt('42', z, berlin(new Date(t(z).getTime() + 5 * 6e4)).zeit));
const weg = { umstieg: 5, fussUni: 4 };
const opt = { ziel: t('09:20'), beginn: t('09:30'), reserve: 1, verpasst: new Set() };

test('Berliner Zeit hin und zurück, Winter und Sommer', () => {
  assert.equal(t('08:17').toISOString(), '2027-01-12T07:17:00.000Z');
  assert.equal(ausBerlin('2027-07-01', '08:17').toISOString(), '2027-07-01T06:17:00.000Z');
  assert.deepEqual(berlin(t('00:05')), { datum: D, zeit: '00:05' });
});

test('Lerntage: Beginn der ersten und Ende der letzten Vorlesung', () => {
  const tage = lerntage([
    { datum: D, von: '13:00', bis: '14:30', titel: 'B' }, { datum: D, von: '09:30', bis: '12:00', titel: 'A' },
    { datum: '2027-01-11', von: '08:30', bis: '11:00', titel: 'C' }]);
  assert.deepEqual(tage.map((x) => [x.datum, x.von, x.bis, x.termine.length]),
    [['2027-01-11', '08:30', '11:00', 1], [D, '09:30', '14:30', 2]]);
});

test('Tag und Richtung passen zur Uhrzeit', () => {
  const tage = lerntage([{ datum: D, von: '09:30', bis: '14:30', titel: 'A' }, { datum: '2027-01-13', von: '08:30', bis: '11:00', titel: 'C' }]);
  assert.deepEqual(waehleTag(tage, t('07:00')), { datum: D, richtung: 'hin' });
  assert.deepEqual(waehleTag(tage, t('10:00')), { datum: D, richtung: 'rueck' });
  assert.deepEqual(waehleTag(tage, t('18:00')), { datum: '2027-01-13', richtung: 'hin' });
  assert.equal(waehleTag(tage, ausBerlin('2027-01-14', '08:00')), null);
});

test('Hinweg: nächster erreichbarer Bus nach dem Umstieg', () => {
  const v = verbindungenHin(S, BUS, weg);
  assert.deepEqual(v.map((x) => berlin(x.bus.ab.ist).zeit), ['08:20', '08:50', '09:20']);
  assert.equal(berlin(v[0].an).zeit, '08:29');
  assert.equal(v[0].umstieg, 8);
});

test('Hinweg: verspätete S-Bahn verschiebt auf den nächsten Bus und merkt sich den verpassten', () => {
  const v = verbindungenHin([fahrt('S6', '08:17', '08:42', { abIst: '08:22', anIst: '08:47' })], BUS, weg);
  assert.equal(berlin(v[0].bus.ab.ist).zeit, '08:55');
  assert.equal(berlin(v[0].busVerpasst.ab.soll).zeit, '08:50');
});

test('Hinweg: ausgefallener Bus wird übersprungen, ausgefallene S-Bahn bleibt markiert', () => {
  const busse = BUS.map((b) => b.id === '4208:20' ? { ...b, ausfall: true } : b);
  const v = verbindungenHin([S[0], { ...S[1], ausfall: true }], busse, weg);
  assert.equal(berlin(v[0].bus.ab.ist).zeit, '08:25');
  assert.equal(v[1].ausfall, true);
});

test('Empfehlung: eine Bahn vor der letzten, die das Ziel noch schafft', () => {
  const e = empfehleHin(verbindungenHin(S, BUS, weg), { ...opt, jetzt: t('07:00') });
  assert.equal(berlin(e.plan.ab).zeit, '07:47');
  assert.equal(berlin(e.reserve.ab).zeit, '08:17');
  assert.equal(e.lage, 'reserve');
});

test('Empfehlung: Ausfall der letzten Bahn zieht alles nach vorn', () => {
  const e = empfehleHin(verbindungenHin([S[0], { ...S[1], ausfall: true }, S[2]], BUS, weg), { ...opt, jetzt: t('07:00') });
  assert.equal(berlin(e.plan.ab).zeit, '07:47');
  assert.equal(e.reserve, null);
  assert.equal(e.lage, 'ohne-reserve');
});

test('Empfehlung: unterwegs, solange die Bahn fährt; verpasst springt weiter', () => {
  const v = verbindungenHin(S, BUS, weg);
  const e = empfehleHin(v, { ...opt, jetzt: t('08:00') });
  assert.equal(e.lage, 'unterwegs');
  assert.equal(berlin(e.plan.ab).zeit, '07:47');
  const f = empfehleHin(v, { ...opt, jetzt: t('08:00'), verpasst: new Set([v[0].id]) });
  assert.equal(berlin(f.plan.ab).zeit, '08:17');
  assert.equal(f.lage, 'ohne-reserve');
});

test('Empfehlung: knapp und zu spät', () => {
  const v = verbindungenHin(S, BUS, weg);
  assert.equal(berlin(v[2].an).zeit, '09:29');
  const alle = new Set([v[0].id, v[1].id]);
  assert.equal(empfehleHin(v, { ...opt, jetzt: t('08:30'), verpasst: alle }).lage, 'knapp');
  assert.equal(empfehleHin(v, { ...opt, beginn: t('09:00'), ziel: t('08:50'), jetzt: t('08:30'), verpasst: alle }).lage, 'zu-spaet');
  assert.equal(empfehleHin(v, { ...opt, jetzt: t('12:00') }).lage, 'keine');
});

test('Rückweg: spätester Bus mit etwas Luft zur S-Bahn, sonst der knappe, nie vor Vorlesungsende', () => {
  const busse = ['16:06', '16:13', '16:21', '16:28', '16:36'].map((z) => fahrt('42', z, berlin(new Date(t(z).getTime() + 6 * 6e4)).zeit));
  const bahnen = [fahrt('S6', '16:17', '16:43'), fahrt('S6', '16:32', '16:58'), fahrt('S6', '16:47', '17:13')];
  const v = verbindungenRueck(bahnen, busse, { ...weg, bereit: t('16:04') });
  assert.deepEqual(v.map((x) => [berlin(x.bus.ab.ist).zeit, berlin(x.bahn.ab.ist).zeit]), [['16:06', '16:17'], ['16:13', '16:32'], ['16:28', '16:47']]);
  const e = empfehleRueck(v, { jetzt: t('15:00'), verpasst: new Set() });
  assert.equal(berlin(e.plan.bahn.ab.ist).zeit, '16:17');
  assert.equal(berlin(e.reserve.bahn.ab.ist).zeit, '16:32');
});

test('EFA-Antwort: Zeiten, Gleis, Verspätung, Ausfall, Fußwege fallen weg', () => {
  const leg = { isRealtimeControlled: true, realtimeStatus: ['MONITORED'],
    origin: { name: 'Start', departureTimePlanned: '2027-01-12T07:17:00Z', departureTimeEstimated: '2027-01-12T07:21:30Z', properties: { platformName: '2', plannedPlatformName: '1' } },
    destination: { name: 'Hbf', arrivalTimePlanned: '2027-01-12T07:42:00Z', properties: {} },
    transportation: { number: 'S6', product: { class: 1 }, destination: { name: 'Schwabstraße' } } };
  const f = fahrtAusEfa({ legs: [leg] });
  assert.equal(f.linie, 'S6'); assert.equal(f.art, 'sbahn'); assert.equal(f.live, true);
  assert.equal(minuten(f.ab.soll, f.ab.ist), 5);
  assert.equal(f.ab.gleis, '2'); assert.equal(f.ab.gleisSoll, '1');
  assert.deepEqual(f.an.ist, f.an.soll);
  assert.equal(fahrtAusEfa({ legs: [{ ...leg, realtimeStatus: ['TRIP_CANCELLED'] }] }).ausfall, true);
  assert.equal(fahrtAusEfa({ legs: [{ ...leg, origin: { ...leg.origin, isCancelled: true } }] }).ausfall, true);
  assert.equal(fahrtAusEfa({ legs: [{ ...leg, transportation: { product: { class: 100 } } }] }), null);
});
