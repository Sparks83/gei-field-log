# GEI Field Log

Offline field logging form for an iPad, used by Ground and Environmental Investigation Ltd.
It replaces paper borehole and trial pit logs and exports straight into the
Pebble Geo Excel data entry template (v1.23) for import into Pebble Geo.

No job data lives here. Everything you log stays on the iPad (browser storage).
The Pebble template is loaded once on the iPad from Settings and is not stored in this repository.

## Install on the iPad
1. Open the Pages link in **Safari** (not Chrome).
2. Share button > **Add to Home Screen**. Always open it from that icon: it then works with no signal and iPadOS keeps its data.
3. Open the app > Settings: enter your name and plant, and load the blank Pebble template (.xlsx) from Files.

## Daily use
New project > New hole > fill the tabs (Details, Strata, Samples, In situ tests, Water, Backfill, Remarks, Photos).
Check the Check tab before leaving each hole. At the end of the day: project page > Create Pebble Excel file >
Save or send (Files, OneDrive, email or AirDrop). Also export Photos (.zip) and a Backup (.json).

## Files
- `index.html`, `app.js` – the app
- `xlsx.js` – writes into the Pebble template at XML level (keeps its pick-lists, protection and the PG import flag)
- `bng.js` – GPS (WGS84) to British National Grid
- `lists.js` – pick-lists copied from the template's Data Validation Lists sheet
- `sw.js`, `manifest.json` – offline install. Bump `VERSION` in `sw.js` on every release.
- `tools/e2e.js` – headless round-trip test; `tools/blank_template.py` – blanks a filled template
