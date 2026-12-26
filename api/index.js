// The whole API, behind one Vercel function. Every rule about who may see or change what is here.
import { databaseUrl, query, transaction } from './_lib/db.js';
import { cleanReport, cleanResponse, isId } from './_lib/clean.js';
import { SETUP_HASH } from './_lib/setup.js';
import {
  HttpError, checkLogin, checkPassword, checkUsername, currentUser, endSession, hashPassword, hashToken, newToken, startSession,
} from './_lib/auth.js';

const MAX_JSON = 3 * 1024 * 1024;
const MAX_PHOTO = 4 * 1024 * 1024;
const MAX_PHOTOS_PER_SIDE = 400;
const INVITE_DAYS = 14;
const PHASES = ['in', 'out'];

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role });
const notFound = () => new HttpError(404, 'not_found', 'Not found.');
const locked = () => new HttpError(409, 'locked', 'This part has been submitted and can no longer be changed.');

async function readJson(request) {
  const body = await request.text();
  if (body.length > MAX_JSON) throw new HttpError(413, 'too_big', 'That is too much data.');
  try { return JSON.parse(body || '{}') || {}; } catch { throw new HttpError(400, 'bad_json', 'Bad request.'); }
}

// ---------- access ----------
// Finds a report the user takes part in. Anyone else gets the same 404 as for a missing report.
async function loadReport(q, user, id, { lock = false } = {}) {
  const [r] = isId(id) ? await q(`select * from reports where id = $1 ${lock ? 'for update' : ''}`, [id]) : [];
  if (!r) throw notFound();
  const side = r.owner_id === user.id ? 'landlord' : r.tenant_id === user.id ? 'tenant' : null;
  if (!side) throw notFound();
  const subs = { in: {}, out: {} };
  for (const s of await q('select phase, side, data, submitted_at from submissions where report_id = $1', [id])) {
    subs[s.phase][s.side] = { data: s.data, at: s.submitted_at };
  }
  return { r, side, subs };
}
const touch = (q, id) => q('update reports set updated_at = now() where id = $1', [id]);
const landlordOnly = side => { if (side !== 'landlord') throw new HttpError(403, 'forbidden', 'Only the landlord can do that.'); };
// The move-out sheet carries the move-in results, so submitting it also closes move-in.
const landlordLocked = (subs, phase) => !!(subs[phase].landlord || (phase === 'in' && subs.out.landlord));
const sideLocked = (subs, side, phase) => (side === 'landlord' ? landlordLocked(subs, phase) : !!subs[phase].tenant);

async function describe(q, { r, side, subs }) {
  const people = await q('select id, username, name from users where id = $1 or id = $2', [r.owner_id, r.tenant_id]);
  const person = id => { const p = people.find(x => x.id === id); return p ? { username: p.username, name: p.name } : null; };
  const out = { id: r.id, side, subs, rev: r.rev, updatedAt: r.updated_at, tenant: person(r.tenant_id), landlord: person(r.owner_id) };
  if (side === 'landlord') {
    out.data = r.data;
    const [inv] = await q(`select expires_at from invites where report_id = $1 and kind = 'join' and expires_at > now()`, [r.id]);
    out.inviteExpires = inv ? inv.expires_at : null;
  } else {
    out.responses = {};
    for (const x of await q('select phase, data, rev from responses where report_id = $1', [r.id])) out.responses[x.phase] = { data: x.data, rev: x.rev };
  }
  return out;
}

// ---------- accounts ----------
async function createUser(q, { username, name, password, role }) {
  const hash = await hashPassword(checkPassword(password));
  const [u] = await q(
    'insert into users (username, name, role, password_hash) values ($1, $2, $3, $4) on conflict (username) do nothing returning *',
    [checkUsername(username), String(name || '').trim().slice(0, 100), role, hash],
  );
  if (!u) throw new HttpError(409, 'username_taken', 'That username is taken. Choose another one.');
  return u;
}

