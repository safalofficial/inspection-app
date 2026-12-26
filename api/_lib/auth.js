// Usernames and passwords, kept in our own database. No outside login service.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { query } from './db.js';

const scryptAsync = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const SESSION_DAYS = 30;
const COOKIE = 'inspection_session';
const MAX_FAILURES = 10; // per username and per address, in 15 minutes

export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    Object.assign(this, { status, code, extra });
  }
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = t => createHash('sha256').update(String(t)).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64, COST);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
async function verifyPassword(password, stored) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, 'base64'), expected.length, COST), expected);
}
// Checked when the username is unknown, so a wrong username takes as long as a wrong password.
const DUMMY = hashPassword(randomBytes(16).toString('hex'));

export function checkUsername(v) {
  const u = String(v || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._@+-]{2,59}$/.test(u)) throw new HttpError(400, 'bad_username', 'Usernames need 3 to 60 letters or numbers, with no spaces.');
  return u;
}
export function checkPassword(v) {
  if (typeof v !== 'string' || v.length < 8) throw new HttpError(400, 'bad_password', 'Passwords need at least 8 characters.');
  if (v.length > 200) throw new HttpError(400, 'bad_password', 'That password is too long.');
  return v;
}

export async function checkLogin(username, password, ip) {
  const keys = [`user:${String(username || '').trim().toLowerCase().slice(0, 80)}`, `ip:${ip}`];
  await query(`delete from login_failures where at < now() - interval '15 minutes'`);
  const counts = await query('select key, count(*)::int as n from login_failures where key = any($1) group by key', [keys]);
  if (counts.some(c => c.n >= MAX_FAILURES)) throw new HttpError(429, 'too_many', 'Too many wrong passwords. Try again in 15 minutes.');
  const [user] = await query('select * from users where username = $1', [keys[0].slice(5)]);
  const ok = await verifyPassword(String(password || '').slice(0, 200), user ? user.password_hash : await DUMMY);
  if (!user || !ok) {
    await query('insert into login_failures (key) values ($1), ($2)', keys);
    throw new HttpError(401, 'bad_login', 'Wrong username or password.');
  }
  await query('delete from login_failures where key = $1', [keys[0]]);
  return user;
}

const cookie = (request, value, maxAge) => {
  const secure = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https' || process.env.VERCEL;
  return `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
};
export async function startSession(request, userId) {
  const token = newToken();
  await query('delete from sessions where expires_at < now()');
  await query(`insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + $3 * interval '1 day')`, [hashToken(token), userId, SESSION_DAYS]);
  return cookie(request, token, SESSION_DAYS * 86400);
}
function readCookie(request) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`).exec(request.headers.get('cookie') || '');
  return m ? m[1] : '';
}
export async function endSession(request) {
  const token = readCookie(request);
  if (token) await query('delete from sessions where token_hash = $1', [hashToken(token)]);
  return cookie(request, '', 0);
}
export async function currentUser(request) {
  const token = readCookie(request);
  if (!token) return null;
  const [user] = await query('select u.* from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now()', [hashToken(token)]);
  return user || null;
}
