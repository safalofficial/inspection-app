// Keeps this device and the server in step. Every change is saved on the device first, then sent
// in the background, so the app keeps working with no signal.
//
// A record: { id, side: 'landlord'|'tenant', data, base, rev, dirty, responses: { in, out }, subs,
//             tenant, landlord, inviteExpires, stamp }
//   data      the landlord's working copy (landlord only)
//   responses the tenant's answers per phase, each { data, base, rev, dirty } (tenant only)
//   base      what the server last had, used to combine edits made on two devices
//   subs      what each side has submitted, per phase
window.Sync = (function () {
  const records = new Map();
  const listeners = { status() {}, change() {}, signedOut() {} };
  let timer = null, running = null, again = false, lastError = null, pending = false;

  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const emptyResponse = () => ({ entries: {}, sign: { name: '', date: '', image: '' } });

  // ---------- combining edits from two devices ----------
  function merge(base, mine, theirs) {
    if (same(mine, theirs) || same(base, theirs)) return mine;
    if (same(base, mine)) return theirs;
    if (isObj(mine) && isObj(theirs)) {
      const b = isObj(base) ? base : {}, out = {};
      for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
        const v = merge(b[k], mine[k], theirs[k]);
        if (v !== undefined) out[k] = v;
      }
      return out;
    }
    if (Array.isArray(mine) && Array.isArray(theirs)) {
      const key = x => (isObj(x) ? x.id : x);
      const find = (list, k) => (Array.isArray(list) ? list.find(x => key(x) === k) : undefined);
      const out = [];
      for (const x of mine) {
        const t = find(theirs, key(x)), b = find(base, key(x));
        if (t !== undefined) out.push(isObj(x) ? merge(b, x, t) : x);
        else if (b === undefined) out.push(x); // added here; otherwise it was removed there
      }
      for (const x of theirs) if (find(mine, key(x)) === undefined && find(base, key(x)) === undefined) out.push(x);
      return out;
    }
    return mine;
  }
  // Screens hold on to these objects, so update them in place.
  function replace(target, source) {
    Object.keys(target).forEach(k => delete target[k]);
    Object.assign(target, clone(source));
  }
  function take(doc, server) {
    if (doc.rev === server.rev) return;
    replace(doc.data, doc.dirty ? merge(doc.base, doc.data, server.data) : server.data);
    doc.base = clone(server.data);
    doc.rev = server.rev;
  }

  async function apply(server) {
    let rec = records.get(server.id);
    if (!rec) {
      rec = { id: server.id, rev: 0, data: {}, responses: {} };
      records.set(server.id, rec);
    }
    rec.side = server.side;
    rec.subs = server.subs;
    rec.tenant = server.tenant;
    rec.landlord = server.landlord;
    rec.inviteExpires = server.inviteExpires;
    rec.stamp = server.updatedAt;
    if (server.side === 'landlord') take(rec, server);
    else for (const phase of ['in', 'out']) {
      const doc = response(rec, phase);
      if (server.responses[phase]) take(doc, server.responses[phase]);
      if (server.subs[phase].tenant) doc.dirty = false;
    }
    await DB.putReport(rec);
    return rec;
  }
  function response(rec, phase) {
    rec.responses = rec.responses || {};
    return (rec.responses[phase] = rec.responses[phase] || { data: emptyResponse(), base: null, rev: 0, dirty: false });
  }

  // ---------- sending ----------
  async function sendDoc(rec, doc, path) {
    for (let tries = 0; doc.dirty && tries < 5; tries++) {
      const sent = JSON.stringify(doc.data);
      try {
        const { rev } = await API.put(path, { data: JSON.parse(sent), rev: doc.rev });
        doc.rev = rev;
        doc.base = JSON.parse(sent);
        doc.dirty = JSON.stringify(doc.data) !== sent;
      } catch (err) {
        if (err.code !== 'conflict' && err.code !== 'locked') throw err;
        await apply(err.current || await API.get(`reports/${rec.id}`));
        listeners.change();
      }
      await DB.putReport(rec);
    }
  }
  async function sendPhotos(rec) {
    for (const { id } of (await DB.photosOf(rec.id)).filter(p => p.upload || p.remove)) {
      const p = await DB.getPhoto(id);
      if (!p) continue;
      if (p.remove) {
        await API.del(`photos/${id}`).catch(err => { if (!['not_found', 'locked'].includes(err.code)) throw err; });
        await DB.deletePhoto(id);
      } else if (p.upload) {
        await API.put(`reports/${rec.id}/photos/${p.phase}/${p.itemId}/${id}`, p.blob);
        const now = await DB.getPhoto(id); // it may have been deleted meanwhile
        if (now) { delete now.upload; await DB.putPhoto(now); }
      }
    }
  }
  async function push(rec) {
    try {
      if (rec.side === 'landlord') await sendDoc(rec, rec, `reports/${rec.id}`);
      else for (const phase of ['in', 'out']) await sendDoc(rec, response(rec, phase), `reports/${rec.id}/response/${phase}`);
      await sendPhotos(rec);
    } catch (err) {
      if (err.code === 'not_found' && (rec.side === 'tenant' || rec.rev)) return forget(rec.id); // deleted, or access removed
      throw err;
    }
  }
  const docsOf = rec => (rec.side === 'landlord' ? [rec] : Object.values(rec.responses || {}));
  async function hasPending(rec) {
    return docsOf(rec).some(d => d.dirty) || (await DB.photosOf(rec.id)).some(p => p.upload || p.remove);
  }
  async function anyPending() {
    for (const rec of records.values()) if (await hasPending(rec)) return true;
    return false;
  }

  async function run() {
    lastError = null;
    for (const rec of [...records.values()]) {
      try {
        if (await hasPending(rec)) await push(rec);
      } catch (err) {
        lastError = err;
        if (err.code === 'offline') break;
        if (err.code === 'signed_out') { listeners.signedOut(); break; }
      }
    }
    pending = await anyPending();
  }
  // One pass at a time; a call during a pass runs another one straight after.
  function flush() {
    clearTimeout(timer);
    if (running) { again = true; return running; }
    listeners.status();
    running = (async () => {
      do { again = false; await run(); } while (again);
    })().finally(() => { running = null; listeners.status(); });
    return running;
  }
  function changed() {
    pending = true;
    listeners.status();
    clearTimeout(timer);
    timer = setTimeout(flush, 2000);
  }

  // ---------- receiving ----------
  async function refresh() {
    await flush();
    let list;
    try {
      list = (await API.get('reports')).reports;
    } catch (err) {
      lastError = err;
      listeners.status();
      if (err.code === 'signed_out') listeners.signedOut();
      return false;
    }
    let updates = false;
    for (const { id, updatedAt } of list) {
      const rec = records.get(id);
      if (rec && rec.stamp === updatedAt) continue;
      const seen = rec && JSON.stringify([rec.rev, rec.subs, rec.tenant, rec.inviteExpires, docsOf(rec).map(d => d.rev)]);
      const now = await apply(await API.get(`reports/${id}`));
      if (seen !== JSON.stringify([now.rev, now.subs, now.tenant, now.inviteExpires, docsOf(now).map(d => d.rev)])) updates = true;
    }
    for (const rec of [...records.values()]) {
      if (!list.some(x => x.id === rec.id) && rec.stamp) { await forget(rec.id); updates = true; }
    }
    listeners.status();
    return updates;
  }
  async function forget(id) {
    records.delete(id);
    await DB.deleteReport(id);
    listeners.change();
  }

  return {
    listeners,
    emptyResponse,
    response,
    apply,
    flush,
    changed,
    refresh,
    forget,
    anyPending,
    get: id => records.get(id),
    all: () => [...records.values()],
    async start() {
      records.clear();
      for (const r of await DB.allReports()) records.set(r.id, r);
      pending = await anyPending();
    },
    stop() { clearTimeout(timer); records.clear(); pending = false; lastError = null; },
    async create(data) {
      const rec = { id: data.id, side: 'landlord', data, base: null, rev: 0, dirty: true, responses: {}, subs: { in: {}, out: {} }, tenant: null };
      records.set(rec.id, rec);
      await DB.putReport(rec);
      changed();
      return rec;
    },
    // Everything must have reached the server before a step that depends on it.
    async settle(rec) {
      await flush();
      if (await hasPending(rec)) throw lastError || new Error('Some changes have not been saved online yet. Check your connection and try again.');
    },
    status() {
      if (running) return 'Saving…';
      if (!pending) return 'Saved';
      if (lastError && lastError.code === 'offline') return 'Offline, saved here';
      return lastError ? 'Not synced' : 'Saving…';
    },
    error: () => lastError,
  };
})();