async function setup(request, token) {
  const hash = hashToken(token);
  const usable = async q => hash === SETUP_HASH && !(await q('select 1 from used_setup_links where token_hash = $1', [hash])).length;
  const bad = () => new HttpError(410, 'bad_link', 'This setup link has already been used or is not valid.');
  if (request.method === 'GET') {
    if (!await usable(query)) throw bad();
    return json({ kind: 'setup' });
  }
  const body = await readJson(request);
  const user = await transaction(async q => {
    await q('select pg_advisory_xact_lock(727275)');
    if (!await usable(q)) throw bad();
    await q('insert into used_setup_links (token_hash) values ($1)', [hash]);
    const [existing] = await q(`select * from users where role = 'landlord'`);
    if (!existing) return createUser(q, { ...body, role: 'landlord' });
    // A fresh setup link is how a landlord who forgot the password gets back in.
    const username = checkUsername(body.username);
    if ((await q('select 1 from users where username = $1 and id <> $2', [username, existing.id])).length) throw new HttpError(409, 'username_taken', 'That username is taken. Choose another one.');
    await q('delete from sessions where user_id = $1', [existing.id]);
    const [u] = await q(`update users set username = $2, password_hash = $3, name = coalesce(nullif($4, ''), name) where id = $1 returning *`,
      [existing.id, username, await hashPassword(checkPassword(body.password)), String(body.name || '').trim().slice(0, 100)]);
    return u;
  });
  return json({ user: publicUser(user) }, 200, { 'Set-Cookie': await startSession(request, user.id) });
}

async function invite(request, token) {
  const find = async (q, lock) => {
    const [i] = await q(`select * from invites where token_hash = $1 and expires_at > now() ${lock ? 'for update' : ''}`, [hashToken(token)]);
    if (!i) throw new HttpError(410, 'bad_link', 'This link has expired or was already used. Ask your landlord for a new one.');
    return i;
  };
  if (request.method === 'GET') {
    const i = await find(query);
    if (i.kind === 'reset') return json({ kind: 'reset', username: (await query('select username from users where id = $1', [i.user_id]))[0].username });
    const [r] = await query(`select r.data->>'address' as address, u.name, u.username from reports r join users u on u.id = r.owner_id where r.id = $1`, [i.report_id]);
    return json({ kind: 'join', address: r.address, landlord: r.name || r.username });
  }
  const body = await readJson(request);
  const me = await currentUser(request);
  const { user, reportId } = await transaction(async q => {
    const i = await find(q, true);
    await q('delete from invites where token_hash = $1', [i.token_hash]);
    if (i.kind === 'reset') {
      const hash = await hashPassword(checkPassword(body.password));
      await q('delete from sessions where user_id = $1', [i.user_id]);
      const [u] = await q('update users set password_hash = $2 where id = $1 returning *', [i.user_id, hash]);
      return { user: u, reportId: null };
    }
    let u;
    if (body.useCurrent) {
      if (!me) throw new HttpError(401, 'signed_out', 'Please sign in.');
      if (me.role !== 'tenant') throw new HttpError(400, 'is_landlord', 'You are signed in as the landlord. Sign out first, or send this link to your tenant.');
      u = me;
    } else {
      u = await createUser(q, { ...body, role: 'tenant' });
    }
    const joined = await q('update reports set tenant_id = $2, updated_at = now() where id = $1 and tenant_id is null returning id', [i.report_id, u.id]);
    if (!joined.length) throw new HttpError(409, 'has_tenant', 'Someone has already joined this report.');
    return { user: u, reportId: i.report_id };
  });
  return json({ user: publicUser(user), reportId }, 200, { 'Set-Cookie': await startSession(request, user.id) });
}

// ---------- reports ----------
// Just enough for the app to know which reports to fetch again.
async function listReports(user) {
  const rows = await query('select id, updated_at from reports where owner_id = $1 or tenant_id = $1', [user.id]);
  return json({ reports: rows.map(r => ({ id: r.id, updatedAt: r.updated_at })) });
}

