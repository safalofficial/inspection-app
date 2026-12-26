// Runs the API against a real Postgres. Needs an empty database:
//   TEST_DATABASE_URL=postgres://localhost/inspection_test npm test
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHash } from 'node:crypto';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || '';
process.env.SETUP_HASH = createHash('sha256').update('setup-token').digest('hex');
const { default: app } = await import('../api/index.js');
const { query, closeDb } = await import('../api/_lib/db.js');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const SIGN = { name: 'Someone', date: '2026-12-26', image: 'data:image/png;base64,AAAA' };

function client({ origin = 'http://app.test', ip = '1.1.1.1' } = {}) {
  let cookie = '';
  return async (method, path, body) => {
    const headers = { host: 'app.test', cookie, 'x-forwarded-for': ip };
    if (origin) headers.origin = origin;
    const res = await app.fetch(new Request(`http://app.test/api/index?p=${encodeURIComponent(path)}`, {
      method, headers, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    }));
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type');
    return { status: res.status, set, body: type === 'application/json' ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
}
const report = (id, extra = {}) => ({
  id, address: '1 Test St', postcode: '5000', phase: 'in',
  sections: [{ id: 'kitchen', name: 'Kitchen', items: [{ id: 'oven', name: 'Oven', kind: 'item' }] }],
  phases: {
    in: { date: '2026-12-26', entries: { oven: { l: ['C'], t: [], comment: 'Fine', photos: ['lp1'] } } },
    out: { date: '', entries: { oven: { l: ['D'], t: [], comment: 'secret move-out draft', photos: [] } } },
  },
  footer: { waterIn: '1', waterOut: '9', keys: '2', manuals: true, brochure: true, sign: { inLandlord: SIGN, outLandlord: SIGN } },
  ...extra,
});

const landlord = client(), tenant = client(), stranger = client();
before(async () => {
  await query('truncate users, used_setup_links, login_failures cascade');
});
after(closeDb);

test('the setup link makes one landlord and only works once', async () => {
  assert.equal((await landlord('POST', 'setup/wrong', { username: 'boss', password: 'password1' })).status, 410);
  assert.equal((await landlord('POST', 'setup/setup-token', { username: 'boss', password: 'short' })).status, 400);
  const r = await landlord('POST', 'setup/setup-token', { username: 'Boss', name: 'Lee', password: 'password1' });
  assert.equal(r.status, 200);
  assert.match(r.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await stranger('POST', 'setup/setup-token', { username: 'evil', password: 'password1' })).status, 410);
  const [u] = await query('select password_hash from users');
  assert.ok(!u.password_hash.includes('password1'));
});

test('requests from other sites and signed-out visitors are refused', async () => {
  assert.equal((await client({ origin: 'http://evil.test' })('POST', 'login', { username: 'boss', password: 'password1' })).status, 403);
  assert.equal((await client({ origin: null })('POST', 'login', { username: 'boss', password: 'password1' })).status, 403);
  assert.equal((await stranger('GET', 'reports')).status, 401);
  assert.equal((await stranger('GET', 'reports/r1')).status, 401);
});

test('the full joint report, with each side only seeing what it should', async () => {
  assert.equal((await landlord('PUT', 'reports/r1', { data: report('r1'), rev: 0 })).body.rev, 1);
  assert.equal((await landlord('POST', 'reports/r1/submit/in', { rev: 1 })).body.error, 'photos_missing');
  assert.equal((await landlord('PUT', 'reports/r1/photos/in/oven/lp1', Buffer.from('<svg>'))).status, 400);
  assert.equal((await landlord('PUT', 'reports/r1/photos/in/oven/lp1', JPEG)).status, 200);
  assert.equal((await landlord('PUT', 'reports/r1/photos/in/oven/lp1', JPEG)).status, 200, 'a retry is fine');

  const { token } = (await landlord('POST', 'reports/r1/invite')).body;
  assert.deepEqual((await tenant('GET', `invite/${token}`)).body, { kind: 'join', address: '1 Test St', landlord: 'Lee' });
  assert.equal((await tenant('POST', `invite/${token}`, { username: 'BOSS', password: 'password2' })).status, 409);
  assert.equal((await tenant('POST', `invite/${token}`, { username: 'renter', name: 'Sam', password: 'password2' })).body.reportId, 'r1');
  assert.equal((await stranger('POST', `invite/${token}`, { username: 'other', password: 'password3' })).status, 410);

  // Before the landlord submits, the tenant sees nothing of the draft.
  let seen = await tenant('GET', 'reports/r1');
  assert.ok(!JSON.stringify(seen.body).includes('Fine'));
  assert.equal((await tenant('GET', 'photos/lp1')).status, 404);
  assert.equal((await tenant('PUT', 'reports/r1', { data: report('r1'), rev: 1 })).status, 403);
  assert.equal((await tenant('POST', 'reports/r1/reopen/in')).status, 403);
  assert.equal((await tenant('POST', 'reports/r1/invite')).status, 403);
  assert.equal((await tenant('DELETE', 'reports/r1')).status, 403);
  assert.equal((await tenant('PUT', 'reports/own', { data: report('own'), rev: 0 })).status, 403);

  assert.equal((await landlord('POST', 'reports/r1/submit/in', { rev: 1 })).status, 200);
  seen = await tenant('GET', 'reports/r1');
  assert.equal(seen.body.subs.in.landlord.data.phases.in.entries.oven.comment, 'Fine');
  assert.ok(!JSON.stringify(seen.body).includes('secret'), 'move-out draft stays private');
  assert.equal((await tenant('GET', 'photos/lp1')).status, 200);
  assert.equal((await tenant('DELETE', 'photos/lp1')).status, 404);
  assert.equal((await landlord('DELETE', 'photos/lp1')).body.error, 'locked');

  // The tenant answers. The landlord cannot see it until it is submitted.
  const answers = { entries: { oven: { verdict: 'differ', t: ['D', '<b>'], comment: 'Greasy', photos: ['tp1'] }, __proto__: {} }, sign: SIGN };
  assert.equal((await tenant('PUT', 'reports/r1/response/in', { data: answers, rev: 0 })).body.rev, 1);
  assert.equal((await tenant('PUT', 'reports/r1/response/in', { data: answers, rev: 0 })).body.error, 'conflict');
  assert.equal((await tenant('PUT', 'reports/r1/photos/in/oven/tp1', JPEG)).status, 200);
  assert.ok(!JSON.stringify((await landlord('GET', 'reports/r1')).body).includes('Greasy'));
  assert.equal((await landlord('GET', 'photos/tp1')).status, 404);

  assert.equal((await tenant('POST', 'reports/r1/submit/in', { rev: 1 })).status, 200);
  const final = (await landlord('GET', 'reports/r1')).body.subs.in.tenant.data;
  assert.deepEqual(final.entries.oven, { verdict: 'differ', t: ['D'], comment: 'Greasy', photos: ['tp1'] });
  assert.equal((await landlord('GET', 'photos/tp1')).status, 200);

  // Final means final.
  assert.equal((await tenant('PUT', 'reports/r1/response/in', { data: answers, rev: 1 })).body.error, 'locked');
  assert.equal((await tenant('DELETE', 'photos/tp1')).body.error, 'locked');
  assert.equal((await tenant('PUT', 'reports/r1/photos/in/oven/tp2', JPEG)).body.error, 'locked');
  assert.equal((await landlord('POST', 'reports/r1/reopen/in')).body.error, 'locked');
  assert.equal((await landlord('POST', 'reports/r1/remove-tenant')).body.error, 'locked');
});

test('a tenant cannot reach another report, and signature is required', async () => {
  await landlord('PUT', 'reports/r2', { data: report('r2', { footer: {} }), rev: 0 });
  assert.equal((await tenant('GET', 'reports/r2')).status, 404);
  assert.equal((await tenant('PUT', 'reports/r2/photos/in/oven/x1', JPEG)).status, 404);
  assert.equal((await landlord('PUT', 'reports/r2/photos/in/oven/tp1', JPEG)).status, 404, 'cannot claim another report\'s photo');
  assert.equal((await landlord('POST', 'reports/r2/submit/in', { rev: 1 })).body.error, 'no_signature');
});

test('the landlord can reopen until the tenant submits', async () => {
  await landlord('PUT', 'reports/r3', { data: report('r3', { phases: { in: { entries: {} }, out: { entries: {} } } }), rev: 0 });
  assert.equal((await landlord('POST', 'reports/r3/submit/in', { rev: 1 })).status, 200);
  const { token } = (await landlord('POST', 'reports/r3/invite')).body;
  assert.equal((await landlord('POST', `invite/${token}`, { useCurrent: true })).body.error, 'is_landlord');
  assert.equal((await tenant('POST', `invite/${token}`, { useCurrent: true })).body.reportId, 'r3', 'a refused try does not use up the link');
  assert.equal((await landlord('POST', 'reports/r3/reopen/in')).status, 200);
  assert.equal((await tenant('PUT', 'reports/r3/response/in', { data: { entries: {} }, rev: 0 })).body.error, 'not_ready');
  assert.equal((await landlord('POST', 'reports/r3/remove-tenant')).status, 200);
  assert.equal((await tenant('GET', 'reports/r3')).status, 404);
});

test('reset links, password changes and sign-out end old sessions', async () => {
  const { token } = (await landlord('POST', 'reports/r1/reset-link')).body;
  const fresh = client();
  assert.equal((await fresh('POST', `invite/${token}`, { password: 'password9' })).status, 200);
  assert.equal((await tenant('GET', 'me')).status, 401);
  assert.equal((await tenant('POST', 'login', { username: 'renter', password: 'password2' })).status, 401);
  assert.equal((await tenant('POST', 'login', { username: 'Renter ', password: 'password9' })).status, 200);
  assert.equal((await tenant('POST', 'password', { current: 'nope', password: 'password10' })).status, 401);
  assert.equal((await tenant('POST', 'password', { current: 'password9', password: 'password10' })).status, 200);
  assert.equal((await fresh('GET', 'me')).status, 401);
  assert.equal((await tenant('GET', 'me')).status, 200);
  await tenant('POST', 'logout');
  assert.equal((await tenant('GET', 'me')).status, 401);
});

test('password guessing is slowed down', async () => {
  const guesser = client({ ip: '9.9.9.9' });
  for (let i = 0; i < 10; i++) assert.equal((await guesser('POST', 'login', { username: 'renter', password: 'guess' + i })).status, 401);
  assert.equal((await guesser('POST', 'login', { username: 'renter', password: 'password10' })).status, 429);
  assert.equal((await guesser('POST', 'login', { username: 'boss', password: 'password1' })).status, 429);
});
