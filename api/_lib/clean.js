// Whitelists what one party can store, because the other party's browser will display it.
const CODES = ['C', 'D', 'F', 'G', 'B', 'S', 'N'];
const SIGN_KEYS = ['inLandlord', 'inTenant', 'outLandlord', 'outTenant'];
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

export const isId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && !RESERVED.has(v);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = v => (Array.isArray(v) ? v : []);
const text = (v, max = 5000) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '');
const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const codes = v => CODES.filter(c => arr(v).includes(c));
const photoIds = v => [...new Set(arr(v).filter(isId))].slice(0, 300);
const image = v => (typeof v === 'string' && v.length < 400000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) ? v : '');
const signature = v => ({ name: text(obj(v).name, 200), date: date(obj(v).date), image: image(obj(v).image) });

function entries(v, one) {
  const out = {};
  for (const [id, e] of Object.entries(obj(v)).slice(0, 3000)) if (isId(id)) out[id] = one(obj(e));
  return out;
}
const landlordEntry = e => ({ l: codes(e.l), t: codes(e.t), comment: text(e.comment), photos: photoIds(e.photos) });
const tenantEntry = e => {
  const verdict = e.verdict === 'agree' || e.verdict === 'differ' ? e.verdict : '';
  return { verdict, t: verdict === 'differ' ? codes(e.t) : [], comment: text(e.comment), photos: photoIds(e.photos) };
};

export function cleanReport(input) {
  const r = obj(input), phases = obj(r.phases), f = obj(r.footer);
  const phase = p => ({ date: date(obj(phases[p]).date), entries: entries(obj(phases[p]).entries, landlordEntry) });
  const sign = {};
  for (const k of SIGN_KEYS) if (obj(f.sign)[k]) sign[k] = signature(f.sign[k]);
  return {
    id: r.id,
    createdAt: Number(r.createdAt) || 0,
    updatedAt: Number(r.updatedAt) || 0,
    address: text(r.address, 300),
    postcode: text(r.postcode, 10),
    phase: r.phase === 'out' ? 'out' : 'in',
    sections: arr(r.sections).slice(0, 100).filter(s => isId(obj(s).id)).map(s => ({
      id: s.id,
      name: text(s.name, 100),
      items: arr(s.items).slice(0, 200).filter(i => isId(obj(i).id)).map(i => ({
        id: i.id, name: text(i.name, 100), kind: i.kind === 'note' ? 'note' : 'item',
      })),
    })),
    phases: { in: phase('in'), out: phase('out') },
    footer: {
      waterIn: text(f.waterIn, 20), waterOut: text(f.waterOut, 20), keys: text(f.keys, 50),
      manuals: !!f.manuals, brochure: !!f.brochure, sign,
    },
  };
}

export function cleanResponse(input) {
  const r = obj(input);
  return { entries: entries(r.entries, tenantEntry), sign: signature(r.sign) };
}
