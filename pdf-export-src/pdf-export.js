// PDF export for the SA "Inspection Sheet".
// buildInspectionPdf(report) -> Promise<Blob> (in the browser) laid out like the paper form:
//   page 1 intro + codes + address, the 15 sections with L/T/comments for
//   commencement and termination, the water/keys/manuals/signatures block, then a
//   photo appendix. Rows grow to fit long comments; each comment cell lists the
//   photo numbers that belong to it, and those numbers link to the appendix.
//
// Depends only on jsPDF + jspdf-autotable. Report shape: see blankReport() in sa-template.js.

import { jsPDF } from 'jspdf';
import autoTableImport from 'jspdf-autotable';

// The ESM build exports the function as default; Node's CJS interop wraps it once more.
const autoTable = typeof autoTableImport === 'function' ? autoTableImport : autoTableImport.default;
import { CONDITION_CODES } from './sa-template.js';

const PAGE_W = 210;
const PAGE_H = 297;
const M = { left: 12, right: 12, top: 12, bottom: 16 };
const CONTENT_W = PAGE_W - M.left - M.right; // 186
const COL = { item: 44, l: 9, t: 9, comment: 53 }; // 44 + 2 * (9 + 9 + 53) = 186
const GREY = [230, 230, 230];
const LINE = [80, 80, 80];
const ACCENT = [0, 51, 102];

const SIDES = ['commencement', 'termination'];
const SIDE_LABEL = { commencement: 'Commencement', termination: 'Termination' };

// ---------- small helpers ----------

export function formatDate(d) {
  if (!d) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(d);
}

const codes = (arr) => (Array.isArray(arr) ? arr.join(' ') : arr || '');
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// Turns a photo/signature source (data URL, object URL, http URL or Blob) into something
// jsPDF can embed. In the browser photos are downscaled so a 40-photo report stays small.
async function prepareImage(doc, src, { maxPx = 1600, quality = 0.82, keepPng = false } = {}) {
  if (!src) return null;
  const hasDom = typeof document !== 'undefined' && typeof Image !== 'undefined';
  if (!hasDom) {
    // Node / tests: data URL only.
    const props = doc.getImageProperties(src);
    return { data: src, format: props.fileType, w: props.width, h: props.height };
  }
  let url = src;
  if (typeof Blob !== 'undefined' && src instanceof Blob) url = await blobToDataUrl(src);
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not load image'));
    i.src = url;
  });
  const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!keepPng) {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(img, 0, 0, w, h);
  return keepPng
    ? { data: canvas.toDataURL('image/png'), format: 'PNG', w, h }
    : { data: canvas.toDataURL('image/jpeg', quality), format: 'JPEG', w, h };
}

function fit(w, h, boxW, boxH) {
  const s = Math.min(boxW / w, boxH / h);
  return { w: w * s, h: h * s };
}

// ---------- page 1 header ----------

function drawIntro(doc, report) {
  let y = M.top;
  doc.setFillColor(255, 205, 0);
  doc.rect(M.left, y, 40, 2.2, 'F');
  y += 10;
  doc.setFont('helvetica', 'bold').setFontSize(22).setTextColor(...ACCENT);
  doc.text('Inspection Sheet', M.left, y);
  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(90);
  doc.text('South Australia residential tenancy', PAGE_W - M.right, y, { align: 'right' });
  doc.setTextColor(0);
  y += 6;

  doc.setFontSize(8.5);
  const p1 = 'At the time that a residential tenancy agreement is entered into, the landlord (or their agent) must '
    + 'complete and provide to the tenant one signed copy of an inspection sheet. This sheet should be used to '
    + 'record the condition of the premises and the fixtures, furniture and other contents as described by both the '
    + 'landlord and the tenant. If the tenant disagrees with any of the landlord\u2019s assessments they can put their '
    + 'assessment in the column provided. Use the codes listed below to indicate the condition of the premises.';
  const l1 = doc.splitTextToSize(p1, CONTENT_W);
  doc.text(l1, M.left, y, { lineHeightFactor: 1.25 });
  y += l1.length * 3.75 + 1;

  const entries = Object.entries(CONDITION_CODES);
  const colX = [M.left + 20, M.left + 80, M.left + 140];
  entries.forEach(([k, v], i) => {
    const col = Math.floor(i / 3);
    const row = i % 3;
    doc.text(`${k} = ${v}`, colX[col], y + row * 3.8);
  });
  y += 3 * 3.8 + 1.5;

  const p2 = 'This form should be used for a comparison check when the tenant vacates the premises. If any dispute '
    + 'arises about the condition of the premises that cannot be resolved, either party may contact Consumer and '
    + 'Business Services on 131 882 for information and advice.';
  const l2 = doc.splitTextToSize(p2, CONTENT_W);
  doc.text(l2, M.left, y, { lineHeightFactor: 1.25 });
  y += l2.length * 3.75 + 2;

  // Address box
  doc.setDrawColor(...LINE).setLineWidth(0.25);
  doc.rect(M.left, y, CONTENT_W, 11);
  doc.setFont('helvetica', 'bold').setFontSize(8.5);
  doc.text('Address of rental premises:', M.left + 1.5, y + 4);
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text(doc.splitTextToSize(report.address || '', 120)[0] || '', M.left + 44, y + 4);
  doc.setFontSize(8.5);
  doc.text('Postcode', M.left + 140, y + 9);
  doc.setFontSize(10);
  doc.text(String(report.postcode || ''), M.left + 155, y + 9);
  if (!report.statusLine) return y + 14;
  doc.setFont('helvetica', 'bold').setFontSize(8);
  const status = doc.splitTextToSize(report.statusLine, CONTENT_W);
  doc.text(status, M.left, y + 15);
  doc.setFont('helvetica', 'normal');
  return y + 14 + status.length * 3.6;
}

