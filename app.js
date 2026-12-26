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
  // user: who is signed in. rec: the open report's sync record. report: the landlord's working copy.
  // phase: the inspection a tenant is looking at (the landlord's choice is stored in the report).
  const state = { user: null, rec: null, report: null, phase: null };
  const photoUrls = new Map();

  // ---------- helpers ----------
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const photoTime = id => parseInt(id.slice(0, 8), 36); // uid() starts with the time it was made
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isNote = item => item.kind === 'note';
  const today = () => new Date().toLocaleDateString('en-CA');
  const fmtDay = d => new Date(d).toLocaleDateString('en-AU');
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
  // Saved on the device straight away; sync.js then sends it to the server.
  let saveTimer = null;
  function save() {
    if (!state.rec) return;
    if (state.rec.side === 'landlord') {
      state.report.updatedAt = Date.now();
      state.rec.dirty = true;
    } else {
      Sync.response(state.rec, state.phase).dirty = true;
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 250);
    Sync.changed();
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (!saveTimer || !state.rec) return;
    saveTimer = null;
    await DB.putReport(state.rec);
  }
  function showStatus() {
    const el = $('#save-status');
    if (!el) return;
    el.textContent = Sync.status();
    const err = Sync.error();
    el.title = err ? err.message : '';
  }
  Sync.listeners.status = showStatus;
  Sync.listeners.change = () => { if (!document.querySelector('.camera, .viewer')) route(); };
  Sync.listeners.signedOut = () => { if (state.user) { state.expired = true; route(); } };
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') { await flush(); if (state.user) Sync.flush(); }
    else checkForUpdates();
  });
  window.addEventListener('pagehide', flush);
  window.addEventListener('online', checkForUpdates);
  setInterval(checkForUpdates, 60000);
  async function checkForUpdates() {
    if (!state.user || state.expired || document.visibilityState === 'hidden') return;
    await flush();
    const updated = await Sync.refresh().catch(() => false);
    // Do not redraw under someone who is typing, signing or taking a photo.
    const busy = document.querySelector('.camera, .viewer') || (document.activeElement && document.activeElement.matches('input, textarea')) || document.querySelector('.sig-pad');
    if (updated && !busy) route({ keepScroll: true });
  }

  // ---------- photos ----------
  function compressImage(file, max = 1600, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(b => (b ? resolve(b) : reject(new Error('That photo could not be read.'))), 'image/jpeg', quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That photo could not be read.')); };
      img.src = url;
    });
  }
  // From this device if it is here, otherwise from the server (and kept for next time).
  async function photoBlob(id, reportId = state.rec && state.rec.id) {
    const p = await DB.getPhoto(id);
    if (p && !p.remove) return p.blob;
    const blob = await API.get(`photos/${id}`);
    await DB.putPhoto({ id, reportId, blob });
    return blob;
  }
  async function photoUrl(id) {
    if (!photoUrls.has(id)) photoUrls.set(id, URL.createObjectURL(await photoBlob(id)));
    return photoUrls.get(id);
  }
  function hydratePhotos(root = app) {
    $$('img[data-photo]', root).forEach(async img => {
      try { img.src = await photoUrl(img.dataset.photo); } catch { img.alt = 'Photo not available offline'; }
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
  async function route({ keepScroll = false } = {}) {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    const y = keepScroll ? window.scrollY : 0;
    await flush();
    await show(parts);
    window.scrollTo(0, y);
  }
  async function show(parts) {
    if (parts[0] === 'setup' || parts[0] === 'invite') return renderLink(parts[0], parts[1]);
    if (!state.user || state.expired) return renderLogin();
    if (parts[0] === 'account') return renderAccount();
    const rec = parts[0] === 'r' ? Sync.get(parts[1]) : null;
    if (!rec) {
      state.rec = state.report = null;
      if (parts[0] === 'r') { location.hash = '#/'; return; }
      return renderHome();
    }
    if (state.rec !== rec) {
      state.rec = rec;
      state.report = rec.side === 'landlord' ? rec.data : null;
      state.phase = rec.subs.out.landlord ? 'out' : 'in';
    }
    const view = parts[2] || '';
    const phase = parts[3] === 'out' ? 'out' : 'in';
    if (view === 'print') return renderPrint();
    if (view === 'final' && Joint.isFinal(rec, phase)) return renderPrint(phase);
    if (view === 'submit' && !Joint.isLocked(rec, phase)) return renderSubmit(phase);
    if (view === 'i') return renderItem(parts[3]);
    if (view === 'edit' && rec.side === 'landlord') return renderEdit();
    if (view === 'footer' && rec.side === 'landlord') return renderFooter();
    return renderOverview();
  }
  window.addEventListener('hashchange', () => route());

  const phaseNow = () => (state.rec.side === 'landlord' ? state.report.phase : state.phase);
  const nameOf = (p, fallback) => (p ? p.name || p.username : fallback);

  function topbar(title, back, extra = '') {
    return `<header class="topbar">
      ${back ? `<a class="back" href="${back}" aria-label="Back">‹</a>` : '<span class="logo">🏠</span>'}
      <h1>${esc(title)}</h1>
      <span id="save-status" class="save-status">${state.user ? Sync.status() : ''}</span>
      ${extra}
    </header>`;
  }
  // Runs an action from a button: disabled while it runs, and says so if it fails.
  async function busy(btn, fn) {
    const label = btn.textContent;
    btn.disabled = true;
    try {
      await fn(text => { btn.textContent = text; });
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  // ---------- signing in ----------
  async function signedIn(user) {
    if (state.user && state.user.id !== user.id) closeUser();
    localStorage.setItem('inspection-user', JSON.stringify(user));
    if (!state.user) { openUserDb(user.id); await Sync.start(); }
    state.user = user;
    state.expired = false;
    await Sync.refresh().catch(() => {});
  }
  function closeUser() {
    Sync.stop();
    photoUrls.forEach(u => URL.revokeObjectURL(u));
    photoUrls.clear();
    state.user = state.rec = state.report = null;
  }
  async function signOut() {
    await flush();
    await Sync.flush();
    if (await Sync.anyPending() && !confirm('Some changes have not been saved online yet. If you sign out now, they will be lost. Sign out anyway?')) return;
    await API.post('logout');
    closeUser();
    await DB.destroy(); // leave nothing behind on a shared device
    localStorage.removeItem('inspection-user');
    location.hash = '#/';
    route();
  }

  const passwordFields = (label = 'Password') => `
    <label>${label} (at least 8 characters)<input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
    <label>Type it again<input type="password" name="again" autocomplete="new-password" minlength="8" required></label>`;
  const field = (form, name) => (form.elements[name] ? form.elements[name].value : '');
  function onSubmit(form, fn) {
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = $('button[type=submit]', form), msg = $('.form-error', form);
      msg.textContent = '';
      if (form.elements.again && field(form, 'again') !== field(form, 'password')) { msg.textContent = 'The two passwords are different.'; return; }
      btn.disabled = true;
      try { await fn(); } catch (err) { msg.textContent = err.message; } finally { btn.disabled = false; }
    };
  }

  function renderLogin() {
    app.innerHTML = `${topbar('Inspection reports')}
      <main class="page narrow">
        <form class="card form" id="login">
          <h2>Sign in</h2>
          ${state.expired ? '<p class="muted small">You have been signed out. Sign in again to carry on. Your work on this device is kept.</p>' : ''}
          <label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
          <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
          <p class="form-error" role="alert"></p>
          <button type="submit" class="btn primary big">Sign in</button>
        </form>
        <p class="muted small center">Tenants: open the invite link from your landlord to create your login.</p>
      </main>`;
    const form = $('#login');
    onSubmit(form, async () => {
      const { user } = await API.post('login', { username: field(form, 'username'), password: field(form, 'password') });
      await signedIn(user);
      route();
    });
  }

  // Setup, invite and password reset links.
  async function renderLink(kind, token) {
    const page = html => { app.innerHTML = `${topbar('Inspection reports')}<main class="page narrow">${html}</main>`; };
    page('<p class="center muted">Loading…</p>');
    let info;
    try {
      info = await API.get(`${kind}/${encodeURIComponent(token || '')}`);
    } catch (err) {
      page(`<section class="card"><p>${esc(err.message)}</p><a class="btn" href="#/">Go to sign in</a></section>`);
      return;
    }
    const intro = {
      setup: ['Create your landlord login', 'You will use this to sign in on any device.'],
      join: [`${info.landlord} invited you to an inspection`, `Property: ${info.address || 'address not entered yet'}. Create a login to check each line, add your own comments and photos, and submit your report.`],
      reset: ['Choose a new password', `For the username ${info.username}.`],
    }[info.kind];
    const canUseCurrent = info.kind === 'join' && state.user && !state.expired && state.user.role === 'tenant';
    page(`${canUseCurrent ? `<section class="card form"><h2>${esc(intro[0])}</h2><p>You are signed in as ${esc(state.user.username)}.</p><button class="btn primary" id="use-current">Add it to my account</button></section>` : ''}
      <form class="card form" id="link-form">
        <h2>${esc(canUseCurrent ? 'Or create a new login' : intro[0])}</h2>
        <p class="muted">${esc(intro[1])}</p>
        ${info.kind === 'reset' ? '' : `
          <label>Your name<input name="name" autocomplete="name" maxlength="100" required></label>
          <label>Choose a username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" minlength="3" maxlength="60" required></label>`}
        ${passwordFields(info.kind === 'reset' ? 'New password' : 'Password')}
        <p class="form-error" role="alert"></p>
        <button type="submit" class="btn primary big">${info.kind === 'reset' ? 'Save password' : 'Create login'}</button>
      </form>
      ${info.kind === 'join' && !canUseCurrent ? `<form class="card form" id="have-login">
        <h3>Already have a tenant login?</h3>
        <label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
        <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
        <p class="form-error" role="alert"></p>
        <button type="submit" class="btn">Sign in and join</button>
      </form>` : ''}`);
    const finish = async ({ user, reportId }) => {
      await signedIn(user);
      history.replaceState(null, '', reportId ? `#/r/${reportId}` : '#/'); // the used link stays out of the history
      route();
    };
    const path = `${kind}/${encodeURIComponent(token)}`;
    const form = $('#link-form'), have = $('#have-login'), current = $('#use-current');
    onSubmit(form, async () => finish(await API.post(path, { name: field(form, 'name'), username: field(form, 'username'), password: field(form, 'password') })));
    if (have) onSubmit(have, async () => {
      await API.post('login', { username: field(have, 'username'), password: field(have, 'password') });
      await finish(await API.post(path, { useCurrent: true }));
    });
    if (current) current.onclick = () => busy(current, async () => finish(await API.post(path, { useCurrent: true })));
  }

  function renderAccount() {
    app.innerHTML = `${topbar('Account', '#/')}
      <main class="page narrow">
        <section class="card">
          <p>Signed in as <strong>${esc(state.user.username)}</strong>${state.user.name ? ` (${esc(state.user.name)})` : ''}.</p>
          <button class="btn" id="sign-out">Sign out</button>
        </section>
        <form class="card form" id="change">
          <h3>Change password</h3>
          <label>Current password<input type="password" name="current" autocomplete="current-password" required></label>
          ${passwordFields('New password')}
          <p class="form-error" role="alert"></p>
          <button type="submit" class="btn">Change password</button>
        </form>
      </main>`;
    $('#sign-out').onclick = e => busy(e.currentTarget, signOut);
    const form = $('#change');
    onSubmit(form, async () => {
      await API.post('password', { current: field(form, 'current'), password: field(form, 'password') });
      form.reset();
      $('.form-error', form).textContent = 'Password changed. Other devices have been signed out.';
    });
  }

  // ---------- home ----------
  function phaseStatus(rec, phase) {
    if (Joint.isFinal(rec, phase)) return 'final report ready';
    if (rec.subs[phase].landlord) return rec.side === 'landlord' ? `waiting for ${nameOf(rec.tenant, 'a tenant to join')}` : 'ready for you to check';
    if (rec.side === 'tenant') return 'waiting for the landlord';
    const all = flatItems(rec.data).filter(x => !isNote(x.item));
    return `${all.filter(x => isDone(rec.data, phase, x.item)).length}/${all.length}`;
  }
  const addressOf = rec => {
    const d = rec.side === 'landlord' ? rec.data : (rec.subs.out.landlord || rec.subs.in.landlord || {}).data;
    return d ? d.address : '';
  };
  async function renderHome() {
    const landlord = state.user.role === 'landlord';
    const recs = Sync.all().sort((a, b) => String(b.stamp || '9').localeCompare(String(a.stamp || '9')));
    const old = landlord ? (await legacyDb.allReports()).filter(r => !Sync.get(r.id) && !movedReports().includes(r.id)) : [];
    app.innerHTML = `${topbar('Inspection reports', '', '<a class="btn small on-bar" href="#/account">Account</a>')}
      <main class="page">
        ${old.length ? `<section class="card notice"><p>${old.length} report${old.length > 1 ? 's are' : ' is'} saved only on this device, from before logins were added.</p><button class="btn small primary" id="move-old">Add to my account</button></section>` : ''}
        ${landlord ? '<button class="btn primary big" id="new-report">+ New inspection report</button>' : ''}
        ${recs.length ? '' : `<p class="muted center">${landlord ? 'No reports yet. Everything you enter is saved as you go, and keeps working offline.' : 'No reports yet. Ask your landlord for an invite link.'}</p>`}
        <ul class="report-list">
          ${recs.map(rec => `<li class="card">
              <a href="#/r/${rec.id}" class="report-link">
                <strong>${esc(addressOf(rec) || (rec.side === 'landlord' ? 'Untitled property' : `Inspection from ${nameOf(rec.landlord, 'your landlord')}`))}</strong>
                <span class="muted small">Move-in: ${esc(phaseStatus(rec, 'in'))}</span>
                <span class="muted small">Move-out: ${esc(phaseStatus(rec, 'out'))}</span>
              </a>
              ${rec.side === 'landlord' ? `<div class="row-actions">
                <button class="btn small" data-export="${rec.id}">Back up</button>
                <button class="btn small danger" data-delete="${rec.id}">Delete</button>
              </div>` : ''}
            </li>`).join('')}
        </ul>
        ${landlord ? '<label class="btn small ghost">Restore a backup file<input type="file" accept=".json,application/json" id="import" hidden></label>' : ''}
      </main>`;
    if (!landlord) return;

    $('#new-report').onclick = async () => {
      const rec = await Sync.create(newReport());
      location.hash = `#/r/${rec.id}`;
    };
    $$('[data-delete]').forEach(b => b.onclick = () => busy(b, async () => {
      const rec = Sync.get(b.dataset.delete);
      if (!confirm(`Delete this report and all its photos${rec.tenant ? ', including the tenant\'s' : ''}? This cannot be undone.${rec.subs.in.tenant || rec.subs.out.tenant ? ' Download the final report and photos first if you still need them.' : ''}`)) return;
      await Sync.flush();
      if (rec.rev) await API.del(`reports/${rec.id}`);
      await Sync.forget(rec.id);
    }));
    $$('[data-export]').forEach(b => b.onclick = () => busy(b, () => exportReport(b.dataset.export)));
    $('#import').onchange = e => importReport(e.target.files[0]);
    if (old.length) $('#move-old').onclick = e => busy(e.currentTarget, async () => {
      for (const r of old) {
        for (const p of await legacyDb.photosOf(r.id)) await addPhotoRecord(r, p.id, p.blob, p.createdAt);
        await Sync.create(r);
        localStorage.setItem('inspection-moved', JSON.stringify([...movedReports(), r.id]));
      }
      route();
    });
  }
  const movedReports = () => JSON.parse(localStorage.getItem('inspection-moved') || '[]');

  // Stores a landlord photo from an older report or a backup, and queues it for the server.
  async function addPhotoRecord(r, id, blob, createdAt) {
    for (const phase of ['in', 'out']) {
      for (const [itemId, e] of Object.entries(r.phases[phase].entries)) {
        if (!e.photos.includes(id)) continue;
        const jpeg = blob.type === 'image/jpeg' ? blob : await compressImage(blob);
        await DB.putPhoto({ id, reportId: r.id, itemId, phase, blob: jpeg, createdAt: createdAt || Date.now(), upload: true });
      }
    }
  }
  async function exportReport(id) {
    const r = Sync.get(id).data;
    const photos = {};
    for (const phase of ['in', 'out']) {
      for (const e of Object.values(r.phases[phase].entries)) {
        for (const pid of e.photos) photos[pid] = await blobToDataUrl(await photoBlob(pid, id));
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
      const existing = Sync.get(r.id);
      if (existing && (existing.subs.in.landlord || existing.subs.out.landlord)) throw new Error('This report has already been submitted, so it cannot be replaced.');
      if (existing && !confirm('This report is already in your account. Replace it with the backup?')) return;
      for (const [pid, url] of Object.entries(data.photos || {})) await addPhotoRecord(r, pid, await dataUrlToBlob(url));
      if (existing) {
        existing.data = r;
        existing.dirty = true;
        await DB.putReport(existing);
        Sync.changed();
      } else await Sync.create(r);
      route();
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
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 10000);
  }

  // ---------- report overview ----------
  function phaseToggle(phase) {
    return `<div class="segmented" role="tablist">
      ${Object.entries(PHASES).map(([k, v]) => `<button role="tab" class="${phase === k ? 'on' : ''}" data-phase="${k}">${v}</button>`).join('')}
    </div>`;
  }
  function bindPhaseToggle(rerender) {
    $$('[data-phase]').forEach(b => b.onclick = async () => {
      if (state.rec.side === 'landlord') { state.report.phase = b.dataset.phase; save(); }
      else { await flush(); state.phase = b.dataset.phase; }
      rerender();
    });
  }
  // Lines the landlord filled in, which the tenant is asked to check.
  function toReview(rec, phase, sections = null) {
    const l = Joint.landlordData(rec, phase);
    if (!l) return [];
    return (sections || l.sections).flatMap(s => s.items).filter(i => {
      const e = l.phases[phase].entries[i.id];
      return e && !isNote(i) && (e.l.length || e.comment || e.photos.length);
    });
  }
  const answer = (rec, phase, id) => Sync.response(rec, phase).data.entries[id];
  const isReviewed = (rec, phase, i) => { const e = answer(rec, phase, i.id); return !!(e && e.verdict); };

  // Where this inspection is up to, and the next step.
  function statusCard(rec, phase) {
    const name = PHASES[phase];
    const { landlord, tenant } = rec.subs[phase];
    if (landlord && tenant) {
      return `<section class="card notice good"><h3>${name} report is final</h3>
        <p>The landlord submitted on ${fmtDay(landlord.at)} and the tenant on ${fmtDay(tenant.at)}. Nothing can be changed now.</p>
        <a class="btn primary" href="#/r/${rec.id}/final/${phase}">Final report and photos</a></section>`;
    }
    if (rec.side === 'landlord') {
      if (landlord) {
        return `<section class="card notice"><h3>${name} submitted ${fmtDay(landlord.at)}</h3>
          <p>${rec.tenant ? `Waiting for ${esc(nameOf(rec.tenant))} to check it and submit.` : 'Now invite your tenant to check it.'}</p>
          <button class="btn small" id="reopen">Reopen to make changes</button></section>`;
      }
      if (Joint.isLocked(rec, phase)) return '<section class="card notice"><p>Move-in is closed because the move-out report has been submitted.</p></section>';
      return `<section class="card notice"><h3>Finished your ${name.toLowerCase()} inspection?</h3>
        <p>Submit it so your tenant can check it. They only see it after you submit.</p>
        <a class="btn primary" href="#/r/${rec.id}/submit/${phase}">Submit ${name.toLowerCase()}</a></section>`;
    }
    if (!landlord) return `<section class="card notice"><p>The landlord has not submitted the ${name.toLowerCase()} inspection${Object.keys(Sync.response(rec, phase).data.entries).length ? ' again yet. Your answers so far are kept.' : ' yet.'}</p></section>`;
    const items = toReview(rec, phase), n = items.filter(i => isReviewed(rec, phase, i)).length;
    return `<section class="card notice"><h3>${n} of ${items.length} lines checked</h3>
      <p>Open each line, look at the photos and comments, then agree or give your own view. Submit when you are done.</p>
      <a class="btn primary" href="#/r/${rec.id}/submit/${phase}">Submit my ${name.toLowerCase()} report</a></section>`;
  }
  function tenantCard(rec) {
    if (rec.tenant) {
      const submitted = rec.subs.in.tenant || rec.subs.out.tenant;
      return `<section class="card"><h3>Tenant</h3>
        <p>${esc(nameOf(rec.tenant))} has joined with the username <strong>${esc(rec.tenant.username)}</strong>.</p>
        <div class="row-actions"><button class="btn small" id="reset-link">Send a new password link</button>
        ${submitted ? '' : '<button class="btn small danger" id="remove-tenant">Remove tenant</button>'}</div>
        <div id="link-box"></div></section>`;
    }
    return `<section class="card"><h3>Tenant</h3>
      <p>${rec.inviteExpires ? `An invite is waiting to be used. It works until ${fmtDay(rec.inviteExpires)}. A new link replaces it.` : 'Invite your tenant. They create their own login, check each line and add their own comments and photos.'}</p>
      <button class="btn primary" id="invite">${rec.inviteExpires ? 'Make a new invite link' : 'Invite tenant'}</button>
      <div id="link-box"></div></section>`;
  }
  function showLink(token, text) {
    const link = `${location.origin}${location.pathname}#/invite/${token}`;
    $('#link-box').innerHTML = `<div class="link-box">
      <label>Send this link to your tenant only. It works once.<input readonly value="${esc(link)}"></label>
      <div class="row-actions"><button class="btn small primary" data-act="copy">Copy link</button>
      ${navigator.share ? '<button class="btn small" data-act="share">Share</button>' : ''}</div></div>`;
    const input = $('#link-box input');
    input.onfocus = () => input.select();
    $('#link-box').onclick = async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'copy') {
        try { await navigator.clipboard.writeText(link); b.textContent = 'Copied'; } catch { input.select(); }
      } else navigator.share({ text: `${text} ${link}` }).catch(() => {});
    };
  }
  function bindTenantCard(rec) {
    const on = (sel, fn) => { const b = $(sel); if (b) b.onclick = () => busy(b, () => fn(b)); };
    on('#invite', async () => {
      await flush();
      await Sync.settle(rec); // the report has to exist online before someone can join it
      const { token } = await API.post(`reports/${rec.id}/invite`);
      showLink(token, `Please check the inspection report for ${rec.data.address || 'the property'}:`);
    });
    on('#reset-link', async () => showLink((await API.post(`reports/${rec.id}/reset-link`)).token, 'Choose a new password for the inspection app:'));
    on('#remove-tenant', async () => {
      if (!confirm(`Remove ${nameOf(rec.tenant)}? They lose access, and any answers and photos they have added to this report are deleted.`)) return;
      await Sync.apply(await API.post(`reports/${rec.id}/remove-tenant`));
      route({ keepScroll: true });
    });
    on('#reopen', async () => {
      if (!confirm('Reopen this inspection? Your tenant cannot see it until you submit it again.')) return;
      await Sync.apply(await API.post(`reports/${rec.id}/reopen/${phaseNow()}`));
      route();
    });
  }

  function renderOverview() {
    const rec = state.rec, r = state.report, phase = phaseNow(), landlord = rec.side === 'landlord';
    const closed = landlord && Joint.isLocked(rec, phase);
    const source = Joint.landlordData(rec, phase);
    if (!source) {
      app.innerHTML = `${topbar(addressOf(rec) || 'Inspection', '#/')}<main class="page">${phaseToggle(phase)}${statusCard(rec, phase)}</main>`;
      bindPhaseToggle(renderOverview);
      return;
    }
    const v = Joint.view(rec, phase);
    const sections = closed || !landlord ? v.sections : r.sections;
    app.innerHTML = `${topbar(source.address || (landlord ? 'New report' : 'Inspection'), '#/')}
      <main class="page">
        ${landlord && !closed ? `<section class="card form">
          <label>Address of rental premises<input id="f-address" value="${esc(r.address)}" placeholder="Street, suburb" autocomplete="street-address"></label>
          <div class="grid2">
            <label>Postcode<input id="f-postcode" value="${esc(r.postcode)}" inputmode="numeric" maxlength="4"></label>
            <label>${phase === 'in' ? 'Commencement' : 'Termination'} date<input type="date" id="f-date" value="${esc(r.phases[phase].date)}"></label>
          </div>
        </section>` : ''}
        ${phaseToggle(phase)}
        ${statusCard(rec, phase)}
        ${landlord && !closed ? `<p class="muted small center">${phase === 'out' ? 'Move-in results are shown beside each item for comparison.' : 'Tap an item to record its condition, comments and photos.'}</p>` : ''}
        ${sections.map(s => {
          const p = landlord ? progress(source, phase, s) : (list => ({ total: list.length, done: list.filter(i => isReviewed(rec, phase, i)).length }))(toReview(rec, phase, [s]));
          const first = s.items[0];
          return `<details class="card section" data-open="${s.id}">
            <summary>
              <span class="section-name">${esc(s.name)}</span>
              <span class="pill ${p.done === p.total && p.total ? 'complete' : ''}">${p.done}/${p.total}</span>
            </summary>
            <ul class="item-list">
              ${s.items.map(i => {
                const e = v.phases[phase].entries[i.id];
                const done = landlord ? isDone(source, phase, i) : isReviewed(rec, phase, i);
                const n = e ? e.photos.length + (e.tPhotos || []).length : 0;
                return `<li><a href="#/r/${rec.id}/i/${i.id}">
                  <span class="dot ${done ? 'done' : ''}"></span>
                  <span class="item-name">${esc(i.name)}</span>
                  <span class="item-meta">${esc(e ? e.l.join(' ') : '')}${n ? ` · 📷${n}` : ''}${e && (e.comment || e.tComment) ? ' · 💬' : ''}${e && e.verdict === 'differ' ? ' · <b class="differs">Tenant differs</b>' : ''}</span>
                </a></li>`;
              }).join('')}
            </ul>
            <div class="row-actions">
              ${first ? `<a class="btn small" href="#/r/${rec.id}/i/${first.id}">${closed || (!landlord && Joint.isLocked(rec, phase)) ? 'View' : 'Start'} ${esc(s.name)} →</a>` : ''}
              ${!landlord && !Joint.isLocked(rec, phase) && p.done < p.total ? `<button class="btn small" data-agree="${s.id}">Agree with the rest of this room</button>` : ''}
            </div>
          </details>`;
        }).join('')}
        ${landlord ? tenantCard(rec) : ''}
        <div class="actions">
          ${landlord ? `<a class="btn" href="#/r/${rec.id}/edit">Edit rooms &amp; items</a>
          <a class="btn" href="#/r/${rec.id}/footer">Water, keys${rec.tenant ? '' : ' &amp; signatures'}</a>` : ''}
          <a class="btn" href="#/r/${rec.id}/print">View / print report</a>
        </div>
      </main>`;

    if (landlord && !closed) {
      $('#f-address').oninput = e => { r.address = e.target.value; save(); };
      $('#f-postcode').oninput = e => { r.postcode = e.target.value; save(); };
      $('#f-date').oninput = e => { r.phases[phase].date = e.target.value; save(); };
    }
    if (landlord) bindTenantCard(rec);
    $$('[data-agree]').forEach(b => b.onclick = () => {
      const s = sections.find(x => x.id === b.dataset.agree);
      toReview(rec, phase, [s]).filter(i => !isReviewed(rec, phase, i)).forEach(i => { tenantEntry(rec, phase, i.id).verdict = 'agree'; });
      save();
      renderOverview();
      const d = $(`[data-open="${s.id}"]`);
      if (d) d.open = true;
    });
    bindPhaseToggle(renderOverview);
  }

  // ---------- item ----------
  function tenantEntry(rec, phase, id) {
    const entries = Sync.response(rec, phase).data.entries;
    return (entries[id] = entries[id] || { verdict: '', t: [], comment: '', photos: [] });
  }
  function codeButtons(field, selected) {
    return `<div class="codes" data-field="${field}">
      ${CODES.map(([c, label]) => `<button type="button" class="code code-${c} ${selected.includes(c) ? 'on' : ''}" data-code="${c}" aria-pressed="${selected.includes(c)}"><b>${c}</b><small>${label}</small></button>`).join('')}
    </div>`;
  }
  function chips(codes) {
    return codes.length ? codes.map(c => `<span class="chip code-${esc(c)}" title="${esc((CODES.find(x => x[0] === c) || [])[1])}">${esc(c)}</span>`).join('') : '<span class="muted">—</span>';
  }
  function thumbs(ids, deletable) {
    return ids.map(id => `<button type="button" class="thumb" data-view="${esc(id)}" ${deletable ? 'data-deletable="1"' : ''}><img data-photo="${esc(id)}" alt="Photo"></button>`).join('');
  }
  // One side's record of a line, read only.
  function findings(title, note, codes, comment, photos, extra = '') {
    return `<div class="findings"><h4>${esc(title)}</h4>
      ${note ? '' : `<div class="compare-row">${chips(codes)}</div>`}
      ${comment ? `<p class="compare-comment">${esc(comment)}</p>` : ''}
      ${photos.length ? `<div class="thumbs">${thumbs(photos, false)}</div>` : ''}
      ${!comment && !photos.length && (note || !codes.length) ? '<p class="muted small">Nothing recorded.</p>' : ''}${extra}</div>`;
  }
  function tenantFindings(e, note) {
    const verdict = { agree: 'Agrees with the landlord', differ: 'Has a different view' }[e.verdict];
    return findings(`Tenant${verdict ? `: ${verdict.toLowerCase()}` : ''}`, note || e.verdict !== 'differ', e.t, e.tComment, e.tPhotos || []);
  }

  function renderItem(itemId) {
    const rec = state.rec, r = state.report, phase = phaseNow(), landlord = rec.side === 'landlord';
    const locked = Joint.isLocked(rec, phase);
    if (!Joint.landlordData(rec, phase)) { location.hash = `#/r/${rec.id}`; return; }
    const v = Joint.view(rec, phase);
    const list = flatItems(landlord && !locked ? r : v);
    const idx = list.findIndex(x => x.item.id === itemId);
    if (idx < 0) { location.hash = `#/r/${rec.id}`; return; }
    const { section, item } = list[idx];
    const posInSection = section.items.indexOf(item) + 1;
    const prev = list[idx - 1], next = list[idx + 1];
    const note = isNote(item);
    const both = { l: [], t: [], comment: '', photos: [], ...v.phases[phase].entries[item.id] };
    const moveIn = phase === 'out' ? v.phases.in.entries[item.id] : null;
    // What this person can edit: the landlord's own entry, or the tenant's answer.
    const mine = landlord ? both : { verdict: '', t: [], comment: '', photos: [], ...answer(rec, phase, item.id) };
    const edit = () => (landlord ? entry(r, phase, item.id, true) : tenantEntry(rec, phase, item.id));

    app.innerHTML = `${topbar(section.name, `#/r/${rec.id}`, `<span class="counter">${posInSection}/${section.items.length}</span>`)}
      <main class="page item-page">
        <div class="item-head">
          <h2>${esc(item.name)}</h2>
          ${phaseToggle(phase)}
        </div>

        ${phase === 'out' ? `<section class="card compare">
          <h3>At move-in${v.phases.in.date ? ` (${fmtDate(v.phases.in.date)})` : ''}</h3>
          ${moveIn ? `
            ${findings('Landlord', note, moveIn.l, moveIn.comment, moveIn.photos)}
            ${rec.subs.in.tenant ? tenantFindings(moveIn, note) : !note && moveIn.t.length ? `<div class="compare-row"><span>Tenant</span>${chips(moveIn.t)}</div>` : ''}
            ${landlord && !locked && !note && moveIn.l.length ? '<button class="btn small" id="copy-in">Same as move-in</button>' : ''}
          ` : '<p class="muted">Nothing recorded at move-in.</p>'}
        </section>` : ''}

        ${landlord && !locked ? '' : `<section class="card">
          ${findings(landlord ? 'You recorded' : 'The landlord recorded', note, both.l, both.comment, both.photos)}
          ${locked && rec.subs[phase].tenant ? tenantFindings(both, note) : ''}
        </section>`}

        ${locked ? '' : `
        ${note ? '' : landlord ? `
        <section class="card">
          <h3>Condition${rec.tenant ? '' : ', landlord or agent (L)'}</h3>
          <p class="muted small">Pick all that apply.</p>
          ${codeButtons('l', mine.l)}
        </section>
        ${rec.tenant ? '' : `<details class="card" ${mine.t.length ? 'open' : ''}>
          <summary><h3>Tenant's assessment (T)</h3><span class="muted small">only if your tenant is not using the app</span></summary>
          ${codeButtons('t', mine.t)}
        </details>`}` : `
        <section class="card">
          <h3>What do you think?</h3>
          <div class="verdict" role="group" aria-label="Your view">
            <button type="button" class="btn" data-verdict="agree" aria-pressed="${mine.verdict === 'agree'}">I agree</button>
            <button type="button" class="btn" data-verdict="differ" aria-pressed="${mine.verdict === 'differ'}">I have a different view</button>
          </div>
          <div id="t-codes" ${mine.verdict === 'differ' ? '' : 'hidden'}>
            <p class="muted small">How would you describe it? Pick all that apply.</p>
            ${codeButtons('t', mine.t)}
          </div>
        </section>`}

        <section class="card">
          <h3>${landlord ? (note ? 'Further comments' : 'Comments') : 'Your comments'}</h3>
          <textarea id="comment" rows="${note ? 6 : 3}" maxlength="5000" placeholder="${note ? 'Anything else about this room' : 'e.g. small chip on left door'}">${esc(mine.comment)}</textarea>
        </section>

        <section class="card">
          <h3>${landlord ? 'Photos' : 'Your photos'}</h3>
          <div class="thumbs" id="thumbs">${thumbs(mine.photos, true)}</div>
          <div class="photo-buttons">
            <button type="button" class="btn primary" id="cam">📷 Take photo</button>
            <input type="file" accept="image/*" capture="environment" id="cam-fallback" hidden>
            <label class="btn">Add from library<input type="file" accept="image/*" multiple id="lib" hidden></label>
          </div>
        </section>`}
      </main>
      <nav class="bottom-nav">
        ${prev ? `<a class="btn" href="#/r/${rec.id}/i/${prev.item.id}">‹ Prev</a>` : `<a class="btn" href="#/r/${rec.id}">‹ Rooms</a>`}
        <span class="muted small">${idx + 1} of ${list.length}</span>
        ${next ? `<a class="btn primary" href="#/r/${rec.id}/i/${next.item.id}">${next.section !== section ? `${esc(next.section.name)} ›` : 'Next ›'}</a>`
          : `<a class="btn primary" href="#/r/${rec.id}${locked ? '' : landlord ? '/footer' : `/submit/${phase}`}">Finish ›</a>`}
      </nav>`;

    hydratePhotos();
    app.onclick = ev => {
      const t = ev.target.closest('[data-view]');
      if (!t) return;
      const id = t.dataset.view;
      openViewer(id, t.dataset.deletable ? async () => {
        const en = edit();
        en.photos = en.photos.filter(p => p !== id);
        const p = await DB.getPhoto(id);
        // Still waiting to upload: just drop it. Otherwise tell the server too.
        if (p && p.upload) await DB.deletePhoto(id);
        else await DB.putPhoto({ ...p, id, reportId: rec.id, remove: true });
        save();
        t.remove();
      } : null);
    };
    bindPhaseToggle(() => renderItem(itemId));
    if (locked) return;

    $$('.codes').forEach(group => group.addEventListener('click', ev => {
      const b = ev.target.closest('[data-code]');
      if (!b) return;
      const arr = edit()[group.dataset.field];
      const c = b.dataset.code;
      const i = arr.indexOf(c);
      if (i >= 0) arr.splice(i, 1); else arr.push(c);
      arr.sort((a, z) => CODES.findIndex(x => x[0] === a) - CODES.findIndex(x => x[0] === z));
      b.classList.toggle('on', i < 0);
      b.setAttribute('aria-pressed', String(i < 0));
      save();
    }));
    $$('[data-verdict]').forEach(b => b.onclick = () => {
      const en = edit();
      en.verdict = en.verdict === b.dataset.verdict ? '' : b.dataset.verdict;
      $$('[data-verdict]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.verdict === en.verdict)));
      $('#t-codes').hidden = en.verdict !== 'differ';
      save();
    });

    $('#comment').oninput = ev => { edit().comment = ev.target.value; save(); };

    const copy = $('#copy-in');
    if (copy) copy.onclick = () => {
      edit().l = moveIn.l.slice();
      save();
      renderItem(itemId);
    };

    const addFiles = async files => {
      for (const f of files) {
        let blob;
        try { blob = await compressImage(f); } catch (err) { alert(err.message); continue; }
        const id = uid();
        await DB.putPhoto({ id, reportId: rec.id, itemId: item.id, phase, blob, createdAt: Date.now(), upload: true });
        edit().photos.push(id);
        save();
      }
      await flush();
      const box = $('#thumbs');
      if (!box || !location.hash.endsWith(`/i/${itemId}`)) return;
      box.innerHTML = thumbs(edit().photos, true);
      hydratePhotos(box);
    };
    $('#cam').onclick = () => openCamera(addFiles, () => $('#cam-fallback').click());
    $('#cam-fallback').onchange = ev => { addFiles(Array.from(ev.target.files)); ev.target.value = ''; };
    $('#lib').onchange = ev => { addFiles(Array.from(ev.target.files)); ev.target.value = ''; };
  }

  // ---------- signing and submitting ----------
  function signBlock(key, label, sig = {}) {
    return `<div class="sign-block" data-sign="${key}">
      <div class="grid2">
        <label>${label} name<input class="sig-name" maxlength="200" value="${esc(sig.name)}"></label>
        <label>Dated<input type="date" class="sig-date" value="${esc(sig.date)}"></label>
      </div>
      <canvas class="sig-pad" width="600" height="180" aria-label="${label} signature"></canvas>
      <button type="button" class="btn small sig-clear">Clear signature</button>
    </div>`;
  }
  function bindSignBlock(block, sig) {
    $('.sig-name', block).oninput = e => { sig().name = e.target.value; save(); };
    $('.sig-date', block).oninput = e => { sig().date = e.target.value; save(); };
    const canvas = $('.sig-pad', block);
    setupSignature(canvas, sig().image, img => { sig().image = img; save(); });
    $('.sig-clear', block).onclick = () => {
      canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      sig().image = '';
      save();
    };
  }

  function renderSubmit(phase) {
    const rec = state.rec, r = state.report, landlord = rec.side === 'landlord';
    if (landlord) r.phase = phase; else state.phase = phase;
    const sig = landlord
      ? () => (r.footer.sign[`${phase}Landlord`] = r.footer.sign[`${phase}Landlord`] || { name: '', date: '', image: '' })
      : () => Sync.response(rec, phase).data.sign;
    if (!sig().name && state.user.name) sig().name = state.user.name;
    if (!sig().date) sig().date = today();
    const items = landlord ? flatItems(r).map(x => x.item).filter(i => !isNote(i)) : toReview(rec, phase);
    const left = items.filter(i => !(landlord ? isDone(r, phase, i) : isReviewed(rec, phase, i))).length;
    const entries = landlord ? r.phases[phase].entries : Sync.response(rec, phase).data.entries;
    const differ = Object.values(entries).filter(e => e.verdict === 'differ').length;
    const photos = Object.values(entries).reduce((n, e) => n + e.photos.length, 0);
    const name = PHASES[phase].toLowerCase();
    app.innerHTML = `${topbar(`Submit ${name} report`, `#/r/${rec.id}`)}
      <main class="page">
        <section class="card">
          <h3>Before you submit</h3>
          <ul class="plain">
            <li>${items.length - left} of ${items.length} lines ${landlord ? 'have a condition' : 'checked'}${!landlord && differ ? `, ${differ} with a different view` : ''}</li>
            <li>${photos} photo${photos === 1 ? '' : 's'} attached</li>
          </ul>
          ${left ? `<p class="warn">${left} line${left > 1 ? 's are' : ' is'} ${landlord ? 'blank. Leave them if they do not apply to this property.' : 'not checked. They will appear in the report with no tenant response.'}</p>` : ''}
          <p class="muted small">${landlord ? 'Your tenant can then see your codes, comments and photos. You can reopen it until they submit theirs.' : 'This makes the report final for both of you. You cannot change it afterwards.'}</p>
        </section>
        <section class="card">
          <h3>I have noted the condition of the premises at the ${phase === 'in' ? 'commencement' : 'termination'} of the tenancy</h3>
          ${signBlock('mine', landlord ? 'Landlord or agent' : 'Tenant', sig())}
        </section>
        <button class="btn primary big" id="submit">Submit ${name} report</button>
      </main>`;
    bindSignBlock($('[data-sign]'), sig);
    $('#submit').onclick = e => busy(e.currentTarget, async label => {
      if (landlord && !r.address.trim()) throw new Error('Add the address on the report page first.');
      if (!sig().name.trim() || !sig().image) throw new Error('Add your name and sign in the box first.');
      if (!landlord && !confirm('Submit your report? You cannot change it afterwards.')) return;
      label('Sending…');
      save();
      await flush();
      await Sync.settle(rec);
      const doc = landlord ? rec : Sync.response(rec, phase);
      await Sync.apply(await API.post(`reports/${rec.id}/submit/${phase}`, { rev: doc.rev }));
      location.hash = landlord ? `#/r/${rec.id}` : `#/r/${rec.id}/final/${phase}`;
    });
  }

  // ---------- edit rooms ----------
  function renderEdit() {
    const r = state.report;
    const used = id => ['in', 'out'].some(p => {
      const e = r.phases[p].entries[id];
      return e && (e.l.length || e.t.length || e.comment || e.photos.length);
    });
    // Lines in a submitted sheet have to stay as they were signed.
    const kept = new Set(['in', 'out'].map(p => state.rec.subs[p].landlord).filter(Boolean)
      .flatMap(x => x.data.sections.flatMap(s => [s.id, ...s.items.map(i => i.id)])));
    const ro = id => (kept.has(id) ? 'disabled' : '');
    app.innerHTML = `${topbar('Edit rooms & items', `#/r/${r.id}`)}
      <main class="page edit-page">
        <p class="muted small">Rename, reorder, duplicate or remove rooms, and add items. Changes apply to this report only.${kept.size ? ' Rooms and items in a submitted inspection cannot be renamed or removed.' : ''}</p>
        ${r.sections.map((s, si) => `<section class="card" data-sec="${s.id}">
          <div class="edit-row">
            <input class="sec-name" value="${esc(s.name)}" aria-label="Room name" maxlength="100" ${ro(s.id)}>
            <button class="icon" data-act="up" ${si === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
            <button class="icon" data-act="down" ${si === r.sections.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          </div>
          <details>
            <summary class="muted small">${s.items.length} items</summary>
            <ul class="edit-items">
              ${s.items.map((i, ii) => `<li data-item="${i.id}">
                <input class="item-name-input" value="${esc(i.name)}" aria-label="Item name" maxlength="100" ${ro(i.id)}>
                <button class="icon" data-act="item-up" ${ii === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
                <button class="icon danger" data-act="item-del" ${ro(i.id)} aria-label="Remove item">✕</button>
              </li>`).join('')}
            </ul>
            <form class="add-item"><input placeholder="New item, e.g. Ceiling fan" required><button class="btn small">Add item</button></form>
          </details>
          <div class="row-actions">
            <button class="btn small" data-act="dup">Duplicate room</button>
            <button class="btn small danger" data-act="del" ${ro(s.id)}>Remove room</button>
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
    const rec = state.rec, r = state.report;
    const inLocked = Joint.isLocked(rec, 'in') ? 'disabled' : '', outLocked = Joint.isLocked(rec, 'out') ? 'disabled' : '';
    const f = r.footer;
    const shown = inLocked ? Joint.view(rec, 'out').footer : f;
    const total = () => {
      const t = parseFloat(f.waterOut) - parseFloat(shown.waterIn);
      return isFinite(t) ? t.toFixed(2).replace(/\.00$/, '') : '';
    };
    const title = rec.tenant ? 'Water & keys' : 'Water, keys & signatures';
    app.innerHTML = `${topbar(title, `#/r/${r.id}`)}
      <main class="page">
        <section class="card form">
          <h3>Water reading (KL)</h3>
          <div class="grid3">
            <label>At commencement<input id="w-in" inputmode="decimal" maxlength="20" value="${esc(shown.waterIn)}" ${inLocked}></label>
            <label>At termination<input id="w-out" inputmode="decimal" maxlength="20" value="${esc(f.waterOut)}" ${outLocked}></label>
            <label>Total consumption<input id="w-total" readonly value="${total()}"></label>
          </div>
        </section>
        <section class="card form">
          <label class="check"><input type="checkbox" id="manuals" ${shown.manuals ? 'checked' : ''} ${inLocked}> Manuals or written or oral instructions for domestic appliances have been provided to the tenant</label>
          <label class="check"><input type="checkbox" id="brochure" ${shown.brochure ? 'checked' : ''} ${inLocked}> An information brochure has been provided to the tenant</label>
          <label>Number of keys provided at commencement<input id="keys" inputmode="numeric" maxlength="50" value="${esc(shown.keys)}" ${inLocked}></label>
        </section>
        ${rec.tenant ? '<p class="muted small">Each of you signs when you submit your report.</p>' : ['in', 'out'].filter(p => !Joint.isLocked(rec, p)).map(p => `<section class="card">
          <h3>I have noted the condition of the premises at the ${p === 'in' ? 'commencement' : 'termination'} of the tenancy</h3>
          ${SIGNERS.filter(s => s[2] === p).map(([key, label]) => signBlock(key, label, f.sign[key])).join('')}
        </section>`).join('')}
        <div class="actions"><a class="btn primary" href="#/r/${r.id}/print">View / print report</a></div>
      </main>`;

    const setTotal = () => { $('#w-total').value = total(); };
    $('#w-in').oninput = e => { f.waterIn = e.target.value; setTotal(); save(); };
    $('#w-out').oninput = e => { f.waterOut = e.target.value; setTotal(); save(); };
    $('#keys').oninput = e => { f.keys = e.target.value; save(); };
    $('#manuals').onchange = e => { f.manuals = e.target.checked; save(); };
    $('#brochure').onchange = e => { f.brochure = e.target.checked; save(); };
    $$('[data-sign]').forEach(block => {
      const key = block.dataset.sign;
      bindSignBlock(block, () => (f.sign[key] = f.sign[key] || { name: '', date: '', image: '' }));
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
  // With a phase: the final joint report for it. Without: the report as it stands.
  function renderPrint(finalPhase) {
    const rec = state.rec;
    const phase = finalPhase || (Joint.landlordData(rec, 'out') ? 'out' : 'in');
    if (!Joint.landlordData(rec, phase)) { location.hash = `#/r/${rec.id}`; return; }
    const r = Joint.view(rec, phase), f = r.footer;
    const tenantText = e => (e.tComment ? `<div class="tenant-said"><b>Tenant:</b> ${esc(e.tComment)}</div>` : '');
    const photoCount = e => (n => (n ? ` <span class="ph">[${n} photo${n > 1 ? 's' : ''}]</span>` : ''))(e.photos.length + (e.tPhotos || []).length);
    const cell = (phase, item) => {
      const e = r.phases[phase].entries[item.id];
      if (!e) return '<td></td><td></td><td></td>';
      return `<td class="c">${e.l.join(' ')}</td><td class="c">${e.t.join(' ')}</td><td>${esc(e.comment)}${tenantText(e)}${photoCount(e)}</td>`;
    };
    const noteCell = (phase, item) => {
      const e = r.phases[phase].entries[item.id];
      return `<td colspan="3">${e ? esc(e.comment) + tenantText(e) + photoCount(e) : ''}</td>`;
    };
    const photoItems = [];
    r.sections.forEach(s => s.items.forEach(i => ['in', 'out'].forEach(p => {
      const e = r.phases[p].entries[i.id];
      if (!e) return;
      if (e.photos.length) photoItems.push({ s, i, p, ids: e.photos, comment: e.comment, by: rec.tenant ? 'Landlord' : '' });
      if (e.tPhotos && e.tPhotos.length) photoItems.push({ s, i, p, ids: e.tPhotos, comment: e.tComment, by: 'Tenant' });
    })));
    const sigCell = key => {
      const s = f.sign[key] || {};
      return `<td>${s.image ? `<img class="sig" src="${esc(s.image)}" alt="signature">` : ''}<div>${esc(s.name)}</div></td><td>${fmtDate(s.date)}</td>`;
    };
    const total = parseFloat(f.waterOut) - parseFloat(f.waterIn);

    app.innerHTML = `${topbar(finalPhase ? `Final ${PHASES[phase].toLowerCase()} report` : 'Report', `#/r/${r.id}`, finalPhase ? '' : '<button class="btn small on-bar" id="pdf">Download PDF</button><button class="btn small on-bar" id="print">Print</button>')}
      ${finalPhase ? `<section class="page no-print">
        <div class="card notice good">
          <h3>Both reports are in</h3>
          <p>${esc(finalLine(rec, phase))}</p>
          <div class="actions">
            <button class="btn primary big" id="pdf">Download final report (PDF)</button>
            <button class="btn big" id="zip-all">Download all photos</button>
          </div>
          <p class="muted small">All photos is one download holding two zips, the landlord's photos and the tenant's. You can also get
            <button class="linklike" data-zip="landlord">only the landlord's</button> or <button class="linklike" data-zip="tenant">only the tenant's</button>.</p>
        </div>
      </section>` : ''}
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
          ${photoItems.map(({ s, i, p, ids, comment, by }) => `<div class="photo-group">
            <h3>${esc(s.name)} · ${esc(i.name)} · ${PHASE_LONG[p]}${by ? ` · ${by}` : ''}</h3>
            ${comment ? `<p>${esc(comment)}</p>` : ''}
            <div class="photo-grid">${ids.map(id => `<img data-photo="${esc(id)}" alt="">`).join('')}</div>
          </div>`).join('')}` : ''}
      </main>`;
    hydratePhotos();
    if ($('#print')) $('#print').onclick = () => window.print();
    $('#pdf').onclick = e => busy(e.currentTarget, label => downloadPdf(r, rec, finalPhase, label));
    if (!finalPhase) return;
    $('#zip-all').onclick = e => busy(e.currentTarget, label => downloadPhotos(r, phase, ['landlord', 'tenant'], label));
    $$('[data-zip]').forEach(b => b.onclick = () => busy(b, label => downloadPhotos(r, phase, [b.dataset.zip], label)));
  }
  function finalLine(rec, phase) {
    const { landlord, tenant } = rec.subs[phase];
    return `Final ${PHASES[phase].toLowerCase()} report. Submitted by the landlord (${nameOf(rec.landlord, 'landlord')}) on ${fmtDay(landlord.at)} and by the tenant (${nameOf(rec.tenant, 'tenant')}) on ${fmtDay(tenant.at)}.`;
  }

  // ---------- photo zips ----------
  const ZIP_NAMES = { landlord: "1 - Landlord's photos", tenant: "2 - Tenant's photos" };
  async function downloadPhotos(r, phase, sides, label) {
    const files = Joint.photoFiles(r, phase);
    const total = sides.reduce((n, s) => n + files[s].length, 0);
    let done = 0;
    const zips = [];
    for (const side of sides) {
      const list = [];
      for (const f of files[side]) {
        label(`Getting photo ${++done} of ${total}`);
        list.push({ name: f.name, blob: await photoBlob(f.id) }); // any failure stops the download, so a zip is never short
      }
      if (!list.length) list.push({ name: 'No photos.txt', blob: new Blob([`The ${side} did not add any photos.`]) });
      zips.push({ name: `${ZIP_NAMES[side]}.zip`, blob: await makeZip(list) });
    }
    const base = Joint.safe(`${r.address} ${r.postcode} - ${PHASES[phase]}`);
    if (zips.length === 1) download(zips[0].blob, `${base} - ${zips[0].name.slice(4)}`);
    else download(await makeZip(zips), `${base} - All photos.zip`);
  }

  // ---------- PDF export (pdf-export.js) ----------
  async function toExportShape(r) {
    const f = r.footer;
    const photos = async ids => {
      const out = [];
      for (const id of ids || []) {
        const src = await photoBlob(id);
        out.push({ id, src, caption: '', takenAt: new Date(photoTime(id)).toISOString() });
      }
      return out;
    };
    const cell = async (phase, item) => {
      const e = r.phases[phase].entries[item.id] || { l: [], t: [], comment: '', photos: [] };
      return { l: e.l, t: e.t, comment: e.comment, photos: await photos(e.photos), tenantComment: e.tComment || '', tenantPhotos: await photos(e.tPhotos) };
    };
    const join = (a, b) => (a ? {
      comment: [a.comment, b.comment].filter(Boolean).join('\n'), photos: [...a.photos, ...b.photos],
      tenantComment: [a.tenantComment, b.tenantComment].filter(Boolean).join('\n'), tenantPhotos: [...a.tenantPhotos, ...b.tenantPhotos],
    } : b);
    const sig = key => { const s = f.sign[key] || {}; return { name: s.name || '', image: s.image || '', date: s.date || '' }; };
    const sections = [];
    for (const s of r.sections) {
      const items = [];
      const furtherComments = { commencement: '', termination: '' };
      for (const i of s.items) {
        const commencement = await cell('in', i), termination = await cell('out', i);
        if (isNote(i)) {
          furtherComments.commencement = join(furtherComments.commencement, commencement);
          furtherComments.termination = join(furtherComments.termination, termination);
        } else items.push({ id: i.id, name: i.name, commencement, termination });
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
  async function downloadPdf(r, rec, finalPhase, label) {
    label('Getting photos…');
    const mod = await import('./pdf-export.js');
    const shape = await toExportShape(r);
    shape.showPhotoOwner = !!rec.tenant;
    if (finalPhase) shape.statusLine = finalLine(rec, finalPhase);
    const blob = await mod.buildInspectionPdf(shape, { onProgress: (d, t) => label(`Building PDF ${d}/${t}`) });
    download(blob, finalPhase ? `${Joint.safe(`${r.address} ${r.postcode} - Final ${PHASES[finalPhase].toLowerCase()} report`)}.pdf` : mod.pdfFileName(shape));
  }

  // ---------- start ----------
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  (async () => {
    // Open straight from this device, then catch up with the server, so it also starts offline.
    let user = null;
    try { user = JSON.parse(localStorage.getItem('inspection-user')); } catch { /* signed out */ }
    if (user) {
      openUserDb(user.id);
      await Sync.start();
      state.user = user;
    }
    await route();
    checkForUpdates();
  })();
})();
