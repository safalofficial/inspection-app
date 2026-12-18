# Inspection App

Mobile-friendly web app for completing a South Australian residential tenancy inspection sheet item by item, with condition codes, comments and photos on every line item.

- Template from the SA Consumer and Business Services Inspection Sheet (July 2024): 15 rooms, 166 lines.
- Codes C D F G B S N for the landlord/agent (L) and tenant (T), several per item.
- Move-in (commencement) and move-out (termination) in one report; move-in results show beside each item at move-out, with a "Same as move-in" shortcut.
- Rooms and items are editable per report: rename, reorder, duplicate, remove, add.
- Water readings, keys, manuals/brochure, and drawn signatures for both inspections.
- Report view with print, and a PDF export matching the form (`pdf-export.js`, source in `pdf-export-src/`).
- Saves on every change to IndexedDB on the device and works offline (service worker). Backup/restore as a JSON file from the home screen.

No build step: plain HTML, CSS and JS. Run locally with `python3 -m http.server` and open http://localhost:8000.
When changing app files, bump `CACHE` in `sw.js` so installed copies pick up the update.