// ---------- the big table ----------

function buildRows(report, photoIndex) {
  const body = [];
  const refsFor = (photos) => (photos || []).map((p) => photoIndex.get(p)).filter(Boolean);
  const refText = (refs) => (refs.length ? `Photo${refs.length > 1 ? 's' : ''} ${refs.join(', ')}` : '');
  // The landlord's words and photo numbers, then the tenant's under their own label.
  const commentCell = (s) => {
    const mine = refsFor(s.photos);
    const theirs = refsFor(s.tenantPhotos);
    const tenant = [s.tenantComment, refText(theirs)].filter(Boolean).join('\n');
    const text = [s.comment, refText(mine), tenant && `Tenant: ${tenant}`].filter(Boolean).join('\n');
    return { content: text, _photoRefs: [...mine, ...theirs] };
  };

  for (const section of report.sections) {
    body.push([
      { content: section.name, styles: { fontStyle: 'bold', fillColor: GREY, fontSize: 7.5 } },
      ...['L', 'T', 'COMMENTS', 'L', 'T', 'COMMENTS'].map((c) => ({
        content: c, styles: { fontStyle: 'bold', fillColor: GREY, halign: 'center', fontSize: 7 },
      })),
    ]);
    for (const item of section.items) {
      const row = [{ content: item.name, styles: { fontSize: 6.5 } }];
      for (const side of SIDES) {
        const s = item[side] || {};
        row.push(
          { content: codes(s.l), styles: { halign: 'center', fontStyle: 'bold' } },
          { content: codes(s.t), styles: { halign: 'center', fontStyle: 'bold', textColor: [160, 0, 0] } },
          commentCell(s),
        );
      }
      body.push(row);
    }
    const fc = section.furtherComments || {};
    body.push([
      { content: 'FURTHER COMMENTS', styles: { fontStyle: 'bold', fontSize: 7 } },
      ...SIDES.map((side) => {
        // A plain string, or the same shape as an item's cell when there are photos or tenant comments.
        const v = fc[side];
        const cell = commentCell(v && typeof v === 'object' ? v : { comment: v });
        return { ...cell, colSpan: 3, styles: { minCellHeight: 7 } };
      }),
    ]);
  }
  return body;
}

