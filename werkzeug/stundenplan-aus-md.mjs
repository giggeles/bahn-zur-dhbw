// Aufruf: node werkzeug/stundenplan-aus-md.mjs <stundenplan.md>   schreibt stundenplan.json
import { readFileSync, writeFileSync } from 'node:fs';
const termine = readFileSync(process.argv[2], 'utf8').split('\n')
  .map((z) => z.split('|').map((s) => s.trim())).filter((s) => /^\d\d\.\d\d\.\d{4}$/.test(s[1] ?? ''))
  .map(([, d, von, bis, titel, raum]) => ({ datum: d.split('.').reverse().join('-'), von, bis, titel, raum }));
writeFileSync(new URL('../stundenplan.json', import.meta.url), JSON.stringify({ termine }, null, 1) + '\n');
console.log(termine.length + ' Termine');
