/*
  Un PostgreSQL vero (PGlite) con intorno il minimo che Supabase dà già pronto:
  ruoli, auth.uid(), archivio, realtime.send. Sopra girano le migrazioni vere,
  senza modifiche. Quello che qui è finto è solo in PLATFORM.
*/
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const MIGRATIONS = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url));

const PLATFORM = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; create schema storage; create schema realtime;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub', '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  create table realtime.messages (id bigint generated always as identity primary key, payload jsonb, event text, topic text, private boolean, at timestamptz default now());
  create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql security definer as $$
    insert into realtime.messages (payload, event, topic, private) values ($1, $2, $3, $4) $$;
  grant usage on schema public, auth, storage, realtime to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  create publication supabase_realtime;
  -- Come nei progetti Supabase nuovi: le tabelle di «public» non sono esposte da sole.
`;

export async function migrations() {
  const names = (await readdir(MIGRATIONS)).filter((n) => n.endsWith('.sql')).sort();
  return Promise.all(names.map(async (name) => ({ name, sql: await readFile(MIGRATIONS + name, 'utf8') })));
}

export async function createDatabase({ dataDir } = {}) {
  const db = new PGlite(dataDir);
  await db.waitReady;
  await db.exec(PLATFORM);
  for (const m of await migrations()) {
    try { await db.exec(m.sql); } catch (e) { e.message = `${m.name}: ${e.message}`; throw e; }
  }
  return wrap(db);
}

/* Una richiesta come la farebbe PostgREST: transazione, ruolo, intestazioni. */
export function wrap(db) {
  const as = (who, run, headers = {}) => db.transaction(async (tx) => {
    const role = who ? 'authenticated' : 'anon';
    await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('request.headers', $2, true)`, [who ? JSON.stringify({ sub: who, role }) : '', JSON.stringify(headers)]);
    await tx.exec(`set local role ${role}`);
    return run(tx);
  });
  return {
    db,
    as,
    sql: async (q, p) => (await db.query(q, p)).rows,
    user: async (email = `${randomUUID()}@esempio.test`) => (await db.query('insert into auth.users (email) values ($1) returning id', [email])).rows[0].id,
    select: async (who, q, p) => (await as(who, (tx) => tx.query(q, p))).rows,
    rpc: (who, name, args = {}, headers) => as(who, async (tx) => {
      if (!/^[a-z_]+$/.test(name)) throw new Error('nome');
      const keys = Object.keys(args).filter((k) => args[k] !== undefined);
      const res = await tx.query(`select to_jsonb(x) as v from public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) x`, keys.map((k) => {
        const v = args[k];
        return v && typeof v === 'object' && !(Array.isArray(v) && /ids|keys|removed/.test(k)) ? JSON.stringify(v) : v;
      }));
      return res.rows[0]?.v ?? null;
    }, headers),
    close: () => db.close(),
  };
}
