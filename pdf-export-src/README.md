# Inspection sheet PDF export

Browser-side PDF export for the SA residential tenancy "Inspection Sheet". No server, works offline.

## Files
- `pdf-export.js` – single ES module with jsPDF 2.5.2 and jspdf-autotable 3.8.4 bundled in (both MIT; licences at the end of the file). Load it with `import()`; nothing else to fetch.
- `demo.html` – builds and downloads a filled-in sample in the browser (serve the folder over http, e.g. `python3 -m http.server`).
- `sample.pdf` – example output.
- `src/` – readable source (`pdf-export.js`, `sa-template.js`, `index.js`). Rebuild the bundle with
  `npx esbuild src/index.js --bundle --format=esm --platform=browser --minify --legal-comments=eof --external:html2canvas --external:dompurify --external:canvg --outfile=pdf-export.js`

## API
```js
const { buildInspectionPdf, downloadInspectionPdf, pdfFileName, blankReport, SA_TEMPLATE, CONDITION_CODES }
  = await import('./pdf-export.js');
const blob = await buildInspectionPdf(report, { onProgress: (done, total) => {} });
// or: await downloadInspectionPdf(report)  -> saves "Inspection <address> <postcode> <yyyy-mm-dd>.pdf"
```
Options: `photoMaxPx` (default 1600), `photoQuality` (0.82), `generatedAt`, `output` ('blob' | 'arraybuffer' | 'doc').

## Report shape
```js
{ address, postcode,
  commencement: { date: 'YYYY-MM-DD', waterReadingKL, keysProvided, manualsProvided: bool, brochureProvided: bool,
                  landlordSignature: { name, image, date }, tenantSignature: { name, image, date } },
  termination:  { date, waterReadingKL, landlordSignature, tenantSignature },
  sections: [ { id, name,
                items: [ { id, name,
                           commencement: { l: ['C','G'], t: [], comment, photos: [ { id, src, caption, takenAt } ] },
                           termination:  { same } } ],
                furtherComments: { commencement, termination } } ],
  statusLine, showPhotoOwner }
```
- Codes: C Clean, D Dirty, F Fair, G Good, B Broken/Damaged, S Scratched/Marked, N Not working. Several per cell.
- Joint reports: an inspection cell can also hold `tenantComment` and `tenantPhotos`, printed after the landlord's under "Tenant:". A `furtherComments` value can be a string or an object of the same shape. `statusLine` prints under the address; `showPhotoOwner: true` adds Landlord or Tenant to each photo caption.
- `src` and signature `image` may be a data URL, an object/http URL or a Blob.
- Any sections array renders (renamed, added or removed rooms are fine). `blankReport()` gives the 15 standard sections.
- Total water consumption is calculated (termination − commencement).

## Layout
- Page 1: title, the form's intro text and code legend, address and postcode.
- One table for all sections, column header (with commencement and termination dates) repeated on every page. Rows grow to fit long comments. Tenant (T) codes are printed in red.
- A comment cell with photos ends with "Photos 3, 4"; clicking the cell jumps to the appendix page.
- Final block: water readings, manuals/keys/brochure boxes, signatures with dates for both inspections.
- Photo appendix: 6 per A4 page, numbered, with room › item · inspection, caption and time taken.
- Footer on every page: address, "Page X of Y", generated time.
