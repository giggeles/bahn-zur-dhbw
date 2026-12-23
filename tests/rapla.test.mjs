import { test } from 'node:test';
import assert from 'node:assert/strict';
import { termineAusRapla, fuerApp } from '../werkzeug/rapla.mjs';

const leer = '<td class="week_smallseparatorcell">&nbsp;</td><td class="week_emptycell">&nbsp;</td><td class="week_separatorcell">&nbsp;</td>';
const block = (zeilen, zeit, titel, ...mittel) => `<td class="week_smallseparatorcell">&nbsp;</td><td valign="top" class="week_block" rowspan="${zeilen}" style="background-color:#fff"><a href="#1">${zeit}<br/>${titel}</a>${
  mittel.map((m) => `<br><span class="resource">${m}</span>`).join('')}</td><td class="week_separatorcell">&nbsp;</td>`;
const halb = '<td class="week_smallseparatorcell">&nbsp;</td><td class="week_separatorcell">&nbsp;</td>';   // Tag, in den ein Block von oben hereinreicht
const woche = (tage, zeilen, breite = {}) => `<table class="week_table"><tbody><tr>
<th class="week_number">KW</th>${tage.map((t) => `<td class="week_header" colspan="${breite[t] ?? 3}"><nobr>${t}</nobr></td>`).join('')}
</tr><tr></tr>${zeilen.map((z, i) => `<tr>${i % 2 ? '' : '<th class="week_times" rowspan="2"><nobr>08:00</nobr> &#160;</th>'}\n${z}</tr>`).join('')}</tbody></table>`;
const seite = (t, m, j, ...wochen) => `<select name="day"><option >1</option><option selected>${t}</option></select><select name="month"><option value="${m}" selected>x</option></select>
<select name="year"><option >${j - 1}</option><option selected>${j}</option></select>${wochen.join('')}`;

test('Blöcke landen am richtigen Tag, auch unter einem längeren Block', () => {
  const html = seite(28, 12, 2026, woche(['Mo 28.12.', 'Di 29.12.', 'Mi 30.12.'], [
    block(3, '08:30&#160;-12:00', 'Vorlesung Mathe &amp; Logik (kurs&uuml;bergreifend)', 'STG-X', 'LE1-A3.03 Vorlesung') + leer + leer,
    halb + block(1, '9:00&#160;-12:00', 'Digitaltechnik', 'LE1-C3.09 Praktikum, Messtechnik') + leer,
    halb + leer + block(2, '13:00&#160;-14:30', 'Vorlesung', 'STG-X'),
    leer + leer + halb,
  ]));
  assert.deepEqual(fuerApp(termineAusRapla(html)), [
    { datum: '2026-12-28', von: '08:30', bis: '12:00', titel: 'Mathe & Logik', raum: 'LE1-A3.03' },
    { datum: '2026-12-29', von: '09:00', bis: '12:00', titel: 'Digitaltechnik', raum: 'LE1-C3.09 Praktikum' },
    { datum: '2026-12-30', von: '13:00', bis: '14:30', titel: 'Vorlesung', raum: '' },
  ]);
});
test('Zwei Termine zur selben Zeit machen den Tag breiter', () => {
  const doppelt = block(1, '10:00&#160;-12:00', 'A').replace(/<td class="week_separatorcell">.*$/, '') + block(1, '10:30&#160;-12:00', 'B');
  const html = seite(4, 1, 2027, woche(['Mo 04.01.', 'Di 05.01.'], [doppelt + block(1, '13:00&#160;-14:00', 'C')], { 'Mo 04.01.': 5 }));
  assert.deepEqual(termineAusRapla(html).map((t) => t.datum + t.titel), ['2027-01-04A', '2027-01-04B', '2027-01-05C']);
});
test('Das Jahr wechselt mit den Wochen', () => {
  const html = seite(28, 12, 2026, woche(['Do 31.12.', 'Fr 01.01.'], [block(1, '08:00&#160;-09:00', 'A') + block(1, '08:00&#160;-09:00', 'B')]));
  assert.deepEqual(termineAusRapla(html).map((t) => t.datum), ['2026-12-31', '2027-01-01']);
});
test('Eine andere Seite ist ein Fehler, keine leere Liste', () => {
  assert.throws(() => termineAusRapla('<html><body>Wartungsarbeiten</body></html>'));
});
test('Ganztägige Einträge ohne Uhrzeit fallen weg', () => {
  const html = seite(4, 1, 2027, woche(['Mo 04.01.'], [block(1, '', 'Feiertag')]));
  assert.equal(termineAusRapla(html).length, 1);
  assert.deepEqual(fuerApp(termineAusRapla(html)), []);
});