const conflict = async (q, ctx) => new HttpError(409, 'conflict', 'This was changed on another device.', { current: await describe(q, ctx) });

async function saveReport(request, user, id) {
  const body = await readJson(request);
  const data = cleanReport({ ...body.data, id });
  if (!isId(id) || !data.sections.length) throw new HttpError(400, 'bad_report', 'That report could not be read.');
  return transaction(async q => {
    if (!body.rev) {
      if (user.role !== 'landlord') throw new HttpError(403, 'forbidden', 'Only the landlord can create reports.');
      const made = await q('insert into reports (id, owner_id, data) values ($1, $2, $3) on conflict (id) do nothing returning rev', [id, user.id, data]);
      if (made.length) return json({ rev: 1 });
    }
    const ctx = await loadReport(q, user, id, { lock: true });
    landlordOnly(ctx.side);
    if (ctx.r.rev !== body.rev) throw await conflict(q, ctx);
    const [u] = await q('update reports set data = $2, rev = rev + 1, updated_at = now() where id = $1 returning rev', [id, data]);
    return json({ rev: u.rev });
  });
}

async function saveResponse(request, user, id, phase) {
  const body = await readJson(request);
  const data = cleanResponse(body.data);
  return transaction(async q => {
    const ctx = await loadReport(q, user, id, { lock: true });
    if (ctx.side !== 'tenant') throw new HttpError(403, 'forbidden', 'Only the tenant can do that.');
    if (ctx.subs[phase].tenant) throw locked();
    if (!ctx.subs[phase].landlord) throw new HttpError(409, 'not_ready', 'The landlord has reopened this inspection. You can carry on once they submit it again.');
    const [existing] = await q('select rev from responses where report_id = $1 and phase = $2', [id, phase]);
    if ((existing ? existing.rev : 0) !== (body.rev || 0)) throw await conflict(q, ctx);
    const [u] = await q(`insert into responses (report_id, phase, data) values ($1, $2, $3)
      on conflict (report_id, phase) do update set data = excluded.data, rev = responses.rev + 1 returning rev`, [id, phase, data]);
    await touch(q, id);
    return json({ rev: u.rev });
  });
}

async function submit(request, user, id, phase) {
  const { rev } = await readJson(request);
  return transaction(async q => {
    const ctx = await loadReport(q, user, id, { lock: true });
    const { r, side, subs } = ctx;
    if (sideLocked(subs, side, phase)) throw locked();
    let data, entries, sign;
    if (side === 'landlord') {
      if (r.rev !== rev) throw await conflict(q, ctx);
      data = r.data;
      // The tenant must not see move-out notes that are still being written.
      if (phase === 'in') {
        const { outLandlord, outTenant, ...inSigns } = data.footer.sign;
        data = { ...data, phases: { in: data.phases.in, out: { date: '', entries: {} } }, footer: { ...data.footer, waterOut: '', sign: inSigns } };
      }
      entries = data.phases[phase].entries;
      sign = data.footer.sign[`${phase}Landlord`];
      if (!data.address.trim()) throw new HttpError(400, 'no_address', 'Add the address first.');
    } else {
      if (!subs[phase].landlord) throw new HttpError(409, 'not_ready', 'The landlord has not submitted this inspection yet.');
      const [resp] = await q('select data, rev from responses where report_id = $1 and phase = $2', [id, phase]);
      if (!resp || resp.rev !== rev) throw await conflict(q, ctx);
      data = resp.data;
      entries = data.entries;
      sign = data.sign;
    }
    if (!sign || !sign.name.trim() || !sign.image) throw new HttpError(400, 'no_signature', 'Add your name and signature first.');
    const wanted = Object.values(entries).flatMap(e => e.photos);
    const have = await q('select id from photos where report_id = $1 and phase = $2 and side = $3 and id = any($4)', [id, phase, side, wanted]);
    if (have.length !== new Set(wanted).size) throw new HttpError(409, 'photos_missing', 'Some photos have not finished uploading. Wait a moment and try again.');
    await q('insert into submissions (report_id, phase, side, user_id, data) values ($1, $2, $3, $4, $5)', [id, phase, side, user.id, data]);
    await touch(q, id);
    return json(await describe(q, await loadReport(q, user, id)));
  });
}

