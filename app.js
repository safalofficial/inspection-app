(function () {
  'use strict';

  const CODES = [
    ['C', 'Clean'], ['D', 'Dirty'], ['F', 'Fair'], ['G', 'Good'],
    ['B', 'Broken/Damaged'], ['S', 'Scratched/Marked'], ['N', 'Not working'],
  ];
  const PHASES = { in: 'Move-in', out: 'Move-out' };
  const PHASE_LONG = { in: 'Commencement (move-in)', out: 'Termination (move-out)' };
  const ROOM_PRESETS = ['Kitchen', 'Bathroom', 'Toilet', 'Laundry', 'Bedroom 1', 'Ensuite', 'Lounge Room', 'Other Room 1', 'Exterior', 'Garage/Carport', 'Shed', 'General'];

  const app = document.getElementById('app');
  const state = { report: null };
  const photoUrls = new Map();

  // ---------- helpers ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNote = item => item.kind === 'note';
  const fmtDate = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-AU') : '';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function makeItem(name) {
    return { id: uid(), name, kind: /^further comments$/i.test(name) ? 'note' : 'item' };
  }
  function makeSection(name, items) {
    return { id: uid(), name, items: items.map(makeItem) };
  }
  function presetItems(name) {
    const base = name.replace(/\s*\d+$/, '').trim().toLowerCase();
    const found = window.DEFAULT_TEMPLATE.find(s => s.name.toLowerCase() === name.toLowerCase())
      || window.DEFAULT_TEMPLATE.find(s => s.name.replace(/\s*\d+$/, '').trim().toLowerCase() === base);
    return found ? found.items.slice() : ['Floor/Covering', 'Walls/Doors', 'Windows/Screens', 'Ceiling/Light Fittings', 'Powerpoints/Switches', 'Other', 'Further Comments'];
  }

  function newReport() {
    return {
      id: uid(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      address: '',
      postcode: '',
      phase: 'in',
      sections: window.DEFAULT_TEMPLATE.map(s => makeSection(s.name, s.items)),
      phases: { in: { date: '', entries: {} }, out: { date: '', entries: {} } },
      footer: { waterIn: '', waterOut: '', keys: '', manuals: false, brochure: false, sign: {} },
    };
  }

  function entry(report, phase, itemId, create) {
    const entries = report.phases[phase].entries;
    if (!entries[itemId] && create) entries[itemId] = { l: [], t: [], comment: '', photos: [] };
    return entries[itemId] || { l: [], t: [], comment: '', photos: [] };
  }
  function isDone(report, phase, item) {
    const e = report.phases[phase].entries[item.id];
    if (!e) return false;
    return isNote(item) ? !!e.comment.trim() : e.l.length > 0;
  }
  function flatItems(report) {
    const out = [];
    report.sections.forEach(s => s.items.forEach(i => out.push({ section: s, item: i })));
    return out;
  }
  function progress(report, phase, section) {
    const items = section.items.filter(i => !isNote(i));
    return { done: items.filter(i => isDone(report, phase, i)).length, total: items.length };
  }

  // ---------- saving ----------
  let saveTimer = null;
  function save() {
    if (!state.report) return;
    state.report.updatedAt = Date.now();
    setSaveStatus('Saving…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 250);
  }
  async function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (!state.report) return;
    await DB.putReport(state.report);
    setSaveStatus('Saved');
  }
  function setSaveStatus(text) {
    const el = $('#save-status');
    if (el) el.textContent = text;
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);

  // ---------- photos ----------
  function compressImage(file, max = 1600, quality = 0.8) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(b => resolve(b || file), 'image/jpeg', quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }
  async function photoUrl(id) {
    if (photoUrls.has(id)) return photoUrls.get(id);
    const p = await DB.getPhoto(id);
    if (!p) return '';
    const u = URL.createObjectURL(p.blob);
    photoUrls.set(id, u);
    return u;
  }
  function hydratePhotos(root = app) {
    $$('img[data-photo]', root).forEach(async img => {
      img.src = await photoUrl(img.dataset.photo);
    });
  }
  function blobToDataUrl(blob) {
    return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  }
  async function dataUrlToBlob(u) { return (await fetch(u)).blob(); }

  function openViewer(photoId, onDelete) {
    const ov = document.createElement('div');
    ov.className = 'viewer';
    ov.innerHTML = `<img data-photo="${esc(photoId)}" alt="Photo">
      <div class="viewer-bar">
        ${onDelete ? '<button class="btn danger" data-act="del">Delete photo</button>' : ''}
        <button class="btn" data-act="close">Close</button>
      </div>`;
    document.body.appendChild(ov);
    hydratePhotos(ov);
    ov.addEventListener('click', e => {
      const act = e.target.dataset.act;
      if (act === 'del') {
        if (!confirm('Delete this photo?')) return;
        onDelete();
        ov.remove();
      } else if (act === 'close' || e.target === ov) ov.remove();
    });
  }

  // ---------- live camera ----------
  // Opens the device camera inside the app (works on laptops and phones). Falls back to the
  // system picker if the browser has no camera API or permission is refused.
  async function openCamera(onPhotos, fallback) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fallback();
    let facing = 'environment';
    let stream = null;
    const ov = document.createElement('div');
    ov.className = 'camera';
    ov.innerHTML = `<video playsinline autoplay muted></video>
      <div class="camera-msg" hidden></div>
      <div class="camera-bar">
        <button type="button" class="btn" data-act="close">Done</button>
        <button type="button" class="shutter" data-act="snap" aria-label="Take photo"></button>
        <button type="button" class="btn" data-act="flip" aria-label="Switch camera">⟲</button>
      </div>
      <div class="camera-count" hidden></div>`;
    document.body.appendChild(ov);
    const video = $('video', ov), count = $('.camera-count', ov), msg = $('.camera-msg', ov);
    let taken = 0;
    const stop = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; };
    const start = async () => {
      stop();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } } });
        video.srcObject = stream;
        msg.hidden = true;
      } catch (err) {
        if (!taken) { ov.remove(); fallback(); return; }
        msg.hidden = false;
        msg.textContent = 'Could not open the camera: ' + err.message;
      }
    };
    const close = () => { stop(); ov.remove(); };
    ov.addEventListener('click', async e => {
      const act = e.target.closest('[data-act]') && e.target.closest('[data-act]').dataset.act;
      if (act === 'close') close();
      else if (act === 'flip') { facing = facing === 'environment' ? 'user' : 'environment'; start(); }
      else if (act === 'snap' && video.videoWidth) {
        const c = document.createElement('canvas');
        c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0);
        ov.classList.add('flash'); setTimeout(() => ov.classList.remove('flash'), 150);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
        taken++;
        count.hidden = false;
        count.textContent = `${taken} photo${taken > 1 ? 's' : ''} added`;
        onPhotos([blob]);
      }
    });
    window.addEventListener('hashchange', close, { once: true });
    await start();
  }

  // ---------- router ----------
  async function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    window.scrollTo(0, 0);
    if (parts[0] !== 'r') { await flush(); state.report = null; return renderHome(); }
    const id = parts[1];
    if (!state.report || state.report.id !== id) {
      await flush();
      state.report = await DB.getReport(id);
      if (!state.report) { location.hash = '#/'; return; }
    }
    const view = parts[2] || '';
    if (view === 'i') return renderItem(parts[3]);
    if (view === 'edit') return renderEdit();
    if (view === 'footer') return renderFooter();
    if (view === 'print') return renderPrint();
    return renderOverview();
  }
  window.addEventListener('hashchange', route);

  function topbar(title, back, extra = '') {
    return `<header class="topbar">
      ${back ? `<a class="back" href="${back}" aria-label="Back">‹</a>` : '<span class="logo">🏠</span>'}
      <h1>${esc(title)}</h1>
      <span id="save-status" class="save-status">${state.report ? 'Saved' : ''}</span>
      ${extra}
    </header>`;
  }

  // ---------- home ----------
  async function renderHome() {
    const reports = (await DB.allReports()).sort((a, b) => b.updatedAt - a.updatedAt);
    app.innerHTML = `${topbar('Inspection reports')}
      <main class="page">
        <button class="btn primary big" id="new-report">+ New inspection report</button>
        ${reports.length ? '' : '<p class="muted center">No reports yet. Everything you enter is saved on this device as you go, and works offline.</p>'}
        <ul class="report-list">
          ${reports.map(r => {
            const all = flatItems(r).filter(x => !isNote(x.item));
            const din = all.filter(x => isDone(r, 'in', x.item)).length;
            const dout = all.filter(x => isDone(r, 'out', x.item)).length;
            return `<li class="card">
              <a href="#/r/${r.id}" class="report-link">
                <strong>${esc(r.address || 'Untitled property')}</strong> ${r.postcode ? `<span class="muted">${esc(r.postcode)}</span>` : ''}
                <span class="muted small">Move-in ${din}/${all.length} · Move-out ${dout}/${all.length} · edited ${new Date(r.updatedAt).toLocaleString('en-AU')}</span>
              </a>
              <div class="row-actions">
                <button class="btn small" data-export="${r.id}">Back up</button>
                <button class="btn small danger" data-delete="${r.id}">Delete</button>
              </div>
            </li>`;
          }).join('')}
        </ul>
        <label class="btn small ghost">Restore a backup file<input type="file" accept=".json,application/json" id="import" hidden></label>
      </main>`;

    $('#new-report').onclick = async () => {
      const r = newReport();
      await DB.putReport(r);
      location.hash = `#/r/${r.id}`;
    };
    $$('[data-delete]').forEach(b => b.onclick = async () => {
      if (!confirm('Delete this report and all its photos? This cannot be undone.')) return;
      await DB.deleteReport(b.dataset.delete);
      renderHome();
    });
    $$('[data-export]').forEach(b => b.onclick = () => exportReport(b.dataset.export));
    $('#import').onchange = e => importReport(e.target.files[0]);
  }

  async function exportReport(id) {
    const r = await DB.getReport(id);
    const photos = {};
    for (const phase of ['in', 'out']) {
      for (const e of Object.values(r.phases[phase].entries)) {
        for (const pid of e.photos) {
          const p = await DB.getPhoto(pid);
          if (p) photos[pid] = await blobToDataUrl(p.blob);
        }
      }
    }
    const blob = new Blob([JSON.stringify({ app: 'inspection-app', version: 1, report: r, photos })], { type: 'application/json' });
    download(blob, `inspection-${(r.address || 'report').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.json`);
  }
  async function importReport(file) {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data.report || !data.report.sections) throw new Error('Not a backup file');
      const r = data.report;
      const existing = await DB.getReport(r.id);
      if (existing && !confirm('This report already exists on this device. Replace it with the backup?')) return;
      for (const [pid, url] of Object.entries(data.photos || {})) {
        await DB.putPhoto({ id: pid, reportId: r.id, blob: await dataUrlToBlob(url), createdAt: Date.now() });
      }
      await DB.putReport(r);
      renderHome();
    } catch (err) {
      alert('Could not restore that file: ' + err.message);
    }
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- report overview ----------
  function phaseToggle(r) {
    return `<div class="segmented" role="tablist">
      ${Object.entries(PHASES).map(([k, v]) => `<button role="tab" class="${r.phase === k ? 'on' : ''}" data-phase="${k}">${v}</button>`).join('')}
    </div>`;
  }
  function bindPhaseToggle(rerender) {
    $$('[data-phase]').forEach(b => b.onclick = () => {
      state.report.phase = b.dataset.phase;
      save();
      rerender();
    });
  }

  function renderOverview() {
    const r = state.report;
    const phase = r.phase;
    app.innerHTML = `${topbar(r.address || 'New report', '#/')}
      <main class="page">
        <section class="card form">
          <label>Address of rental premises<input id="f-address" value="${esc(r.address)}" placeholder="Street, suburb" autocomplete="street-address"></label>
          <div class="grid2">
            <label>Postcode<input id="f-postcode" value="${esc(r.postcode)}" inputmode="numeric" maxlength="4"></label>
            <label>${phase === 'in' ? 'Commencement' : 'Termination'} date<input type="date" id="f-date" value="${esc(r.phases[phase].date)}"></label>
          </div>
        </section>
        ${phaseToggle(r)}
        <p class="muted small center">${phase === 'out' ? 'Move-in results are shown beside each item for comparison.' : 'Tap an item to record its condition, comments and photos.'}</p>
        ${r.sections.map(s => {
          const p = progress(r, phase, s);
          const first = s.items[0];
          return `<details class="card section">
            <summary>
              <span class="section-name">${esc(s.name)}</span>
              <span class="pill ${p.done === p.total && p.total ? 'complete' : ''}">${p.done}/${p.total}</span>
            </summary>
            <ul class="item-list">
              ${s.items.map(i => {
                const e = r.phases[phase].entries[i.id];
                const codes = e && e.l.length ? e.l.join(' ') : '';
                const nPhotos = e ? e.photos.length : 0;
                return `<li><a href="#/r/${r.id}/i/${i.id}">
                  <span class="dot ${isDone(r, phase, i) ? 'done' : ''}"></span>
                  <span class="item-name">${esc(i.name)}</span>
                  <span class="item-meta">${esc(codes)}${nPhotos ? ` · 📷${nPhotos}` : ''}${e && e.comment ? ' · 💬' : ''}</span>
                </a></li>`;
              }).join('')}
            </ul>
            ${first ? `<a class="btn small" href="#/r/${r.id}/i/${first.id}">Start ${esc(s.name)} →</a>` : ''}
          </details>`;
        }).join('')}
        <div class="actions">
          <a class="btn" href="#/r/${r.id}/edit">Edit rooms &amp; items</a>
          <a class="btn" href="#/r/${r.id}/footer">Water, keys &amp; signatures</a>
          <a class="btn" href="#/r/${r.id}/print">View / print report</a>
        </div>
      </main>`;

    $('#f-address').oninput = e => { r.address = e.target.value; save(); };
    $('#f-postcode').oninput = e => { r.postcode = e.target.value; save(); };
    $('#f-date').oninput = e => { r.phases[phase].date = e.target.value; save(); };
    bindPhaseToggle(renderOverview);
  }

  // ---------- item ----------
  function codeButtons(field, selected) {
    return `<div class="codes" data-field="${field}">
      ${CODES.map(([c, label]) => `<button type="button" class="code code-${c} ${selected.includes(c) ? 'on' : ''}" data-code="${c}" aria-pressed="${selected.includes(c)}"><b>${c}</b><small>${label}</small></button>`).join('')}
    </div>`;
  }
  function chips(codes) {
    return codes.length ? codes.map(c => `<span class="chip code-${c}" title="${esc((CODES.find(x => x[0] === c) || [])[1])}">${c}</span>`).join('') : '<span class="muted">—</span>';
  }
  function thumbs(ids, deletable) {
    return ids.map(id => `<button type="button" class="thumb" data-view="${esc(id)}" ${deletable ? 'data-deletable="1"' : ''}><img data-photo="${esc(id)}" alt="Photo"></button>`).join('');
  }

  function renderItem(itemId) {
    const r = state.report;
    const phase = r.phase;
    const list = flatItems(r);
    const idx = list.findIndex(x => x.item.id === itemId);
    if (idx < 0) { location.hash = `#/r/${r.id}`; return; }
    const { section, item } = list[idx];
    const posInSection = section.items.indexOf(item) + 1;
    const prev = list[idx - 1], next = list[idx + 1];
    const e = entry(r, phase, item.id, false);
    const moveIn = phase === 'out' ? r.phases.in.entries[item.id] : null;
    const note = isNote(item);

    app.innerHTML = `${topbar(section.name, `#/r/${r.id}`, `<span class="counter">${posInSection}/${section.items.length}</span>`)}
      <main class="page item-page">
        <div class="item-head">
          <h2>${esc(item.name)}</h2>
          ${phaseToggle(r)}
        </div>

        ${phase === 'out' ? `<section class="card compare">
          <h3>At move-in${r.phases.in.date ? ` (${fmtDate(r.phases.in.date)})` : ''}</h3>
          ${moveIn ? `
            ${note ? '' : `<div class="compare-row"><span>L</span>${chips(moveIn.l)}<span>T</span>${chips(moveIn.t)}</div>`}
            ${moveIn.comment ? `<p class="compare-comment">${esc(moveIn.comment)}</p>` : ''}
            ${moveIn.photos.length ? `<div class="thumbs">${thumbs(moveIn.photos, false)}</div>` : ''}
            ${!note && moveIn.l.length ? '<button class="btn small" id="copy-in">Same as move-in</button>' : ''}
          ` : '<p class="muted">Nothing recorded at move-in.</p>'}
        </section>` : ''}

        ${note ? '' : `
        <section class="card">
          <h3>Condition, landlord or agent (L)</h3>
          <p class="muted small">Pick all that apply.</p>
          ${codeButtons('l', e.l)}
        </section>
        <details class="card" ${e.t.length ? 'open' : ''}>
          <summary><h3>Tenant's assessment (T)</h3><span class="muted small">only if the tenant disagrees</span></summary>
          ${codeButtons('t', e.t)}
        </details>`}

        <section class="card">
          <h3>${note ? 'Further comments' : 'Comments'}</h3>
          <textarea id="comment" rows="${note ? 6 : 3}" placeholder="${note ? 'Anything else about this room' : 'e.g. small chip on left door'}">${esc(e.comment)}</textarea>
        </section>

        <section class="card">
          <h3>Photos</h3>
          <div class="thumbs" id="thumbs">${thumbs(e.photos, true)}</div>
          <div class="photo-buttons">
            <button type="button" class="btn primary" id="cam">📷 Take photo</button>
            <input type="file" accept="image/*" capture="environment" id="cam-fallback" hidden>
            <label class="btn">Add from library<input type="file" accept="image/*" multiple id="lib" hidden></label>
          </div>
        </section>
      </main>
      <nav class="bottom-nav">
        ${prev ? `<a class="btn" href="#/r/${r.id}/i/${prev.item.id}">‹ Prev</a>` : `<a class="btn" href="#/r/${r.id}">‹ Rooms</a>`}
        <span class="muted small">${idx + 1} of ${list.length}</span>
        ${next ? `<a class="btn primary" href="#/r/${r.id}/i/${next.item.id}">${next.section !== section ? `${esc(next.section.name)} ›` : 'Next ›'}</a>` : `<a class="btn primary" href="#/r/${r.id}/footer">Finish ›</a>`}
      </nav>`;

    hydratePhotos();

    $$('.codes').forEach(group => group.addEventListener('click', ev => {
      const b = ev.target.closest('[data-code]');
      if (!b) return;
      const en = entry(r, phase, item.id, true);
      const arr = en[group.dataset.field];
      const c = b.dataset.code;
      const i = arr.indexOf(c);
      if (i >= 0) arr.splice(i, 1); else arr.push(c);
      arr.sort((a, z) => CODES.findIndex(x => x[0] === a) - CODES.findIndex(x => x[0] === z));
      b.classList.toggle('on', i < 0);
      b.setAttribute('aria-pressed', String(i < 0));
      save();
    }));

    $('#comment').oninput = ev => { entry(r, phase, item.id, true).comment = ev.target.value; save(); };

    const copy = $('#copy-in');
    if (copy) copy.onclick = () => {
      const en = entry(r, phase, item.id, true);
      en.l = moveIn.l.slice();
      save();
      renderItem(itemId);
    };

    const addFiles = async files => {
      const en = entry(r, phase, item.id, true);
      for (const f of files) {
        const blob = await compressImage(f);
        const id = uid();
        await DB.putPhoto({ id, reportId: r.id, itemId: item.id, phase, blob, createdAt: Date.now() });
        en.photos.push(id);
      }
      await flush();
      $('#thumbs').innerHTML = thumbs(en.photos, true);
      hydratePhotos($('#thumbs'));
    };
    $('#cam').onclick = () => openCamera(addFiles, () => $('#cam-fallback').click());
    $('#cam-fallback').onchange = ev => { addFiles(Array.from(ev.target.files)); ev.target.value = ''; };
    $('#lib').onchange = ev => { addFiles(Array.from(ev.target.files)); ev.target.value = ''; };

    app.addEventListener('click', onThumbClick);
    function onThumbClick(ev) {
      const t = ev.target.closest('[data-view]');
      if (!t || !app.contains(t)) return;
      const id = t.dataset.view;
      openViewer(id, t.dataset.deletable ? async () => {
        const en = entry(r, phase, item.id, true);
        en.photos = en.photos.filter(p => p !== id);
        await DB.deletePhoto(id);
        await flush();
        t.remove();
      } : null);
    }
    window.addEventListener('hashchange', () => app.removeEventListener('click', onThumbClick), { once: true });
    bindPhaseToggle(() => renderItem(itemId));
  }

  // ---------- edit rooms ----------
  function renderEdit() {
    const r = state.report;
    const used = id => ['in', 'out'].some(p => {
      const e = r.phases[p].entries[id];
      return e && (e.l.length || e.t.length || e.comment || e.photos.length);
    });
    app.innerHTML = `${topbar('Edit rooms & items', `#/r/${r.id}`)}
      <main class="page edit-page">
        <p class="muted small">Rename, reorder, duplicate or remove rooms, and add items. Changes apply to this report only.</p>
        ${r.sections.map((s, si) => `<section class="card" data-sec="${s.id}">
          <div class="edit-row">
            <input class="sec-name" value="${esc(s.name)}" aria-label="Room name">
            <button class="icon" data-act="up" ${si === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button class="icon" data-act="down" ${si === r.sections.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          </div>
          <details>
            <summary class="muted small">${s.items.length} items</summary>
            <ul class="edit-items">
              ${s.items.map((i, ii) => `<li data-item="${i.id}">
                <input class="item-name-input" value="${esc(i.name)}" aria-label="Item name">
                <button class="icon" data-act="item-up" ${ii === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                <button class="icon danger" data-act="item-del" aria-label="Remove item">✕</button>
              </li>`).join('')}
            </ul>
            <form class="add-item"><input placeholder="New item, e.g. Ceiling fan" required><button class="btn small">Add item</button></form>
          </details>
          <div class="row-actions">
            <button class="btn small" data-act="dup">Duplicate room</button>
            <button class="btn small danger" data-act="del">Remove room</button>
          </div>
        </section>`).join('')}
        <section class="card">
          <h3>Add a room</h3>
          <form id="add-room" class="add-item">
            <input list="room-presets" id="room-name" placeholder="e.g. Bedroom 4" required>
            <datalist id="room-presets">${ROOM_PRESETS.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
            <button class="btn small primary">Add room</button>
          </form>
          <p class="muted small">Rooms named like a form room (Bedroom, Bathroom…) start with that room's standard items.</p>
        </section>
      </main>`;

    $$('[data-sec]').forEach(card => {
      const s = r.sections.find(x => x.id === card.dataset.sec);
      $('.sec-name', card).oninput = e => { s.name = e.target.value; save(); };
      $$('.item-name-input', card).forEach(inp => {
        const it = s.items.find(x => x.id === inp.closest('[data-item]').dataset.item);
        inp.oninput = e => { it.name = e.target.value; save(); };
      });
      $('.add-item', card).onsubmit = e => {
        e.preventDefault();
        const name = e.target.querySelector('input').value.trim();
        if (!name) return;
        const at = s.items.findIndex(isNote);
        const item = { id: uid(), name, kind: 'item' };
        if (at >= 0) s.items.splice(at, 0, item); else s.items.push(item);
        save(); renderEdit();
        const d = $(`[data-sec="${s.id}"] details`); if (d) d.open = true;
      };
      card.addEventListener('click', e => {
        const act = e.target.dataset.act;
        if (!act) return;
        const si = r.sections.indexOf(s);
        const li = e.target.closest('[data-item]');
        const ii = li ? s.items.findIndex(x => x.id === li.dataset.item) : -1;
        if (act === 'up' && si > 0) { r.sections.splice(si - 1, 0, r.sections.splice(si, 1)[0]); }
        else if (act === 'down' && si < r.sections.length - 1) { r.sections.splice(si + 1, 0, r.sections.splice(si, 1)[0]); }
        else if (act === 'dup') {
          const copy = { id: uid(), name: `${s.name} (copy)`, items: s.items.map(i => ({ id: uid(), name: i.name, kind: i.kind })) };
          r.sections.splice(si + 1, 0, copy);
        } else if (act === 'del') {
          const hasData = s.items.some(i => used(i.id));
          if (!confirm(`Remove ${s.name}?${hasData ? ' Its recorded conditions, comments and photos will no longer appear in the report.' : ''}`)) return;
          r.sections.splice(si, 1);
        } else if (act === 'item-up' && ii > 0) { s.items.splice(ii - 1, 0, s.items.splice(ii, 1)[0]); }
        else if (act === 'item-del' && ii >= 0) {
          if (used(s.items[ii].id) && !confirm(`Remove ${s.items[ii].name}? Its recorded details will no longer appear in the report.`)) return;
          s.items.splice(ii, 1);
        } else return;
        save();
        const openIds = $$('[data-sec] details').filter(d => d.open).map(d => d.closest('[data-sec]').dataset.sec);
        renderEdit();
        openIds.forEach(id => { const d = $(`[data-sec="${id}"] details`); if (d) d.open = true; });
      });
    });
    $('#add-room').onsubmit = e => {
      e.preventDefault();
      const name = $('#room-name').value.trim();
      if (!name) return;
      r.sections.push(makeSection(name, presetItems(name)));
      save(); renderEdit();
      window.scrollTo(0, document.body.scrollHeight);
    };
  }

  // ---------- footer: water, keys, signatures ----------
  const SIGNERS = [
    ['inLandlord', 'Landlord or agent', 'in'], ['inTenant', 'Tenant', 'in'],
    ['outLandlord', 'Landlord or agent', 'out'], ['outTenant', 'Tenant', 'out'],
  ];
  function renderFooter() {
    const r = state.report, f = r.footer;
    const total = (parseFloat(f.waterOut) - parseFloat(f.waterIn));
    app.innerHTML = `${topbar('Water, keys & signatures', `#/r/${r.id}`)}
      <main class="page">
        <section class="card form">
          <h3>Water reading (KL)</h3>
          <div class="grid3">
            <label>At commencement<input id="w-in" inputmode="decimal" value="${esc(f.waterIn)}"></label>
            <label>At termination<input id="w-out" inputmode="decimal" value="${esc(f.waterOut)}"></label>
            <label>Total consumption<input id="w-total" readonly value="${isFinite(total) ? total.toFixed(2).replace(/\.00$/, '') : ''}"></label>
          </div>
        </section>
        <section class="card form">
          <label class="check"><input type="checkbox" id="manuals" ${f.manuals ? 'checked' : ''}> Manuals or written or oral instructions for domestic appliances have been provided to the tenant</label>
          <label class="check"><input type="checkbox" id="brochure" ${f.brochure ? 'checked' : ''}> An information brochure has been provided to the tenant</label>
          <label>Number of keys provided at commencement<input id="keys" inputmode="numeric" value="${esc(f.keys)}"></label>
        </section>
        ${['in', 'out'].map(p => `<section class="card">
          <h3>${p === 'in' ? 'I have noted the condition of the premises at the commencement of the tenancy' : 'I have noted the condition of the premises at the termination of the tenancy'}</h3>
          ${SIGNERS.filter(s => s[2] === p).map(([key, label]) => {
            const sig = f.sign[key] || {};
            return `<div class="sign-block" data-sign="${key}">
              <div class="grid2">
                <label>${label} name<input class="sig-name" value="${esc(sig.name)}"></label>
                <label>Dated<input type="date" class="sig-date" value="${esc(sig.date)}"></label>
              </div>
              <canvas class="sig-pad" width="600" height="180" aria-label="${label} signature"></canvas>
              <button type="button" class="btn small sig-clear">Clear signature</button>
            </div>`;
          }).join('')}
        </section>`).join('')}
        <div class="actions"><a class="btn primary" href="#/r/${r.id}/print">View / print report</a></div>
      </main>`;

    const setTotal = () => {
      const t = parseFloat(f.waterOut) - parseFloat(f.waterIn);
      $('#w-total').value = isFinite(t) ? t.toFixed(2).replace(/\.00$/, '') : '';
    };
    $('#w-in').oninput = e => { f.waterIn = e.target.value; setTotal(); save(); };
    $('#w-out').oninput = e => { f.waterOut = e.target.value; setTotal(); save(); };
    $('#keys').oninput = e => { f.keys = e.target.value; save(); };
    $('#manuals').onchange = e => { f.manuals = e.target.checked; save(); };
    $('#brochure').onchange = e => { f.brochure = e.target.checked; save(); };

    $$('[data-sign]').forEach(block => {
      const key = block.dataset.sign;
      const sig = () => (f.sign[key] = f.sign[key] || {});
      $('.sig-name', block).oninput = e => { sig().name = e.target.value; save(); };
      $('.sig-date', block).oninput = e => { sig().date = e.target.value; save(); };
      const canvas = $('.sig-pad', block);
      setupSignature(canvas, f.sign[key] && f.sign[key].image, img => { sig().image = img; save(); });
      $('.sig-clear', block).onclick = () => {
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        sig().image = '';
        save();
      };
    });
  }
  function setupSignature(canvas, existing, onChange) {
    const ctx = canvas.getContext('2d');
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    if (existing) { const img = new Image(); img.onload = () => ctx.drawImage(img, 0, 0); img.src = existing; }
    let drawing = false;
    const pos = e => {
      const rect = canvas.getBoundingClientRect();
      return [(e.clientX - rect.left) * canvas.width / rect.width, (e.clientY - rect.top) * canvas.height / rect.height];
    };
    canvas.addEventListener('pointerdown', e => {
      drawing = true; canvas.setPointerCapture(e.pointerId);
      ctx.beginPath(); ctx.moveTo(...pos(e));
    });
    canvas.addEventListener('pointermove', e => {
      if (!drawing) return;
      ctx.lineTo(...pos(e)); ctx.stroke();
    });
    const end = () => { if (!drawing) return; drawing = false; onChange(canvas.toDataURL('image/png')); };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  // ---------- print / report view ----------
  function renderPrint() {
    const r = state.report, f = r.footer;
    const cell = (phase, item) => {
      const e = r.phases[phase].entries[item.id];
      if (!e) return '<td></td><td></td><td></td>';
      return `<td class="c">${e.l.join(' ')}</td><td class="c">${e.t.join(' ')}</td><td>${esc(e.comment)}${e.photos.length ? ` <span class="ph">[${e.photos.length} photo${e.photos.length > 1 ? 's' : ''}]</span>` : ''}</td>`;
    };
    const noteCell = (phase, item) => {
      const e = r.phases[phase].entries[item.id];
      return `<td colspan="3">${e ? esc(e.comment) : ''}</td>`;
    };
    const photoItems = [];
    r.sections.forEach(s => s.items.forEach(i => ['in', 'out'].forEach(p => {
      const e = r.phases[p].entries[i.id];
      if (e && e.photos.length) photoItems.push({ s, i, p, e });
    })));
    const sigCell = key => {
      const s = f.sign[key] || {};
      return `<td>${s.image ? `<img class="sig" src="${s.image}" alt="signature">` : ''}<div>${esc(s.name)}</div></td><td>${fmtDate(s.date)}</td>`;
    };
    const total = parseFloat(f.waterOut) - parseFloat(f.waterIn);

    app.innerHTML = `${topbar('Report', `#/r/${r.id}`, '<button class="btn small primary" id="pdf">Download PDF</button><button class="btn small" id="print">Print</button>')}
      <main class="print-page">
        <h1>Inspection Sheet</h1>
        <p class="legend">C = Clean · D = Dirty · F = Fair · G = Good · B = Broken/Damaged · S = Scratched/Marked · N = Not working. L = Landlord or Agent, T = Tenant.</p>
        <table class="meta"><tr><th>Address of rental premises</th><td>${esc(r.address)}</td><th>Postcode</th><td>${esc(r.postcode)}</td></tr>
          <tr><th>Commencement date</th><td>${fmtDate(r.phases.in.date)}</td><th>Termination date</th><td>${fmtDate(r.phases.out.date)}</td></tr></table>
        ${r.sections.map(s => `<table class="sheet">
          <colgroup><col style="width:20%"><col style="width:5%"><col style="width:5%"><col style="width:30%"><col style="width:5%"><col style="width:5%"><col style="width:30%"></colgroup>
          <thead><tr><th rowspan="2" class="room">${esc(s.name)}</th><th colspan="3">Commencement</th><th colspan="3">Termination</th></tr>
          <tr><th>L</th><th>T</th><th>Comments</th><th>L</th><th>T</th><th>Comments</th></tr></thead>
          <tbody>${s.items.map(i => `<tr><td class="item">${esc(i.name)}</td>${isNote(i) ? noteCell('in', i) + noteCell('out', i) : cell('in', i) + cell('out', i)}</tr>`).join('')}</tbody>
        </table>`).join('')}
        <table class="meta">
          <tr><th>Water reading at commencement</th><td>${esc(f.waterIn)} KL</td><th>Manuals/instructions provided</th><td>${f.manuals ? 'Yes' : 'No'}</td></tr>
          <tr><th>Water reading at termination</th><td>${esc(f.waterOut)} KL</td><th>Number of keys provided</th><td>${esc(f.keys)}</td></tr>
          <tr><th>Total consumption</th><td>${isFinite(total) ? total.toFixed(2).replace(/\.00$/, '') + ' KL' : ''}</td><th>Information brochure provided</th><td>${f.brochure ? 'Yes' : 'No'}</td></tr>
        </table>
        <table class="meta signs">
          <tr><th colspan="4">I have noted the condition of the premises at the commencement of the tenancy</th></tr>
          <tr><th>Landlord/s or agent</th>${sigCell('inLandlord')}</tr>
          <tr><th>Tenant/s</th>${sigCell('inTenant')}</tr>
          <tr><th colspan="4">I have noted the condition of the premises at the termination of the tenancy</th></tr>
          <tr><th>Landlord/s or agent</th>${sigCell('outLandlord')}</tr>
          <tr><th>Tenant/s</th>${sigCell('outTenant')}</tr>
        </table>
        ${photoItems.length ? `<h2 class="photos-title">Photos</h2>
          ${photoItems.map(({ s, i, p, e }) => `<div class="photo-group">
            <h3>${esc(s.name)} · ${esc(i.name)} · ${PHASE_LONG[p]}</h3>
            ${e.comment ? `<p>${esc(e.comment)}</p>` : ''}
            <div class="photo-grid">${e.photos.map(id => `<img data-photo="${esc(id)}" alt="">`).join('')}</div>
          </div>`).join('')}` : ''}
      </main>`;
    hydratePhotos();
    $('#print').onclick = () => window.print();
    $('#pdf').onclick = e => downloadPdf(e.currentTarget);
  }

  // ---------- PDF export (pdf-export.js) ----------
  async function toExportShape(r) {
    const f = r.footer;
    const photos = async ids => {
      const out = [];
      for (const id of ids) {
        const p = await DB.getPhoto(id);
        if (p) out.push({ id, src: p.blob, caption: '', takenAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined });
      }
      return out;
    };
    const cell = async (phase, item) => {
      const e = r.phases[phase].entries[item.id] || { l: [], t: [], comment: '', photos: [] };
      return { l: e.l.slice(), t: e.t.slice(), comment: e.comment, photos: await photos(e.photos) };
    };
    const sig = key => { const s = f.sign[key] || {}; return { name: s.name || '', image: s.image || '', date: s.date || '' }; };
    const sections = [];
    for (const s of r.sections) {
      const items = [];
      const furtherComments = { commencement: '', termination: '' };
      for (const i of s.items) {
        if (isNote(i)) {
          const a = r.phases.in.entries[i.id], b = r.phases.out.entries[i.id];
          furtherComments.commencement = [furtherComments.commencement, a && a.comment].filter(Boolean).join('\n');
          furtherComments.termination = [furtherComments.termination, b && b.comment].filter(Boolean).join('\n');
          continue;
        }
        items.push({ id: i.id, name: i.name, commencement: await cell('in', i), termination: await cell('out', i) });
      }
      sections.push({ id: s.id, name: s.name, items, furtherComments });
    }
    return {
      address: r.address, postcode: r.postcode,
      commencement: { date: r.phases.in.date, waterReadingKL: f.waterIn, keysProvided: f.keys, manualsProvided: !!f.manuals, brochureProvided: !!f.brochure, landlordSignature: sig('inLandlord'), tenantSignature: sig('inTenant') },
      termination: { date: r.phases.out.date, waterReadingKL: f.waterOut, landlordSignature: sig('outLandlord'), tenantSignature: sig('outTenant') },
      sections,
    };
  }
  async function downloadPdf(btn) {
    const label = btn.textContent;
    btn.disabled = true;
    try {
      await flush();
      const mod = await import('./pdf-export.js');
      const shape = await toExportShape(state.report);
      await mod.downloadInspectionPdf(shape, { onProgress: (d, t) => { btn.textContent = `Building PDF ${d}/${t}`; } });
    } catch (err) {
      alert('Could not build the PDF: ' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // ---------- start ----------
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  window.InspectionApp = { toExportShape, state, entry, flatItems, isNote, photoUrl, blobToDataUrl };
  route();
})();