function drawTable(doc, report, startY, photoIndex, photoLinks) {
  const date = (side) => formatDate(report[side]?.date) || '....../....../......';
  const head = [[
    { content: 'L = Landlord or Agent\nT = Tenant', styles: { halign: 'left', fontSize: 7 } },
    { content: `COMMENCEMENT     Date: ${date('commencement')}`, colSpan: 3 },
    { content: `TERMINATION     Date: ${date('termination')}`, colSpan: 3 },
  ]];

  autoTable(doc, {
    startY,
    head,
    body: buildRows(report, photoIndex),
    showHead: 'everyPage',
    theme: 'grid',
    margin: { left: M.left, right: M.right, top: M.top, bottom: M.bottom },
    tableWidth: CONTENT_W,
    rowPageBreak: 'avoid',
    styles: {
      font: 'helvetica', fontSize: 7, cellPadding: { top: 0.9, bottom: 0.9, left: 1, right: 1 },
      lineColor: LINE, lineWidth: 0.15, textColor: 0, valign: 'middle', minCellHeight: 4.6,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [255, 255, 255], textColor: 0, fontStyle: 'bold', halign: 'center', fontSize: 8,
      lineColor: LINE, lineWidth: 0.15,
    },
    columnStyles: {
      0: { cellWidth: COL.item }, 1: { cellWidth: COL.l }, 2: { cellWidth: COL.t }, 3: { cellWidth: COL.comment },
      4: { cellWidth: COL.l }, 5: { cellWidth: COL.t }, 6: { cellWidth: COL.comment },
    },
    didDrawCell: (data) => {
      const refs = data.cell.raw && data.cell.raw._photoRefs;
      if (data.section === 'body' && refs && refs.length) {
        // Remember where the cell is so the photo numbers can link to the appendix.
        photoLinks.push({ page: doc.getCurrentPageInfo().pageNumber, x: data.cell.x, y: data.cell.y,
          w: data.cell.width, h: data.cell.height, photo: refs[0] });
      }
    },
  });
  return doc.lastAutoTable.finalY;
}

// ---------- final block: water, keys, manuals, brochure, signatures ----------

const FOOTER_BLOCK_H = 92;

function checkbox(doc, x, y, checked, text) {
  doc.setDrawColor(0).setLineWidth(0.3);
  doc.roundedRect(x, y, 5.5, 5.5, 0.8, 0.8);
  if (text != null && text !== '') {
    doc.setFont('helvetica', 'bold').setFontSize(9);
    doc.text(String(text), x + 2.75, y + 4, { align: 'center' });
  } else if (checked) {
    doc.setLineWidth(0.6);
    doc.line(x + 1.2, y + 2.9, x + 2.4, y + 4.3);
    doc.line(x + 2.4, y + 4.3, x + 4.4, y + 1.2);
  }
  doc.setFont('helvetica', 'normal');
}

async function drawSignatureLine(doc, y, label, sig, imgOpts) {
  const x0 = M.left + 3;
  doc.setFontSize(8.5).setFont('helvetica', 'normal');
  doc.text(label, x0, y);
  const lineX = M.left + 64;
  const lineW = 70;
  doc.setLineDashPattern([0.4, 0.6], 0).setLineWidth(0.2);
  doc.line(lineX, y + 0.8, lineX + lineW, y + 0.8);
  doc.line(M.left + 155, y + 0.8, M.left + 180, y + 0.8);
  doc.setLineDashPattern([], 0);
  doc.text('Dated:', M.left + 143, y);
  if (sig?.date) doc.text(formatDate(sig.date), M.left + 156, y - 0.3);
  if (sig?.image) {
    try {
      const img = await prepareImage(doc, sig.image, { ...imgOpts, keepPng: true, maxPx: 600 });
      const f = fit(img.w, img.h, 42, 9);
      doc.addImage(img.data, img.format, lineX + 2, y - f.h + 0.4, f.w, f.h);
    } catch (e) { /* unreadable signature image: leave the line blank */ }
  }
  if (sig?.name) {
    doc.setFontSize(6.5).setTextColor(90);
    doc.text(sig.name, lineX + lineW, y + 3.4, { align: 'right' });
    doc.setTextColor(0);
  }
}

