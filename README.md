# Bahn zur DHBW

Kleine Web-App ohne Build-Schritt. Sie nimmt die nächste Vorlesung aus `stundenplan.json` und zeigt dazu die passende S-Bahn mit Bus-Anschluss, mit Verspätung, Gleis und Ausfällen.

**Regel für den Hinweg:** Ankunft an der DHBW mindestens 10 Minuten vor Beginn. Empfohlen wird nicht die letzte Bahn, die das schafft, sondern eine davor (Reserve). Beides ist unter „Einstellungen“ änderbar. Kommt so keine Fahrt mehr pünktlich an, sucht die App von selbst nach anderen Wegen.

**Strecke:** eigener Bahnhof, S-Bahn bis Stuttgart Hauptbahnhof (tief), Bus bis Rosenberg-/Seidenstraße. Der eigene Bahnhof wird nur im Browser gespeichert und steht nicht in diesem Repo.

| Datei | Aufgabe |
|---|---|
| `logik.js` | Rechnen: Zeiten, Anschlüsse, Empfehlung (ohne Netz, getestet) |
| `efa.js` | Abfragen an die Fahrplanauskunft |
| `app.js`, `index.html`, `stil.css` | Oberfläche |
| `stundenplan.json` | Vorlesungen, wird automatisch geschrieben |
| `werkzeug/`, `.github/workflows/stundenplan.yml` | Abgleich mit dem Rapla-Kalender, alle drei Stunden. Der Kalender-Link liegt im Secret `RAPLA_URL` |
| `sw.js`, `manifest.webmanifest` | Installierbar auf dem Homescreen, startet auch offline |

Tests: `npm test` (Node 22). Mit gestellter Uhr und erfundenen Störungen testen: `tests/vorschau.html?uhr=2026-12-24T07:30`. Lokal starten: `python3 -m http.server` im Ordner, dann `http://localhost:8000`.

Fahrplandaten: MobiData BW / NVBW, Datenlizenz Deutschland Namensnennung 2.0, alle Angaben ohne Gewähr. Schrift: Source Sans 3, SIL Open Font License. Private Seite, kein Angebot der DHBW oder der Deutschen Bahn.
