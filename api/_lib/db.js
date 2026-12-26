// Postgres access. Works with any Postgres; on Vercel, DATABASE_URL comes from the free Neon integration.
import pg from 'pg';

const SCHEMA = `
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (username = lower(username)),
  name text not null default '',
  role text not null check (role in ('landlord', 'tenant')),
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create table if not exists used_setup_links (
  token_hash text primary key,
  used_at timestamptz not null default now()
);
create table if not exists reports (
  id text primary key,
  owner_id uuid not null references users on delete cascade,
  tenant_id uuid references users on delete set null,
  data jsonb not null,
  rev int not null default 1,
  updated_at timestamptz not null default now()
);
create index if not exists reports_owner on reports (owner_id);
create index if not exists reports_tenant on reports (tenant_id);
create table if not exists invites (
  token_hash text primary key,
  kind text not null check (kind in ('join', 'reset')),
  report_id text references reports on delete cascade,
  user_id uuid references users on delete cascade,
  expires_at timestamptz not null
);
create table if not exists responses (
  report_id text not null references reports on delete cascade,
  phase text not null check (phase in ('in', 'out')),
  data jsonb not null,
  rev int not null default 1,
  primary key (report_id, phase)
);
create table if not exists submissions (
  report_id text not null references reports on delete cascade,
  phase text not null check (phase in ('in', 'out')),
  side text not null check (side in ('landlord', 'tenant')),
  user_id uuid references users on delete set null,
  data jsonb not null,
  submitted_at timestamptz not null default now(),
  primary key (report_id, phase, side)
);
create table if not exists photos (
  id text primary key,
  report_id text not null references reports on delete cascade,
  phase text not null check (phase in ('in', 'out')),
  side text not null check (side in ('landlord', 'tenant')),
  item_id text not null,
  bytes bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists photos_report on photos (report_id, side, phase);
create table if not exists login_failures (
  key text not null,
  at timestamptz not null default now()
);
create index if not exists login_failures_key on login_failures (key, at);
`;

let pool = null;
let ready = null;

export function databaseUrl() {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

async function connect() {
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl(), max: 5, idleTimeoutMillis: 5000 });
    pool.on('error', () => {}); // idle connection dropped; the next query opens a new one
  }
  if (!ready) {
    ready = (async () => {
      const c = await pool.connect();
      try {
        await c.query('begin');
        await c.query('select pg_advisory_xact_lock(727274)'); // two cold starts must not race
        await c.query(SCHEMA);
        await c.query('commit');
      } catch (err) {
        await c.query('rollback').catch(() => {});
        throw err;
      } finally {
        c.release();
      }
    })().catch(err => { ready = null; throw err; });
  }
  await ready;
  return pool;
}

export async function query(text, params) {
  return (await (await connect()).query(text, params)).rows;
}

export async function transaction(fn) {
  const c = await (await connect()).connect();
  const q = async (text, params) => (await c.query(text, params)).rows;
  try {
    await c.query('begin');
    const out = await fn(q);
    await c.query('commit');
    return out;
  } catch (err) {
    await c.query('rollback').catch(() => {});
    throw err;
  } finally {
    c.release();
  }
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = null; ready = null;
}