async function reopen(user, id, phase) {
  return transaction(async q => {
    const { side, subs } = await loadReport(q, user, id, { lock: true });
    landlordOnly(side);
    if (subs[phase].tenant || (phase === 'in' && subs.out.landlord)) throw locked();
    await q(`delete from submissions where report_id = $1 and phase = $2 and side = 'landlord'`, [id, phase]);
    await touch(q, id);
    return json(await describe(q, await loadReport(q, user, id)));
  });
}

// ---------- tenant access ----------
async function makeLink(q, kind, reportId, userId) {
  const token = newToken();
  if (kind === 'join') await q(`delete from invites where kind = 'join' and report_id = $1`, [reportId]);
  else await q(`delete from invites where kind = 'reset' and user_id = $1`, [userId]);
  await q(`insert into invites (token_hash, kind, report_id, user_id, expires_at) values ($1, $2, $3, $4, now() + $5 * interval '1 day')`,
    [hashToken(token), kind, reportId, userId, kind === 'join' ? INVITE_DAYS : 2]);
  return json({ token });
}

async function tenantAccess(user, id, action) {
  return transaction(async q => {
    const { r, side, subs } = await loadReport(q, user, id, { lock: true });
    landlordOnly(side);
    if (action === 'invite') {
      if (r.tenant_id) throw new HttpError(409, 'has_tenant', 'A tenant has already joined this report.');
      await touch(q, id);
      return makeLink(q, 'join', id, null);
    }
    if (!r.tenant_id) throw notFound();
    if (action === 'reset-link') return makeLink(q, 'reset', null, r.tenant_id);
    if (subs.in.tenant || subs.out.tenant) throw new HttpError(409, 'locked', 'The tenant has submitted a report, so they can no longer be removed.');
    await q('delete from responses where report_id = $1', [id]);
    await q(`delete from photos where report_id = $1 and side = 'tenant'`, [id]);
    await q('update reports set tenant_id = null, updated_at = now() where id = $1', [id]);
    return json(await describe(q, await loadReport(q, user, id)));
  });
}

// ---------- photos ----------
async function putPhoto(request, user, reportId, phase, itemId, photoId) {
  if (!isId(itemId) || !isId(photoId)) throw notFound();
  const bytes = Buffer.from(await request.arrayBuffer());
  if (bytes.length > MAX_PHOTO) throw new HttpError(413, 'too_big', 'That photo is too large.');
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw new HttpError(400, 'bad_photo', 'Only JPEG photos can be stored.');
  return transaction(async q => {
    const { side, subs } = await loadReport(q, user, reportId, { lock: true });
    const [old] = await q('select report_id, side from photos where id = $1', [photoId]);
    if (old) { // a retry after a lost reply
      if (old.report_id !== reportId || old.side !== side) throw notFound();
      return json({ ok: true });
    }
    if (sideLocked(subs, side, phase)) throw locked();
    if (side === 'tenant' && !subs[phase].landlord) throw new HttpError(409, 'not_ready', 'The landlord has not submitted this inspection yet.');
    const [{ n }] = await q('select count(*)::int as n from photos where report_id = $1 and side = $2', [reportId, side]);
    if (n >= MAX_PHOTOS_PER_SIDE) throw new HttpError(409, 'photo_limit', `A report can hold ${MAX_PHOTOS_PER_SIDE} photos from each person.`);
    await q('insert into photos (id, report_id, phase, side, item_id, bytes) values ($1, $2, $3, $4, $5, $6)', [photoId, reportId, phase, side, itemId, bytes]);
    return json({ ok: true });
  });
}