async function drawFinalBlock(doc, report, startY, imgOpts) {
  let y = startY + 5;
  if (y + FOOTER_BLOCK_H > PAGE_H - M.bottom) {
    doc.addPage();
    y = M.top + 2;
  }
  const c = report.commencement || {};
  const t = report.termination || {};
  const a = num(c.waterReadingKL);
  const b = num(t.waterReadingKL);
  const total = a != null && b != null ? String(Math.round((b - a) * 1000) / 1000) : '';

  // Water readings (left)
  doc.setFont('helvetica', 'normal').setFontSize(9);
  doc.text('WATER READING', M.left + 2, y + 1);
  const water = [
    ['AT COMMENCEMENT:', c.waterReadingKL, false],
    ['AT TERMINATION:', t.waterReadingKL, false],
    ['TOTAL CONSUMPTION', total, true],
  ];
  water.forEach(([label, val, bold], i) => {
    const ly = y + 8 + i * 7;
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, M.left + 2, ly);
    doc.setLineDashPattern([0.4, 0.6], 0).setLineWidth(0.2);
    doc.line(M.left + 40, ly + 0.8, M.left + 76, ly + 0.8);
    doc.setLineDashPattern([], 0);
    doc.setFont('helvetica', 'bold');
    if (val !== '' && val != null) doc.text(String(val), M.left + 74, ly, { align: 'right' });
    doc.text('KL', M.left + 77, ly);
  });

  // Manuals / keys / brochure (right)
  doc.setFont('helvetica', 'normal').setFontSize(8.5);
  const rx = M.left + 92;
  const rows = [
    ['Manuals or written or oral instructions for the operation of domestic appliances have been provided to the tenant', !!c.manualsProvided, null],
    ['No of keys provided to the tenant at the commencement of the tenancy', false, c.keysProvided],
    ['An information brochure has been provided to the tenant', !!c.brochureProvided, null],
  ];
  let ry = y - 1;
  rows.forEach(([label, checked, text]) => {
    const lines = doc.splitTextToSize(label, 80);
    doc.text(lines, rx, ry + 3, { lineHeightFactor: 1.2 });
    checkbox(doc, M.left + CONTENT_W - 6, ry + 0.5, checked, text);
    ry += Math.max(7, lines.length * 3.6 + 1.5);
  });

  // Signature boxes
  y += 31;
  for (const side of SIDES) {
    const s = report[side] || {};
    doc.setDrawColor(0).setLineWidth(0.3);
    doc.rect(M.left + 1, y, CONTENT_W - 2, 25);
    doc.setFontSize(8.5).setFont('helvetica', 'normal');
    const pre = 'I have noted the condition of the premises at the ';
    doc.text(pre, M.left + 3, y + 4.5);
    const w = doc.getTextWidth(pre);
    doc.setFont('helvetica', 'bold').text(side, M.left + 3 + w, y + 4.5);
    const wb = doc.getTextWidth(side);
    doc.setFont('helvetica', 'normal').text(' of the tenancy:', M.left + 3 + w + wb, y + 4.5);
    await drawSignatureLine(doc, y + 13, 'LANDLORD/S OR AGENT\u2019S SIGNATURE:', s.landlordSignature, imgOpts);
    await drawSignatureLine(doc, y + 21.5, 'TENANT/S SIGNATURE', s.tenantSignature, imgOpts);
    y += 28;
  }
  return y;
}

// ---------- photo appendix ----------

function collectPhotos(report) {
  const list = [];
  const index = new Map();
  const add = (cell, section, item, side) => {
    for (const [photos, by] of [[cell?.photos, 'Landlord'], [cell?.tenantPhotos, 'Tenant']]) {
      for (const photo of photos || []) {
        const n = list.length + 1;
        list.push({ n, photo, section, item, side, by: report.showPhotoOwner ? by : '' });
        index.set(photo, n);
      }
    }
  };
  for (const section of report.sections) {
    for (const item of section.items) for (const side of SIDES) add(item[side], section.name, item.name, side);
    for (const side of SIDES) add(section.furtherComments?.[side], section.name, 'Further comments', side);
  }
  return { list, index };
}

async function drawAppendix(doc, photos, imgOpts, onProgress) {
  const pages = new Map(); // photo number -> page
  if (!photos.length) return pages;
  const cols = 2;
  const rows = 3;
  const gap = 6;
  const cellW = (CONTENT_W - gap) / cols;
  const titleH = 12;
  const cellH = (PAGE_H - M.top - M.bottom - titleH - gap * (rows - 1)) / rows;
  const captionH = 13;
  const imgH = cellH - captionH;

  for (let i = 0; i < photos.length; i++) {
    const slot = i % (cols * rows);
    if (slot === 0) {
      doc.addPage();
      doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(...ACCENT);
      doc.text(i === 0 ? 'Photo appendix' : 'Photo appendix (cont)', M.left, M.top + 6);
      doc.setTextColor(0);
    }
    const p = photos[i];
    const x = M.left + (slot % cols) * (cellW + gap);
    const y = M.top + titleH + Math.floor(slot / cols) * (cellH + gap);
    pages.set(p.n, doc.getCurrentPageInfo().pageNumber);

    doc.setDrawColor(200).setLineWidth(0.2);
    doc.rect(x, y, cellW, imgH);
    try {
      const img = await prepareImage(doc, p.photo.src, imgOpts);
      const f = fit(img.w, img.h, cellW - 2, imgH - 2);
      doc.addImage(img.data, img.format, x + (cellW - f.w) / 2, y + (imgH - f.h) / 2, f.w, f.h,
        undefined, 'FAST');
    } catch (e) {
      doc.setFontSize(8).setTextColor(150).text('Image could not be read', x + cellW / 2, y + imgH / 2, { align: 'center' });
      doc.setTextColor(0);
    }

    doc.setFont('helvetica', 'bold').setFontSize(8.5);
    doc.text(`Photo ${p.n}`, x, y + imgH + 4);
    doc.setFont('helvetica', 'normal').setFontSize(7.5);
    const where = `${p.section} \u203A ${p.item} \u00B7 ${SIDE_LABEL[p.side]}${p.by ? ` \u00B7 ${p.by}` : ''}`;
    doc.text(doc.splitTextToSize(where, cellW - 18)[0], x + 15, y + imgH + 4);
    const meta = [p.photo.caption, p.photo.takenAt ? formatTimestamp(p.photo.takenAt) : '']
      .filter(Boolean).join(' \u00B7 ');
    if (meta) {
      doc.setTextColor(70);
      doc.text(doc.splitTextToSize(meta, cellW).slice(0, 2), x, y + imgH + 8);
      doc.setTextColor(0);
    }
    if (onProgress) onProgress(i + 1, photos.length);
  }
  return pages;
}

