// Puts the landlord's sheet and the tenant's answers together into one report.
window.Joint = (function () {
  const BLANK = { l: [], t: [], comment: '', photos: [] };

  // The landlord's side of a phase: what they submitted, or their working copy.
  function landlordData(rec, phase) {
    if (rec.subs[phase].landlord) return rec.subs[phase].landlord.data;
    if (phase === 'in' && rec.subs.out.landlord) return rec.subs.out.landlord.data;
    return rec.side === 'landlord' ? rec.data : null;
  }
  function tenantData(rec, phase) {
    if (rec.subs[phase].tenant) return rec.subs[phase].tenant.data;
    return rec.side === 'tenant' ? Sync.response(rec, phase).data : null;
  }
  const isLocked = (rec, phase) => (rec.side === 'landlord'
    ? !!(rec.subs[phase].landlord || (phase === 'in' && rec.subs.out.landlord))
    : !!rec.subs[phase].tenant || !rec.subs[phase].landlord);
  const isFinal = (rec, phase) => !!(rec.subs[phase].landlord && rec.subs[phase].tenant);

  // The report as of `phase`. The move-in report leaves out anything about move-out.
  // Each entry: { l, t, comment, photos, verdict, tComment, tPhotos }.
  function view(rec, phase) {
    const main = landlordData(rec, phase);
    const inData = landlordData(rec, 'in');
    const sections = JSON.parse(JSON.stringify(main.sections));
    if (phase === 'out' && inData) {
      // Rooms or items in the submitted move-in sheet always stay in the report.
      inData.sections.forEach(s => {
        const mine = sections.find(x => x.id === s.id);
        if (!mine) { if (rec.subs.in.landlord) sections.push(s); return; }
        if (rec.subs.in.landlord) s.items.forEach(i => { if (!mine.items.some(x => x.id === i.id)) mine.items.push(i); });
      });
    }
    const joint = !!rec.tenant;
    const sign = {}, phases = {};
    for (const p of ['in', 'out']) {
      const l = p === 'out' && phase === 'in' ? null : landlordData(rec, p);
      const t = l && joint ? tenantData(rec, p) : null;
      const entries = {};
      if (l) for (const [id, e] of Object.entries(l.phases[p].entries)) entries[id] = { ...e, t: joint ? [] : e.t };
      if (t) for (const [id, e] of Object.entries(t.entries)) {
        entries[id] = { ...(entries[id] || BLANK), t: e.t, verdict: e.verdict, tComment: e.comment, tPhotos: e.photos };
      }
      phases[p] = { date: l ? l.phases[p].date : '', entries };
      if (l) {
        sign[`${p}Landlord`] = l.footer.sign[`${p}Landlord`];
        sign[`${p}Tenant`] = joint ? t && t.sign : l.footer.sign[`${p}Tenant`];
      }
    }
    const first = rec.subs.in.landlord ? inData.footer : main.footer;
    const footer = {
      waterIn: first.waterIn, keys: first.keys, manuals: first.manuals, brochure: first.brochure,
      waterOut: phase === 'out' ? main.footer.waterOut : '', sign,
    };
    return { id: rec.id, address: main.address, postcode: main.postcode, sections, phases, footer };
  }

  const safe = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '') || 'Photo';

  // Every photo of a phase, named after its room and line: "Kitchen - Stove Top - 1.jpg".
  function photoFiles(v, phase) {
    const out = { landlord: [], tenant: [] };
    for (const side of ['landlord', 'tenant']) {
      const count = new Map();
      v.sections.forEach(s => s.items.forEach(i => {
        const e = v.phases[phase].entries[i.id];
        for (const id of (e && (side === 'landlord' ? e.photos : e.tPhotos)) || []) {
          const name = `${safe(s.name)} - ${safe(i.name)}`;
          const n = (count.get(name.toLowerCase()) || 0) + 1;
          count.set(name.toLowerCase(), n);
          out[side].push({ id, name: `${name} - ${n}.jpg` });
        }
      }));
    }
    return out;
  }

  return { view, landlordData, isLocked, isFinal, photoFiles, safe };
})();