async function photo(request, user, photoId) {
  const [p] = isId(photoId) ? await query('select id, report_id, phase, side from photos where id = $1', [photoId]) : [];
  if (!p) throw notFound();
  if (request.method === 'DELETE') {
    return transaction(async q => {
      const { side, subs } = await loadReport(q, user, p.report_id, { lock: true });
      if (side !== p.side) throw notFound();
      if (sideLocked(subs, side, p.phase)) throw locked();
      await q('delete from photos where id = $1', [photoId]);
      return json({ ok: true });
    });
  }
  const { side, subs } = await loadReport(query, user, p.report_id);
  // Your own photos always; the other person's only once they have submitted them.
  if (side !== p.side && !sideLocked(subs, p.side, p.phase)) throw notFound();
  const [{ bytes }] = await query('select bytes from photos where id = $1', [photoId]);
  return new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'" } });
}

// ---------- routing ----------
async function route(request) {
  const url = new URL(request.url);
  const path = /^\/api(\/index)?\/?$/.test(url.pathname) ? url.searchParams.get('p') || '' : url.pathname.replace(/^\/api\//, '');
  const [a, b, c, d, e, f] = path.split('/').filter(Boolean);
  const m = request.method;

  if (!databaseUrl()) throw new HttpError(503, 'no_database', 'The database is not connected yet.');
  if (m !== 'GET') {
    // Only this site's own pages may change anything.
    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host;
    if (!origin || new URL(origin).host !== host) throw new HttpError(403, 'bad_origin', 'Request blocked.');
  }

  if (a === 'login' && m === 'POST') {
    const body = await readJson(request);
    const ip = (request.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
    const user = await checkLogin(body.username, body.password, ip);
    return json({ user: publicUser(user) }, 200, { 'Set-Cookie': await startSession(request, user.id) });
  }
  if (a === 'logout' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': await endSession(request) });
  if (a === 'setup' && b && (m === 'GET' || m === 'POST')) return setup(request, b);
  if (a === 'invite' && b && (m === 'GET' || m === 'POST')) return invite(request, b);

  const user = await currentUser(request);
  if (!user) throw new HttpError(401, 'signed_out', 'Please sign in.');
  if (a === 'me' && m === 'GET') return json({ user: publicUser(user) });
  if (a === 'password' && m === 'POST') {
    const body = await readJson(request);
    await checkLogin(user.username, body.current, `change:${user.id}`);
    await query('update users set password_hash = $2 where id = $1', [user.id, await hashPassword(checkPassword(body.password))]);
    await query('delete from sessions where user_id = $1', [user.id]);
    return json({ ok: true }, 200, { 'Set-Cookie': await startSession(request, user.id) });
  }
  if (a === 'reports' && !b && m === 'GET') return listReports(user);
  if (a === 'reports' && b) {
    if (!c && m === 'GET') return json(await transaction(async q => describe(q, await loadReport(q, user, b))));
    if (!c && m === 'PUT') return saveReport(request, user, b);
    if (!c && m === 'DELETE') {
      landlordOnly((await loadReport(query, user, b)).side);
      await query('delete from reports where id = $1', [b]);
      return json({ ok: true });
    }
    if (['invite', 'reset-link', 'remove-tenant'].includes(c) && m === 'POST') return tenantAccess(user, b, c);
    if (PHASES.includes(d)) {
      if (c === 'response' && m === 'PUT') return saveResponse(request, user, b, d);
      if (c === 'submit' && m === 'POST') return submit(request, user, b, d);
      if (c === 'reopen' && m === 'POST') return reopen(user, b, d);
      if (c === 'photos' && m === 'PUT') return putPhoto(request, user, b, d, e, f);
    }
  }
  if (a === 'photos' && (m === 'GET' || m === 'DELETE')) return photo(request, user, b);
  throw notFound();
}

export default {
  async fetch(request) {
    try {
      return await route(request);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.code, message: err.message, ...err.extra }, err.status);
      console.error(err);
      return json({ error: 'server', message: 'Something went wrong on the server. Try again.' }, 500);
    }
  },
};