function formatTimestamp(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ---------- page footers ----------

function drawPageFooters(doc, report, generatedAt) {
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(110);
    const left = [report.address, report.postcode].filter(Boolean).join(' ');
    if (left) doc.text(doc.splitTextToSize(left, 70)[0], M.left, PAGE_H - 8);
    doc.text(`Page ${i} of ${total}`, PAGE_W / 2, PAGE_H - 8, { align: 'center' });
    doc.text(`Generated ${formatTimestamp(generatedAt)}`, PAGE_W - M.right, PAGE_H - 8, { align: 'right' });
    doc.setTextColor(0);
  }
}

// ---------- public API ----------

/**
 * Build the PDF.
 * @param {object} report  see blankReport() in sa-template.js
 * @param {object} [opts]
 * @param {Date}   [opts.generatedAt]
 * @param {number} [opts.photoMaxPx=1600]  longest side of photos in the PDF
 * @param {number} [opts.photoQuality=0.82] JPEG quality for photos
 * @param {(done:number,total:number)=>void} [opts.onProgress] called as photos are added
 * @param {'blob'|'arraybuffer'|'doc'} [opts.output='blob']
 */
export async function buildInspectionPdf(report, opts = {}) {
  const generatedAt = opts.generatedAt || new Date();
  const imgOpts = { maxPx: opts.photoMaxPx || 1600, quality: opts.photoQuality || 0.82 };
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
  doc.setProperties({
    title: `Inspection Sheet${report.address ? ` - ${report.address}` : ''}`,
    subject: 'Residential tenancy inspection sheet (South Australia)',
    creator: 'Inspection App',
  });

  const { list: photos, index: photoIndex } = collectPhotos(report);
  const photoLinks = [];

  const y0 = drawIntro(doc, report);
  const tableEnd = drawTable(doc, report, y0, photoIndex, photoLinks);
  await drawFinalBlock(doc, report, tableEnd, imgOpts);
  const photoPages = await drawAppendix(doc, photos, imgOpts, opts.onProgress);

  // Make each comment cell with photos jump to its first photo in the appendix.
  for (const l of photoLinks) {
    const pageNumber = photoPages.get(l.photo);
    if (!pageNumber) continue;
    doc.setPage(l.page);
    doc.link(l.x, l.y, l.w, l.h, { pageNumber });
  }

  drawPageFooters(doc, report, generatedAt);

  if (opts.output === 'doc') return doc;
  if (opts.output === 'arraybuffer') return doc.output('arraybuffer');
  return doc.output('blob');
}

/** Suggested file name, e.g. "Inspection 12 Smith St 5000 2026-12-18.pdf". */
export function pdfFileName(report, date = new Date()) {
  const addr = [report.address, report.postcode].filter(Boolean).join(' ').replace(/[\\/:*?"<>|]+/g, ' ').trim();
  return `Inspection${addr ? ` ${addr}` : ''} ${date.toISOString().slice(0, 10)}.pdf`.replace(/\s+/g, ' ');
}

/** Browser helper: build and download. */
export async function downloadInspectionPdf(report, opts = {}) {
  const blob = await buildInspectionPdf(report, opts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = pdfFileName(report);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return blob;
}
