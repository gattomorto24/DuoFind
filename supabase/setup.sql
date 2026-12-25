-- DuoFind Remote: tutte le migrazioni in un file, da incollare nell'SQL Editor di Supabase.
-- Lo crea «npm run setup-sql» (tests/remote): non si modifica a mano.
-- Si può rieseguire: non cancella dati.

begin;

-- ============================== 20261225000100_schema.sql

-- DuoFind Remote · 1/5 · tabelle, vincoli, indici.
-- Si può rieseguire: non cancella e non sovrascrive dati.

create schema if not exists private;
revoke all on schema private from public;

-- ------------------------------------------------------------ Preferenze

create table if not exists public.user_settings (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  retention_days integer not null default 30 check (retention_days between 7 and 365),
  artifact_hours integer not null default 24 check (artifact_hours between 1 and 168),
  notify jsonb not null default '{}'::jsonb check (jsonb_typeof(notify) = 'object'),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------ Computer

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  os text not null default '' check (char_length(os) <= 80),
  browser text not null default '' check (char_length(browser) <= 80),
  app_version text not null default '' check (char_length(app_version) <= 20),
  capabilities jsonb not null default '{}'::jsonb,
  connection text not null default 'offline' check (connection in ('online', 'offline')),
  heartbeat_seconds integer not null default 30 check (heartbeat_seconds between 15 and 300),
  current_session_id uuid,
  last_seen_at timestamptz,
  registered_at timestamptz not null default now(),
  revoked_at timestamptz
);
create index if not exists devices_owner_idx on public.devices (owner_id, registered_at);
create index if not exists devices_online_idx on public.devices (last_seen_at) where connection = 'online';

-- Segreti e codici: fuori dallo schema esposto. Si conserva solo l'impronta SHA-256.
create table if not exists private.device_secrets (
  device_id uuid primary key references public.devices (id) on delete cascade,
  secret_hash text not null,
  wake_topic text not null unique,
  window_start timestamptz not null default now(),
  window_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists private.pairing_codes (
  code_hash text primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  device_id uuid references public.devices (id) on delete set null
);
create index if not exists pairing_codes_owner_idx on private.pairing_codes (owner_id);

create table if not exists private.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  primary key (bucket, window_start)
);

create table if not exists private.config (key text primary key, value text not null);

-- ------------------------------------------------------------ Sessioni

create table if not exists public.sessions (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  status text not null default 'idle' check (status in ('idle', 'processing', 'paused', 'waiting', 'attention', 'error', 'ended')),
  engine text not null default 'idle' check (engine in ('idle', 'running', 'stalled', 'blocked')),
  operation text check (char_length(operation) <= 200),
  job_id uuid,
  marketplaces text[] not null default '{}',
  activity jsonb not null default '{}'::jsonb,
  progress jsonb not null default '{}'::jsonb,
  attention jsonb,
  last_error text check (char_length(last_error) <= 500),
  last_error_at timestamptz,
  engine_event_at timestamptz,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists sessions_owner_idx on public.sessions (owner_id, updated_at desc);
create index if not exists sessions_device_idx on public.sessions (device_id, started_at desc);

-- ------------------------------------------------------------ Code

create table if not exists public.jobs (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  session_id uuid references public.sessions (id) on delete set null,
  origin text not null default 'remote' check (origin in ('remote', 'local')),
  type text not null check (type in ('publish', 'prepare', 'sync', 'verify')),
  title text not null default '' check (char_length(title) <= 120),
  status text not null default 'queued'
    check (status in ('queued', 'preparing', 'running', 'paused', 'attention', 'completed', 'failed', 'cancelled')),
  priority smallint not null default 1 check (priority between 0 and 2),
  position double precision not null default extract(epoch from clock_timestamp()),
  auto_start boolean not null default true,
  run_at timestamptz,
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  phase text check (char_length(phase) <= 200),
  total integer not null default 0 check (total >= 0),
  done integer not null default 0 check (done >= 0),
  failed integer not null default 0 check (failed >= 0),
  skipped integer not null default 0 check (skipped >= 0),
  attempts integer not null default 0 check (attempts >= 0),
  result jsonb,
  error text check (char_length(error) <= 500),
  attention jsonb,
  -- La chiave di idempotenza è scelta da chi crea il job: la stessa richiesta,
  -- ripetuta, non ne crea un secondo.
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  lease_token uuid,
  lease_expires_at timestamptz,
  delivered_at timestamptz,
  cancel_requested_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (owner_id, idempotency_key)
);
create index if not exists jobs_owner_idx on public.jobs (owner_id, created_at desc);
create index if not exists jobs_open_idx on public.jobs (owner_id, device_id, priority desc, position)
  where status not in ('completed', 'failed', 'cancelled');

create table if not exists public.job_items (
  job_id uuid not null references public.jobs (id) on delete cascade,
  item_key text not null check (char_length(item_key) between 1 and 120),
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  ordinal integer not null default 0,
  title text not null default '' check (char_length(title) <= 200),
  price_cents integer check (price_cents >= 0),
  category text check (char_length(category) <= 200),
  image_url text check (char_length(image_url) <= 500),
  images integer check (images >= 0),
  source text not null default 'ebay',
  target text not null default 'vinted',
  mode text check (mode in ('check', 'draft', 'publish')),
  status text not null default 'pending' check (status in ('pending', 'running', 'completed', 'failed', 'skipped', 'attention')),
  phase text check (char_length(phase) <= 40),
  problem jsonb,
  attempts integer not null default 0 check (attempts >= 0),
  source_url text check (char_length(source_url) <= 500),
  target_url text check (char_length(target_url) <= 500),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (job_id, item_key)
);
create index if not exists job_items_owner_idx on public.job_items (owner_id, updated_at desc);
create index if not exists job_items_problem_idx on public.job_items (owner_id, updated_at desc) where status in ('failed', 'attention');
create index if not exists job_items_done_idx on public.job_items (owner_id, finished_at desc) where status = 'completed';

-- Registro delle pubblicazioni: due computer dello stesso utente non
-- pubblicano lo stesso annuncio.
create table if not exists public.publications (
  owner_id uuid not null references auth.users (id) on delete cascade,
  target text not null default 'vinted',
  item_key text not null check (char_length(item_key) between 1 and 120),
  status text not null check (status in ('reserved', 'published', 'uncertain')),
  device_id uuid references public.devices (id) on delete set null,
  job_id uuid references public.jobs (id) on delete set null,
  target_url text check (char_length(target_url) <= 500),
  updated_at timestamptz not null default now(),
  primary key (owner_id, target, item_key)
);
create index if not exists publications_job_idx on public.publications (job_id);

-- ------------------------------------------------------------ Comandi

create table if not exists public.commands (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete cascade,
  type text not null check (type in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM',
    'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG')),
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending', 'acknowledged', 'executing', 'completed', 'failed', 'expired', 'cancelled')),
  result jsonb,
  error text check (char_length(error) <= 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  acknowledged_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists commands_owner_idx on public.commands (owner_id, created_at desc);
create index if not exists commands_open_idx on public.commands (device_id, created_at)
  where status in ('pending', 'acknowledged', 'executing');

-- ------------------------------------------------------------ Eventi, notifiche, schermate

create table if not exists public.events (
  id uuid primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete cascade,
  session_id uuid,
  job_id uuid,
  item_key text check (char_length(item_key) <= 120),
  level text not null default 'info' check (level in ('info', 'success', 'warning', 'error')),
  kind text not null check (char_length(kind) <= 60),
  message text not null check (char_length(message) <= 500),
  marketplace text check (char_length(marketplace) <= 20),
  data jsonb,
  at timestamptz not null,
  received_at timestamptz not null default now()
);
create index if not exists events_owner_idx on public.events (owner_id, at desc);
create index if not exists events_job_idx on public.events (job_id, at desc) where job_id is not null;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('job_started', 'job_completed', 'job_failed', 'intervention', 'device_offline', 'device_online', 'error')),
  level text not null default 'info' check (level in ('info', 'success', 'warning', 'error')),
  title text not null check (char_length(title) <= 160),
  body text not null default '' check (char_length(body) <= 500),
  device_id uuid references public.devices (id) on delete cascade,
  job_id uuid references public.jobs (id) on delete cascade,
  dedupe_key text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create unique index if not exists notifications_dedupe_idx on public.notifications (owner_id, dedupe_key);
create index if not exists notifications_owner_idx on public.notifications (owner_id, created_at desc);

create table if not exists public.artifacts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  job_id uuid references public.jobs (id) on delete set null,
  command_id uuid references public.commands (id) on delete set null,
  item_key text check (char_length(item_key) <= 120),
  kind text not null default 'screenshot' check (kind in ('screenshot')),
  reason text not null default 'request' check (reason in ('request', 'error')),
  path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'ready', 'deleted')),
  bytes integer check (bytes between 0 and 2097152),
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists artifacts_owner_idx on public.artifacts (owner_id, created_at desc);

-- ------------------------------------------------------------ Catalogo (solo i dati per scegliere)

create table if not exists public.catalog_items (
  device_id uuid not null references public.devices (id) on delete cascade,
  item_key text not null check (char_length(item_key) between 1 and 120),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) <= 200),
  price_cents integer check (price_cents >= 0),
  category text check (char_length(category) <= 200),
  store_categories text[] not null default '{}',
  image_url text check (char_length(image_url) <= 500),
  source_url text check (char_length(source_url) <= 500),
  state text not null default 'todo' check (state in ('todo', 'queued', 'review')),
  updated_at timestamptz not null default now(),
  primary key (device_id, item_key)
);
create index if not exists catalog_owner_idx on public.catalog_items (owner_id, device_id, title);

-- Categorie, valori ammessi e preferenze del computer. Tabella a parte: la riga
-- del computer cambia a ogni battito e deve restare piccola.
create table if not exists public.device_catalogs (
  device_id uuid primary key references public.devices (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  meta jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------ Notifiche push e registro di controllo

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  label text not null default '' check (char_length(label) <= 80),
  created_at timestamptz not null default now()
);
create index if not exists push_owner_idx on public.push_subscriptions (owner_id);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id) on delete cascade,
  actor text not null check (actor in ('user', 'device')),
  device_id uuid,
  action text not null check (char_length(action) <= 60),
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index if not exists audit_owner_idx on public.audit_log (owner_id, at desc);

-- ============================== 20261225000200_security.sql

-- DuoFind Remote · 2/5 · chi può leggere cosa.
-- Il sito legge solo le proprie righe (RLS). Nessuno scrive direttamente nelle
-- tabelle: ogni modifica passa dalle funzioni dei file 3 e 4, che controllano
-- identità, dati e limiti. «anon» non legge nessuna tabella.

do $$
declare t text;
begin
  foreach t in array array['user_settings', 'devices', 'sessions', 'jobs', 'job_items', 'publications', 'commands', 'events',
    'notifications', 'artifacts', 'catalog_items', 'device_catalogs', 'push_subscriptions', 'audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists "solo il proprietario legge" on public.%I', t);
    execute format('create policy "solo il proprietario legge" on public.%I for select to authenticated using (owner_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Difesa in più: anche con un permesso dato per sbaglio, queste tabelle restano chiuse.
alter table private.device_secrets enable row level security;
alter table private.pairing_codes enable row level security;
alter table private.rate_limits enable row level security;
alter table private.config enable row level security;
revoke all on all tables in schema private from public, anon, authenticated;

-- I permessi sulle funzioni si danno una per una alla fine del file 5.

-- ============================== 20261225000300_functions_web.sql

-- DuoFind Remote · 3/5 · funzioni chiamate dal sito (utente con accesso).

-- ------------------------------------------------------------ Aiuti

create or replace function private.require_user() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  return v;
end $$;

create or replace function private.invalid(p_message text) returns void
language plpgsql set search_path = '' as $$
begin raise exception '%', p_message using errcode = '22023'; end $$;

create or replace function private.sha256_hex(p text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;

-- Quante volte in una finestra di tempo. false = limite superato.
create or replace function private.hit(p_bucket text, p_max integer, p_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v integer; w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_seconds) * p_seconds);
begin
  insert into private.rate_limits as r (bucket, window_start) values (p_bucket, w)
  on conflict (bucket, window_start) do update set hits = r.hits + 1 returning r.hits into v;
  return v <= p_max;
end $$;

create or replace function private.limit_user(p_owner uuid, p_action text, p_max integer, p_seconds integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.hit(p_action || ':' || p_owner, p_max, p_seconds) then
    raise exception 'Troppe richieste: aspetta un momento e riprova.' using errcode = '54000';
  end if;
end $$;

create or replace function private.audit(p_owner uuid, p_actor text, p_device uuid, p_action text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (owner_id, actor, device_id, action, detail) values (p_owner, p_actor, p_device, p_action, coalesce(p_detail, '{}'::jsonb))
$$;

-- Il «campanello»: avvisa il computer che c'è qualcosa da ritirare. Il
-- messaggio è vuoto e il canale ha un nome casuale: non porta dati. Se
-- Realtime non risponde non succede niente, il computer passa da sé.
create or replace function private.wake(p_owner uuid, p_device uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t record;
begin
  for t in select s.wake_topic from private.device_secrets s join public.devices d on d.id = s.device_id
    where d.owner_id = p_owner and d.revoked_at is null and (p_device is null or d.id = p_device) loop
    begin
      perform realtime.send('{}'::jsonb, 'wake', t.wake_topic, false);
    exception when others then null;
    end;
  end loop;
end $$;

create or replace function private.own_device(p_owner uuid, p_device uuid) returns public.devices
language plpgsql stable security definer set search_path = '' as $$
declare d public.devices;
begin
  select * into d from public.devices where id = p_device and owner_id = p_owner;
  if d.id is null then raise exception 'Computer non trovato' using errcode = 'P0002'; end if;
  if d.revoked_at is not null then perform private.invalid('Questo computer è stato scollegato'); end if;
  return d;
end $$;

-- ------------------------------------------------------------ Controllo dei dati

-- Copia solo i campi previsti, del tipo previsto; tutto il resto è un errore.
create or replace function private.pick(p jsonb, p_allowed jsonb, p_where text) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; want text; out jsonb := '{}'::jsonb;
begin
  if p is null then return out; end if;
  if jsonb_typeof(p) <> 'object' then perform private.invalid(p_where || ': formato non valido'); end if;
  for k, v in select * from jsonb_each(p) loop
    want := p_allowed ->> k;
    if want is null then perform private.invalid(p_where || ': campo non previsto «' || left(k, 40) || '»'); end if;
    if jsonb_typeof(v) = 'null' then continue; end if;
    if want like 'text:%' then
      if jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > substr(want, 6)::integer then perform private.invalid(p_where || ': «' || k || '» non valido'); end if;
    elsif jsonb_typeof(v) <> want then perform private.invalid(p_where || ': «' || k || '» non valido'); end if;
    out := out || jsonb_build_object(k, v);
  end loop;
  return out;
end $$;

create or replace function private.number_in(p jsonb, k text, lo numeric, hi numeric, p_integer boolean default true) returns void
language plpgsql immutable set search_path = '' as $$
declare n numeric;
begin
  if not p ? k then return; end if;
  n := (p ->> k)::numeric;
  if n < lo or n > hi or (p_integer and n <> trunc(n)) then perform private.invalid('«' || k || '» fuori dai limiti (' || lo || '–' || hi || ')'); end if;
end $$;

create or replace function private.clean_params(p_type text, p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare o jsonb; s jsonb; opt jsonb; kind text;
begin
  if p_type in ('sync', 'verify') then return private.pick(p, '{}'::jsonb, 'Operazione'); end if;
  if pg_column_size(p) > 200000 then perform private.invalid('Operazione troppo grande'); end if;
  o := private.pick(p, '{"source":"object","limit":"number","options":"object"}', 'Operazione');
  s := private.pick(o -> 'source', '{"kind":"text:20","ids":"array","category":"text:200","category_id":"text:10","store_category":"text:20","text":"text:100","price_min":"number","price_max":"number"}', 'Scelta degli annunci');
  kind := s ->> 'kind';
  if kind is null or kind not in ('selection', 'filter', 'ebay_category', 'queue') then perform private.invalid('Scegli quali annunci lavorare'); end if;
  if kind = 'selection' then
    if coalesce(jsonb_array_length(s -> 'ids'), 0) not between 1 and 2000 then perform private.invalid('Scegli da 1 a 2000 annunci'); end if;
    if exists (select 1 from jsonb_array_elements(s -> 'ids') x where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^ebay:[0-9]{6,20}$') then
      perform private.invalid('Uno degli annunci scelti non è valido');
    end if;
  elsif s ? 'ids' then perform private.invalid('Elenco di annunci non previsto per questa scelta');
  end if;
  if s ? 'category_id' and (s ->> 'category_id') !~ '^[0-9]{0,10}$' then perform private.invalid('Categoria eBay non valida'); end if;
  perform private.number_in(s, 'price_min', 0, 1000000);
  perform private.number_in(s, 'price_max', 0, 1000000);
  if (s ->> 'price_min')::numeric > (s ->> 'price_max')::numeric then perform private.invalid('Il prezzo minimo supera il massimo'); end if;
  perform private.number_in(o, 'limit', 1, 2000);
  if not o ? 'limit' then perform private.invalid('Indica quanti annunci al massimo'); end if;
  opt := private.pick(o -> 'options', '{"mode":"text:10","pauseSec":"number","parcel":"text:10","defaultCondition":"text:40","forceCondition":"text:40","category":"text:200","categoryAuto":"boolean","skipCategories":"array","brand":"text:60","brandFromTitle":"boolean","priceRule":"text:10","pricePercent":"number","priceRound":"text:4","minPrice":"number","descriptionMode":"text:10","descriptionSuffix":"text:500","descriptionReplacement":"text:2000","textCase":"text:12","maxPhotos":"number","minPhotos":"number","attempts":"number"}', 'Opzioni');
  perform private.number_in(opt, 'pauseSec', 10, 900);
  perform private.number_in(opt, 'pricePercent', -50, 200);
  perform private.number_in(opt, 'minPrice', 0, 10000, false);
  perform private.number_in(opt, 'maxPhotos', 1, 20);
  perform private.number_in(opt, 'minPhotos', 1, 20);
  perform private.number_in(opt, 'attempts', 1, 5);
  if opt ? 'skipCategories' and (jsonb_array_length(opt -> 'skipCategories') > 60
    or exists (select 1 from jsonb_array_elements(opt -> 'skipCategories') x where jsonb_typeof(x) <> 'string' or char_length(x #>> '{}') > 200)) then
    perform private.invalid('Categorie da saltare non valide');
  end if;
  if opt ->> 'descriptionMode' = 'replace' and btrim(coalesce(opt ->> 'descriptionReplacement', '')) = '' then perform private.invalid('Scrivi la descrizione personalizzata'); end if;
  if p_type = 'publish' and coalesce(opt ->> 'mode', '') not in ('check', 'draft', 'publish') then perform private.invalid('Scegli se provare, salvare in bozza o pubblicare'); end if;
  return jsonb_build_object('source', s, 'limit', o -> 'limit', 'options', opt);
end $$;

create or replace function private.clean_command(p_type text, p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare o jsonb; patch jsonb;
begin
  o := private.pick(p, case p_type
    when 'RESUME_JOB' then '{"retry_failed":"boolean"}'
    when 'SKIP_ITEM' then '{"item_key":"text:120"}'
    when 'RETRY_ITEM' then '{"item_key":"text:120","confirmed_absent":"boolean"}'
    when 'UPDATE_ITEM' then '{"item_key":"text:120","patch":"object","retry":"boolean"}'
    else '{}' end::jsonb, 'Comando');
  if p_type in ('SKIP_ITEM', 'RETRY_ITEM', 'UPDATE_ITEM') and coalesce(o ->> 'item_key', '') = '' then perform private.invalid('Manca l''annuncio'); end if;
  if p_type = 'UPDATE_ITEM' then
    patch := private.pick(o -> 'patch', '{"title":"text:100","price":"number","condition":"text:40","category":"text:200","brand":"text:60","size":"text:40","color":"text:40","isbn":"text:20"}', 'Correzione');
    if patch = '{}'::jsonb then perform private.invalid('Nessun dato da correggere'); end if;
    perform private.number_in(patch, 'price', 1, 100000, false);
    if patch ? 'title' and char_length(btrim(patch ->> 'title')) < 5 then perform private.invalid('Il titolo deve avere almeno 5 caratteri'); end if;
    o := o || jsonb_build_object('patch', patch);
  end if;
  return o;
end $$;

-- Oltre questo tempo un comando non ritirato non vale più: una pausa chiesta
-- tre ore fa non deve arrivare a sorpresa. Un annullamento invece resta.
create or replace function private.command_ttl(p_type text) returns interval
language sql immutable set search_path = '' as $$
  select case p_type when 'CANCEL_JOB' then interval '7 days' when 'START_JOB' then interval '12 hours'
    when 'REQUEST_STATUS' then interval '2 minutes' when 'REQUEST_SCREENSHOT' then interval '3 minutes'
    when 'UPDATE_ITEM' then interval '12 hours' else interval '15 minutes' end
$$;

create or replace function private.expire_commands(p_owner uuid) returns void
language sql security definer set search_path = '' as $$
  update public.commands set status = 'expired', finished_at = now(), error = 'Il computer non l''ha ritirato in tempo'
  where owner_id = p_owner and status = 'pending' and expires_at < now()
$$;

-- ------------------------------------------------------------ Computer

create or replace function public.create_pairing_code() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea; code text := ''; i integer;
begin
  perform private.limit_user(v_owner, 'pairing', 10, 3600);
  insert into public.user_settings (owner_id) values (v_owner) on conflict do nothing;
  delete from private.pairing_codes where owner_id = v_owner and used_at is null;
  -- 10 caratteri su 32: 50 bit dal generatore sicuro del database.
  b := sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));
  for i in 0..9 loop code := code || substr(alphabet, (get_byte(b, i) & 31) + 1, 1); end loop;
  insert into private.pairing_codes (code_hash, owner_id, expires_at) values (private.sha256_hex(code), v_owner, now() + interval '10 minutes');
  perform private.audit(v_owner, 'user', null, 'pairing_code_created');
  return jsonb_build_object('code', substr(code, 1, 5) || '-' || substr(code, 6), 'expires_at', now() + interval '10 minutes');
end $$;

create or replace function public.rename_device(p_device uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); v_name text := btrim(p_name);
begin
  perform private.own_device(v_owner, p_device);
  if v_name is null or char_length(v_name) not between 1 and 60 then perform private.invalid('Scrivi un nome (al massimo 60 caratteri)'); end if;
  update public.devices set name = v_name where id = p_device;
end $$;

-- Scollega un computer: il suo segreto smette di valere subito.
create or replace function public.revoke_device(p_device uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user();
begin
  perform private.own_device(v_owner, p_device);
  perform private.wake(v_owner, p_device);
  delete from private.device_secrets where device_id = p_device;
  update public.devices set revoked_at = now(), connection = 'offline' where id = p_device;
  update public.commands set status = 'cancelled', finished_at = now(), error = 'Computer scollegato' where device_id = p_device and status in ('pending', 'acknowledged', 'executing');
  update public.sessions set status = 'ended', ended_at = now() where device_id = p_device and ended_at is null;
  update public.jobs set status = 'cancelled', finished_at = now(), updated_at = now(), error = 'Computer scollegato'
    where device_id = p_device and status not in ('completed', 'failed', 'cancelled');
  delete from public.catalog_items where device_id = p_device;
  delete from public.device_catalogs where device_id = p_device;
  delete from public.publications where device_id = p_device and status = 'reserved';
  perform private.audit(v_owner, 'user', p_device, 'device_revoked');
end $$;

-- ------------------------------------------------------------ Operazioni

create or replace function public.create_job(p_id uuid, p_type text, p_params jsonb, p_title text default '', p_device uuid default null,
  p_priority integer default 1, p_auto_start boolean default true, p_run_at timestamptz default null) returns public.jobs
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); j public.jobs; d public.devices;
begin
  if p_id is null then perform private.invalid('Manca l''identificativo'); end if;
  select * into j from public.jobs where owner_id = v_owner and idempotency_key = p_id::text;
  if j.id is not null then return j; end if;
  perform private.limit_user(v_owner, 'job', 30, 60);
  if p_type is null or p_type not in ('publish', 'prepare', 'sync', 'verify') then perform private.invalid('Operazione non prevista'); end if;
  if p_priority is null or p_priority not between 0 and 2 then perform private.invalid('Priorità non valida'); end if;
  if char_length(coalesce(p_title, '')) > 120 then perform private.invalid('Nome troppo lungo'); end if;
  if p_run_at is not null and p_run_at > now() + interval '1 year' then perform private.invalid('Data troppo lontana'); end if;
  if p_device is not null then
    d := private.own_device(v_owner, p_device);
    if d.capabilities ? 'jobs' and not d.capabilities -> 'jobs' ? p_type then perform private.invalid('La versione di DuoFind su quel computer non sa fare questa operazione'); end if;
  elsif not exists (select 1 from public.devices where owner_id = v_owner and revoked_at is null) then
    perform private.invalid('Collega prima un computer');
  end if;
  if (select count(*) from public.jobs where owner_id = v_owner and status not in ('completed', 'failed', 'cancelled')) >= 200 then
    perform private.invalid('Ci sono già 200 operazioni aperte');
  end if;
  insert into public.jobs (id, owner_id, device_id, type, title, priority, auto_start, run_at, params, idempotency_key)
  values (p_id, v_owner, p_device, p_type, btrim(coalesce(p_title, '')), p_priority, coalesce(p_auto_start, true), p_run_at,
    private.clean_params(p_type, coalesce(p_params, '{}'::jsonb)), p_id::text)
  on conflict (owner_id, idempotency_key) do nothing returning * into j;
  if j.id is null then select * into j from public.jobs where owner_id = v_owner and idempotency_key = p_id::text; return j; end if;
  perform private.audit(v_owner, 'user', p_device, 'job_created', jsonb_build_object('job', j.id, 'type', p_type));
  perform private.wake(v_owner, p_device);
  return j;
end $$;

create or replace function private.own_job(p_owner uuid, p_job uuid) returns public.jobs
language plpgsql security definer set search_path = '' as $$
declare j public.jobs;
begin
  select * into j from public.jobs where id = p_job and owner_id = p_owner for update;
  if j.id is null then raise exception 'Operazione non trovata' using errcode = 'P0002'; end if;
  return j;
end $$;

-- Cambia un'operazione che non è ancora partita.
create or replace function public.update_job(p_job uuid, p_patch jsonb) returns public.jobs
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); j public.jobs; o jsonb; v_device uuid;
begin
  o := private.pick(p_patch, '{"title":"text:120","priority":"number","auto_start":"boolean","run_at":"text:40","clear_run_at":"boolean","device_id":"text:36"}', 'Modifica');
  j := private.own_job(v_owner, p_job);
  if j.status <> 'queued' or j.origin <> 'remote' then perform private.invalid('L''operazione è già partita: puoi solo metterla in pausa o annullarla'); end if;
  perform private.number_in(o, 'priority', 0, 2);
  v_device := j.device_id;
  if o ? 'device_id' then
    v_device := (o ->> 'device_id')::uuid;
    perform private.own_device(v_owner, v_device);
    if v_device is distinct from j.device_id and j.delivered_at is not null then
      perform private.invalid('Il computer l''ha già ricevuta: annullala e creane una nuova per l''altro');
    end if;
  end if;
  update public.jobs set title = coalesce(o ->> 'title', title), priority = coalesce((o ->> 'priority')::smallint, priority),
    auto_start = coalesce((o ->> 'auto_start')::boolean, auto_start),
    run_at = case when (o ->> 'clear_run_at')::boolean then null else coalesce((o ->> 'run_at')::timestamptz, run_at) end,
    device_id = v_device, updated_at = now()
  where id = p_job returning * into j;
  perform private.wake(v_owner, j.device_id);
  return j;
end $$;

-- L'ordine nuovo delle operazioni in attesa: scambia fra loro le posizioni che già hanno.
create or replace function public.reorder_jobs(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); slots double precision[]; i integer;
begin
  if coalesce(cardinality(p_ids), 0) not between 1 and 200 then perform private.invalid('Ordine non valido'); end if;
  if (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids) then perform private.invalid('Ordine non valido'); end if;
  perform 1 from public.jobs where owner_id = v_owner and id = any (p_ids) for update;
  select array_agg(position order by position, id) into slots from public.jobs where owner_id = v_owner and id = any (p_ids) and status = 'queued';
  if coalesce(cardinality(slots), 0) <> cardinality(p_ids) then perform private.invalid('Una delle operazioni è già partita: riapri la coda'); end if;
  for i in 2..cardinality(slots) loop if slots[i] <= slots[i - 1] then slots[i] := slots[i - 1] + 0.001; end if; end loop;
  update public.jobs j set position = slots[x.n], updated_at = now()
    from unnest(p_ids) with ordinality x (id, n) where j.id = x.id and j.owner_id = v_owner and j.position is distinct from slots[x.n];
  perform private.wake(v_owner, null);
end $$;

create or replace function public.send_command(p_id uuid, p_device uuid, p_type text, p_payload jsonb default '{}'::jsonb, p_job uuid default null) returns public.commands
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); c public.commands; d public.devices; j public.jobs;
begin
  if p_id is null then perform private.invalid('Manca l''identificativo'); end if;
  select * into c from public.commands where id = p_id;
  if c.id is not null then
    if c.owner_id <> v_owner then perform private.invalid('Identificativo non valido'); end if;
    return c;
  end if;
  perform private.limit_user(v_owner, 'command', 60, 60);
  perform private.expire_commands(v_owner);
  d := private.own_device(v_owner, p_device);
  if p_type is null or p_type not in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG') then
    perform private.invalid('Comando non previsto');
  end if;
  if d.capabilities ? 'commands' and not d.capabilities -> 'commands' ? p_type then perform private.invalid('Quel computer non accetta questo comando'); end if;
  if p_type in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM') then
    if p_job is null then perform private.invalid('Manca l''operazione'); end if;
    j := private.own_job(v_owner, p_job);
    if j.device_id is distinct from p_device then perform private.invalid('L''operazione è di un altro computer'); end if;
  end if;
  insert into public.commands (id, owner_id, device_id, job_id, type, payload, expires_at)
  values (p_id, v_owner, p_device, p_job, p_type, private.clean_command(p_type, coalesce(p_payload, '{}'::jsonb)), now() + private.command_ttl(p_type))
  returning * into c;
  if p_type = 'CANCEL_JOB' then update public.jobs set cancel_requested_at = now(), updated_at = now() where id = p_job; end if;
  perform private.audit(v_owner, 'user', p_device, 'command', jsonb_build_object('command', p_id, 'type', p_type, 'job', p_job));
  perform private.wake(v_owner, p_device);
  return c;
end $$;

-- Annulla: subito se nessun computer l'ha ricevuta, altrimenti con un comando
-- (l'operazione risulta annullata solo quando il computer lo conferma).
create or replace function public.cancel_job(p_job uuid, p_command uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); j public.jobs;
begin
  j := private.own_job(v_owner, p_job);
  if j.status in ('completed', 'failed', 'cancelled') then return jsonb_build_object('state', j.status); end if;
  if j.device_id is null or j.delivered_at is null then
    update public.jobs set status = 'cancelled', cancel_requested_at = now(), finished_at = now(), updated_at = now() where id = p_job;
    perform private.audit(v_owner, 'user', j.device_id, 'job_cancelled', jsonb_build_object('job', p_job));
    perform private.wake(v_owner, j.device_id);
    return jsonb_build_object('state', 'cancelled');
  end if;
  perform public.send_command(p_command, j.device_id, 'CANCEL_JOB', '{}'::jsonb, p_job);
  return jsonb_build_object('state', 'requested', 'command', p_command);
end $$;

-- Chiude un'operazione rimasta su un computer che non risponde più.
create or replace function public.release_job(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); j public.jobs;
begin
  j := private.own_job(v_owner, p_job);
  if j.status in ('completed', 'failed', 'cancelled') then return; end if;
  if exists (select 1 from public.devices where id = j.device_id and last_seen_at > now() - interval '5 minutes') then
    perform private.invalid('Il computer è collegato: usa «Annulla»');
  end if;
  update public.jobs set status = 'cancelled', lease_token = gen_random_uuid(), finished_at = now(), updated_at = now(),
    error = 'Chiusa da te: il computer non rispondeva' where id = p_job;
  update public.publications set status = 'uncertain', updated_at = now() where job_id = p_job and status = 'reserved';
  perform private.audit(v_owner, 'user', j.device_id, 'job_released', jsonb_build_object('job', p_job));
end $$;

create or replace function public.cancel_command(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); c public.commands;
begin
  update public.commands set status = 'cancelled', finished_at = now() where id = p_id and owner_id = v_owner and status = 'pending' returning * into c;
  if c.id is null then perform private.invalid('Il computer ha già ricevuto il comando'); end if;
  if c.type = 'CANCEL_JOB' then update public.jobs set cancel_requested_at = null, updated_at = now() where id = c.job_id; end if;
end $$;

-- ------------------------------------------------------------ Riepilogo, notifiche, preferenze

-- I numeri della pagina iniziale, contati dal database (senza scaricare le righe).
create or replace function public.overview(p_tz text default 'Europe/Rome') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); d0 timestamptz;
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then p_tz := 'UTC'; end if;
  d0 := date_trunc('day', now() at time zone p_tz) at time zone p_tz;
  perform private.expire_commands(v_owner);
  perform private.mark_offline(v_owner);
  return (select jsonb_build_object(
    'server_time', now(), 'day_start', d0,
    'published_today', (select count(*) from public.job_items where owner_id = v_owner and status = 'completed' and mode = 'publish' and finished_at >= d0),
    'tried_today', (select count(*) from public.job_items where owner_id = v_owner and status = 'completed' and mode is distinct from 'publish' and finished_at >= d0),
    'failed_open', (select count(*) from public.job_items where owner_id = v_owner and status in ('failed', 'attention')),
    'waiting', (select coalesce(sum(greatest(0, case when total > 0 then total - done - failed - skipped else coalesce((params ->> 'limit')::integer, 0) end)), 0)
      from public.jobs where owner_id = v_owner and type in ('publish', 'prepare') and status not in ('completed', 'failed', 'cancelled')),
    'jobs_completed_today', (select count(*) from public.jobs where owner_id = v_owner and status = 'completed' and finished_at >= d0),
    'jobs_open', (select count(*) from public.jobs where owner_id = v_owner and status not in ('completed', 'failed', 'cancelled')),
    'jobs_attention', (select count(*) from public.jobs where owner_id = v_owner and status = 'attention'),
    'unread', (select count(*) from public.notifications where owner_id = v_owner and read_at is null)));
end $$;

create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user();
begin
  update public.notifications set read_at = now() where owner_id = v_owner and read_at is null and (p_ids is null or id = any (p_ids));
end $$;

create or replace function public.save_settings(p_patch jsonb) returns public.user_settings
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); o jsonb; n jsonb; s public.user_settings;
begin
  o := private.pick(p_patch, '{"retention_days":"number","artifact_hours":"number","notify":"object"}', 'Impostazioni');
  perform private.number_in(o, 'retention_days', 7, 365);
  perform private.number_in(o, 'artifact_hours', 1, 168);
  n := private.pick(o -> 'notify', '{"job_started":"boolean","job_completed":"boolean","job_failed":"boolean","intervention":"boolean","device_offline":"boolean","device_online":"boolean","error":"boolean"}', 'Notifiche');
  insert into public.user_settings (owner_id) values (v_owner) on conflict do nothing;
  update public.user_settings set retention_days = coalesce((o ->> 'retention_days')::integer, retention_days),
    artifact_hours = coalesce((o ->> 'artifact_hours')::integer, artifact_hours), notify = notify || n, updated_at = now()
  where owner_id = v_owner returning * into s;
  return s;
end $$;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user();
begin
  perform private.limit_user(v_owner, 'push', 20, 3600);
  -- Lo stesso telefono con un altro account: vale l'ultimo che si è iscritto.
  insert into public.push_subscriptions (owner_id, endpoint, p256dh, auth, label) values (v_owner, p_endpoint, p_p256dh, p_auth, left(coalesce(p_label, ''), 80))
  on conflict (endpoint) do update set owner_id = excluded.owner_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label;
end $$;

create or replace function public.delete_push_subscription(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user();
begin
  delete from public.push_subscriptions where owner_id = v_owner and endpoint = p_endpoint;
end $$;

-- Dopo che il sito ha tolto i file scaduti dall'archivio.
create or replace function public.artifacts_deleted(p_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user();
begin
  update public.artifacts set status = 'deleted' where owner_id = v_owner and id = any (p_ids);
end $$;

-- Cancella lo storico (operazioni concluse, eventi, notifiche). Il registro
-- delle pubblicazioni resta: serve a non pubblicare due volte.
create or replace function public.clear_history() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); a integer; b integer;
begin
  delete from public.jobs where owner_id = v_owner and status in ('completed', 'failed', 'cancelled');
  get diagnostics a = row_count;
  delete from public.events where owner_id = v_owner;
  get diagnostics b = row_count;
  delete from public.notifications where owner_id = v_owner;
  delete from public.commands where owner_id = v_owner and status in ('completed', 'failed', 'expired', 'cancelled');
  delete from public.sessions where owner_id = v_owner and ended_at is not null;
  perform private.audit(v_owner, 'user', null, 'history_cleared', jsonb_build_object('jobs', a, 'events', b));
  return jsonb_build_object('jobs', a, 'events', b);
end $$;

-- ============================== 20261225000400_functions_agent.sql

-- DuoFind Remote · 4/5 · funzioni chiamate dal computer.
-- Il computer non ha un accesso Supabase: chiama solo queste funzioni, con il
-- suo identificativo e il suo segreto (256 bit, qui c'è solo l'impronta).
-- Scollegarlo cancella l'impronta: da quel momento ogni chiamata è rifiutata.

create or replace function private.device_auth(p_device uuid, p_secret text) returns public.devices
language plpgsql security definer set search_path = '' as $$
declare s private.device_secrets; d public.devices;
begin
  if p_device is null or p_secret is null or char_length(p_secret) not between 32 and 200 then return null; end if;
  select * into s from private.device_secrets where device_id = p_device for update;
  if s.device_id is null or s.secret_hash <> private.sha256_hex(p_secret) then return null; end if;
  if s.window_start < now() - interval '1 minute' then
    update private.device_secrets set window_start = now(), window_count = 1 where device_id = p_device;
  else
    if s.window_count >= 120 then raise exception 'Troppe richieste dal computer' using errcode = '54000'; end if;
    update private.device_secrets set window_count = window_count + 1 where device_id = p_device;
  end if;
  select * into d from public.devices where id = p_device and revoked_at is null;
  return d;
end $$;

create or replace function private.arr(p jsonb, p_max integer) returns setof jsonb
language plpgsql immutable set search_path = '' as $$
begin
  if p is null or jsonb_typeof(p) = 'null' then return; end if;
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) > p_max then perform private.invalid('Elenco non valido'); end if;
  return query select * from jsonb_array_elements(p);
end $$;

-- Solo indirizzi https; il resto si scarta (finiscono in un collegamento del sito).
create or replace function private.https(p text) returns text
language sql immutable set search_path = '' as $$ select case when p ~ '^https://[^\s"''<>]+$' and char_length(p) <= 500 then p end $$;

create or replace function private.notify(p_owner uuid, p_kind text, p_level text, p_title text, p_body text, p_device uuid, p_job uuid, p_dedupe text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((select (notify ->> p_kind)::boolean from public.user_settings where owner_id = p_owner), p_kind <> 'job_started') then
    insert into public.notifications (owner_id, kind, level, title, body, device_id, job_id, dedupe_key)
    values (p_owner, p_kind, p_level, left(p_title, 160), left(coalesce(p_body, ''), 500), p_device, p_job, p_dedupe)
    on conflict (owner_id, dedupe_key) do nothing;
  end if;
end $$;

-- Computer che non si fanno sentire da più di tre battiti (minimo due minuti).
create or replace function private.mark_offline(p_owner uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d record;
begin
  for d in update public.devices set connection = 'offline'
    where connection = 'online' and (p_owner is null or owner_id = p_owner)
      and last_seen_at < now() - greatest(interval '2 minutes', make_interval(secs => heartbeat_seconds * 3))
    returning * loop
    perform private.notify(d.owner_id, 'device_offline', 'warning', d.name || ' non risponde',
      'Ultimo segnale alle ' || to_char(d.last_seen_at at time zone 'Europe/Rome', 'HH24:MI') || '. Se DuoFind è aperto, il lavoro sul computer continua anche senza collegamento.',
      d.id, null, 'offline:' || d.id || ':' || extract(epoch from d.last_seen_at)::bigint);
  end loop;
end $$;

-- ------------------------------------------------------------ Abbinamento

-- Gli errori tornano come risposta (non come eccezione): così il tentativo resta contato.
create or replace function public.agent_pair(p_code text, p_secret text, p_info jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); c private.pairing_codes; d public.devices; v_ip text; v_topic text;
begin
  begin v_ip := split_part(coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-forwarded-for', ',', 1); exception when others then v_ip := ''; end;
  if not private.hit('pair:' || coalesce(v_ip, ''), 10, 600) or not private.hit('pair-all', 100, 600) then
    return jsonb_build_object('ok', false, 'error', 'rate_limited', 'message', 'Troppi tentativi: riprova fra dieci minuti.');
  end if;
  if p_secret is null or char_length(p_secret) not between 40 and 200 then return jsonb_build_object('ok', false, 'error', 'invalid', 'message', 'Richiesta non valida.'); end if;
  update private.pairing_codes set used_at = now() where code_hash = private.sha256_hex(v_code) and used_at is null and expires_at > now() returning * into c;
  if c.code_hash is null then return jsonb_build_object('ok', false, 'error', 'bad_code', 'message', 'Codice sbagliato, già usato o scaduto. Creane uno nuovo dal sito.'); end if;
  if (select count(*) from public.devices where owner_id = c.owner_id and revoked_at is null) >= 20 then
    return jsonb_build_object('ok', false, 'error', 'too_many', 'message', 'Ci sono già 20 computer collegati.');
  end if;
  insert into public.devices (owner_id, name, os, browser, app_version, capabilities, connection, last_seen_at)
  values (c.owner_id, coalesce(nullif(left(btrim(p_info ->> 'name'), 60), ''), 'Computer'), left(coalesce(p_info ->> 'os', ''), 80), left(coalesce(p_info ->> 'browser', ''), 80),
    left(coalesce(p_info ->> 'app_version', ''), 20), case when jsonb_typeof(p_info -> 'capabilities') = 'object' then p_info -> 'capabilities' else '{}'::jsonb end, 'online', now())
  returning * into d;
  v_topic := 'duofind-' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into private.device_secrets (device_id, secret_hash, wake_topic) values (d.id, private.sha256_hex(p_secret), v_topic);
  update private.pairing_codes set device_id = d.id where code_hash = c.code_hash;
  perform private.audit(c.owner_id, 'device', d.id, 'device_paired', jsonb_build_object('name', d.name));
  return jsonb_build_object('ok', true, 'device_id', d.id, 'name', d.name, 'wake_topic', v_topic, 'server_time', now());
end $$;

create or replace function public.agent_unpair(p_device uuid, p_secret text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  delete from private.device_secrets where device_id = d.id;
  update public.devices set revoked_at = now(), connection = 'offline' where id = d.id;
  update public.sessions set status = 'ended', ended_at = now() where device_id = d.id and ended_at is null;
  update public.commands set status = 'cancelled', finished_at = now(), error = 'Computer scollegato' where device_id = d.id and status in ('pending', 'acknowledged', 'executing');
  update public.jobs set status = 'cancelled', finished_at = now(), updated_at = now(), error = 'Computer scollegato' where device_id = d.id and status not in ('completed', 'failed', 'cancelled');
  delete from public.catalog_items where device_id = d.id;
  delete from public.device_catalogs where device_id = d.id;
  delete from public.publications where device_id = d.id and status = 'reserved';
  perform private.audit(d.owner_id, 'device', d.id, 'device_unpaired');
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------ Presa in carico

-- Una sola istanza ottiene l'operazione: la riga si blocca, chi arriva dopo
-- trova già il nome dell'altro. Ripetere la richiesta dallo stesso computer
-- (risposta persa) restituisce la stessa presa.
create or replace function public.agent_claim_job(p_device uuid, p_secret text, p_job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices; j public.jobs;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  select * into j from public.jobs where id = p_job and owner_id = d.owner_id for update;
  if j.id is null then return jsonb_build_object('ok', false, 'error', 'missing'); end if;
  if j.status in ('completed', 'failed', 'cancelled') or j.cancel_requested_at is not null then return jsonb_build_object('ok', false, 'error', 'cancelled'); end if;
  if j.device_id is not null and j.device_id <> d.id then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if j.lease_token is null then j.lease_token := gen_random_uuid(); end if;
  update public.jobs set device_id = d.id, lease_token = j.lease_token, lease_expires_at = now() + interval '10 minutes', delivered_at = coalesce(delivered_at, now()),
    status = case when status = 'queued' then 'preparing' else status end, started_at = coalesce(started_at, now()), updated_at = now() where id = p_job;
  return jsonb_build_object('ok', true, 'lease_token', j.lease_token);
end $$;

-- Prenota gli annunci prima di pubblicarli. Tornano quelli da non toccare:
-- pubblicati, dall'esito incerto o in lavorazione su un altro computer.
create or replace function public.agent_reserve(p_device uuid, p_secret text, p_job uuid, p_keys text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices; v_blocked jsonb;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if coalesce(cardinality(p_keys), 0) > 2000 then perform private.invalid('Troppi annunci'); end if;
  if not exists (select 1 from public.jobs where id = p_job and owner_id = d.owner_id and device_id = d.id and status <> 'cancelled') then
    return jsonb_build_object('ok', false, 'error', 'taken');
  end if;
  insert into public.publications as p (owner_id, item_key, status, device_id, job_id)
  select distinct d.owner_id, k, 'reserved', d.id, p_job from unnest(p_keys) k where char_length(k) between 1 and 120
  on conflict (owner_id, target, item_key) do update set device_id = excluded.device_id, job_id = excluded.job_id, status = 'reserved', updated_at = now()
    where p.status = 'reserved' and (p.device_id = excluded.device_id or p.device_id is null
      or not exists (select 1 from public.jobs j where j.id = p.job_id and j.status not in ('completed', 'failed', 'cancelled')));
  select coalesce(jsonb_agg(jsonb_build_object('item_key', item_key, 'status', status)), '[]'::jsonb) into v_blocked
    from public.publications where owner_id = d.owner_id and target = 'vinted' and item_key = any (p_keys)
      and not (status = 'reserved' and device_id = d.id and job_id = p_job)
      -- L'incertezza di questo computer la risolve lui, con la verifica online.
      and not (status = 'uncertain' and device_id = d.id);
  return jsonb_build_object('ok', true, 'blocked', v_blocked);
end $$;

-- ------------------------------------------------------------ Sincronizzazione

create or replace function private.sync_jobs(d public.devices, p_session uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare x jsonb; j public.jobs; v_id uuid; v_status text; lost uuid[] := '{}'; cancelled uuid[] := '{}'; label text;
begin
  for x in select * from private.arr(p, 100) loop
    v_id := (x ->> 'id')::uuid;
    v_status := x ->> 'status';
    select * into j from public.jobs where id = v_id for update;
    if j.id is null then
      -- Le operazioni avviate sul computer compaiono qui per la prima volta. Una
      -- remota che non c'è più è stata tolta dallo storico.
      if x ->> 'origin' is distinct from 'local' then lost := lost || v_id; continue; end if;
      insert into public.jobs (id, owner_id, device_id, origin, type, title, params, idempotency_key, delivered_at, created_at, status)
      values (v_id, d.owner_id, d.id, 'local', x ->> 'type', left(coalesce(x ->> 'title', ''), 120), coalesce(x -> 'params', '{}'::jsonb), v_id::text, now(),
        least(now(), coalesce((x ->> 'started_at')::timestamptz, now())), 'queued')
      returning * into j;
    elsif j.owner_id <> d.owner_id or j.device_id is distinct from d.id
      or (j.lease_token is not null and x ? 'lease_token' and x ->> 'lease_token' is distinct from j.lease_token::text) then
      lost := lost || v_id; continue;
    elsif j.status = 'cancelled' and v_status <> 'cancelled' then
      cancelled := cancelled || v_id; continue;
    end if;
    update public.jobs set session_id = p_session, status = v_status, phase = left(x ->> 'phase', 200),
      title = case when origin = 'local' then left(coalesce(x ->> 'title', title), 120) else title end,
      total = coalesce((x ->> 'total')::integer, total), done = coalesce((x ->> 'done')::integer, done), failed = coalesce((x ->> 'failed')::integer, failed),
      skipped = coalesce((x ->> 'skipped')::integer, skipped), attempts = coalesce((x ->> 'attempts')::integer, attempts),
      result = case when x ? 'result' then nullif(x -> 'result', 'null'::jsonb) else result end, error = left(x ->> 'error', 500),
      attention = nullif(x -> 'attention', 'null'::jsonb), started_at = coalesce((x ->> 'started_at')::timestamptz, started_at),
      finished_at = case when v_status in ('completed', 'failed', 'cancelled') then coalesce((x ->> 'finished_at')::timestamptz, now()) end,
      lease_expires_at = case when v_status in ('completed', 'failed', 'cancelled') then null else now() + interval '10 minutes' end,
      delivered_at = coalesce(delivered_at, now()), updated_at = now()
    where id = v_id;
    if v_status in ('completed', 'failed', 'cancelled') then
      delete from public.publications where job_id = v_id and status = 'reserved' and device_id = d.id;
    end if;
    if v_status is distinct from j.status then
      label := coalesce(nullif(x ->> 'title', ''), nullif(j.title, ''), 'Operazione');
      if v_status = 'running' and j.status in ('queued', 'preparing') then
        perform private.notify(d.owner_id, 'job_started', 'info', label || ': avviata', d.name, d.id, v_id, 'started:' || v_id || ':' || coalesce(x ->> 'attempts', '0'));
      elsif v_status = 'completed' then
        perform private.notify(d.owner_id, 'job_completed', case when (x ->> 'failed')::integer > 0 then 'warning' else 'success' end, label || ': conclusa',
          coalesce(x ->> 'summary', ''), d.id, v_id, 'completed:' || v_id || ':' || coalesce(x ->> 'attempts', '0'));
      elsif v_status = 'failed' then
        perform private.notify(d.owner_id, 'job_failed', 'error', label || ': non riuscita', x ->> 'error', d.id, v_id, 'failed:' || v_id || ':' || coalesce(x ->> 'attempts', '0'));
      elsif v_status = 'attention' then
        perform private.notify(d.owner_id, 'intervention', 'warning', label || ': serve il tuo intervento', x -> 'attention' ->> 'message', d.id, v_id,
          'attention:' || v_id || ':' || coalesce(x -> 'attention' ->> 'id', ''));
      end if;
    end if;
  end loop;
  return jsonb_build_object('lost', to_jsonb(lost), 'cancelled', to_jsonb(cancelled));
end $$;

create or replace function private.sync_items(d public.devices, p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with x as (
    select (e ->> 'job_id')::uuid as job_id, e ->> 'item_key' as item_key, e from private.arr(p, 500) e
  ), ok as (
    -- Solo righe di operazioni di questo computer; una riga per annuncio.
    select distinct on (x.job_id, x.item_key) x.* from x join public.jobs j on j.id = x.job_id and j.owner_id = d.owner_id and j.device_id = d.id where x.item_key is not null
  ), saved as (
    insert into public.job_items as i (job_id, item_key, owner_id, device_id, ordinal, title, price_cents, category, image_url, images, mode, status, phase, problem, attempts, source_url, target_url, started_at, finished_at)
    select job_id, left(item_key, 120), d.owner_id, d.id, coalesce((e ->> 'ordinal')::integer, 0), left(coalesce(e ->> 'title', ''), 200), (e ->> 'price_cents')::integer, left(e ->> 'category', 200),
      private.https(e ->> 'image_url'), (e ->> 'images')::integer, e ->> 'mode', coalesce(e ->> 'status', 'pending'), left(e ->> 'phase', 40), nullif(e -> 'problem', 'null'::jsonb),
      coalesce((e ->> 'attempts')::integer, 0), private.https(e ->> 'source_url'), private.https(e ->> 'target_url'), (e ->> 'started_at')::timestamptz, (e ->> 'finished_at')::timestamptz from ok
    on conflict (job_id, item_key) do update set ordinal = excluded.ordinal, title = excluded.title, price_cents = excluded.price_cents, category = excluded.category, image_url = excluded.image_url,
      images = excluded.images, mode = excluded.mode, status = excluded.status, phase = excluded.phase, problem = excluded.problem, attempts = excluded.attempts, source_url = excluded.source_url,
      target_url = excluded.target_url, started_at = excluded.started_at, finished_at = excluded.finished_at, updated_at = now()
    returning i.job_id, i.item_key, i.mode, i.status, i.problem, i.target_url
  )
  insert into public.publications as p (owner_id, item_key, status, device_id, job_id, target_url)
  select d.owner_id, item_key, case when status = 'completed' then 'published' else 'uncertain' end, d.id, job_id, target_url from saved
    where mode = 'publish' and (status = 'completed' or (status = 'attention' and problem ->> 'code' = 'uncertain'))
  on conflict (owner_id, target, item_key) do update set status = excluded.status, device_id = excluded.device_id, job_id = excluded.job_id,
    target_url = coalesce(excluded.target_url, p.target_url), updated_at = now() where p.status <> 'published';
  get diagnostics n = row_count;
end $$;

/*
  Un solo giro fa tutto: battito, stato, avanzamento, eventi, esiti dei comandi
  e ritiro del lavoro nuovo. Il computer manda lo stato attuale, non le
  differenze: ripetere una richiesta dopo una risposta persa non fa danni.
*/
create or replace function public.agent_sync(p_device uuid, p_secret text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices; s jsonb := p -> 'session'; v_session uuid; x jsonb; v_jobs jsonb; v_open jsonb; v_rev text; v_commands jsonb; v_was text;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if pg_column_size(p) > 1000000 then perform private.invalid('Aggiornamento troppo grande'); end if;
  v_was := d.connection;

  -- Computer
  x := p -> 'device';
  update public.devices set last_seen_at = now(), connection = 'online',
    heartbeat_seconds = least(300, greatest(15, coalesce((p ->> 'heartbeat')::integer, heartbeat_seconds))),
    app_version = coalesce(left(x ->> 'app_version', 20), app_version), os = coalesce(left(x ->> 'os', 80), os), browser = coalesce(left(x ->> 'browser', 80), browser),
    capabilities = case when jsonb_typeof(x -> 'capabilities') = 'object' then x -> 'capabilities' else capabilities end,
    current_session_id = coalesce((s ->> 'id')::uuid, current_session_id)
  where id = d.id;
  if v_was = 'offline' and d.last_seen_at is not null then
    perform private.notify(d.owner_id, 'device_online', 'success', d.name || ' è di nuovo collegato', '', d.id, null, 'online:' || d.id || ':' || extract(epoch from d.last_seen_at)::bigint);
  end if;

  -- Sessione
  if s ? 'id' then
    v_session := (s ->> 'id')::uuid;
    if exists (select 1 from public.sessions where id = v_session and device_id <> d.id) then perform private.invalid('Sessione non valida'); end if;
    insert into public.sessions as t (id, owner_id, device_id, status, engine, operation, job_id, marketplaces, activity, progress, attention, last_error, last_error_at, engine_event_at, started_at)
    values (v_session, d.owner_id, d.id, coalesce(s ->> 'status', 'idle'), coalesce(s ->> 'engine', 'idle'), left(s ->> 'operation', 200), (s ->> 'job_id')::uuid,
      coalesce((select array_agg(left(m #>> '{}', 20)) from private.arr(s -> 'marketplaces', 10) m), '{}'), coalesce(s -> 'activity', '{}'::jsonb), coalesce(s -> 'progress', '{}'::jsonb),
      nullif(s -> 'attention', 'null'::jsonb), left(s ->> 'last_error', 500), (s ->> 'last_error_at')::timestamptz, (s ->> 'engine_event_at')::timestamptz, coalesce((s ->> 'started_at')::timestamptz, now()))
    on conflict (id) do update set status = excluded.status, engine = excluded.engine, operation = excluded.operation, job_id = excluded.job_id, marketplaces = excluded.marketplaces,
      activity = excluded.activity, progress = excluded.progress, attention = excluded.attention, last_error = excluded.last_error, last_error_at = excluded.last_error_at,
      engine_event_at = excluded.engine_event_at, ended_at = null, updated_at = now();
    update public.sessions set status = 'ended', ended_at = now(), updated_at = now() where device_id = d.id and id <> v_session and ended_at is null;
  else
    select current_session_id into v_session from public.devices where id = d.id;
  end if;

  v_jobs := private.sync_jobs(d, v_session, p -> 'jobs');
  perform private.sync_items(d, p -> 'items');

  insert into public.events (id, owner_id, device_id, session_id, job_id, item_key, level, kind, message, marketplace, data, at)
  select (e ->> 'id')::uuid, d.owner_id, d.id, v_session, (e ->> 'job_id')::uuid, left(e ->> 'item_key', 120), coalesce(e ->> 'level', 'info'), left(coalesce(e ->> 'kind', 'info'), 60),
    left(coalesce(e ->> 'message', ''), 500), left(e ->> 'marketplace', 20), nullif(e -> 'data', 'null'::jsonb), least(now() + interval '1 minute', coalesce((e ->> 'at')::timestamptz, now()))
  from private.arr(p -> 'events', 200) e on conflict (id) do nothing;

  -- Esiti dei comandi: si va solo avanti, un esito finale non cambia più.
  for x in select * from private.arr(p -> 'commands', 100) loop
    update public.commands set status = x ->> 'status', acknowledged_at = coalesce(acknowledged_at, now()),
      started_at = case when x ->> 'status' in ('executing', 'completed', 'failed') then coalesce(started_at, now()) else started_at end,
      finished_at = case when x ->> 'status' in ('completed', 'failed', 'expired') then now() end,
      result = nullif(x -> 'result', 'null'::jsonb), error = left(x ->> 'error', 500)
    where id = (x ->> 'id')::uuid and device_id = d.id and status in ('pending', 'acknowledged', 'executing') and x ->> 'status' in ('acknowledged', 'executing', 'completed', 'failed', 'expired');
  end loop;

  -- Lavoro nuovo: comandi ancora validi e coda, solo se è cambiata.
  update public.jobs set delivered_at = now() where device_id = d.id and delivered_at is null and status = 'queued'
    and id in (select (k #>> '{}')::uuid from private.arr(p -> 'known', 300) k);
  perform private.expire_commands(d.owner_id);
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'type', c.type, 'payload', c.payload, 'job_id', c.job_id, 'expires_at', c.expires_at, 'created_at', c.created_at) order by c.created_at), '[]'::jsonb)
    into v_commands from public.commands c where c.device_id = d.id and c.status in ('pending', 'acknowledged', 'executing');
  select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'type', j.type, 'title', j.title, 'priority', j.priority, 'position', j.position, 'auto_start', j.auto_start, 'run_at', j.run_at,
      'params', j.params, 'assigned', j.device_id is not null, 'delivered', j.delivered_at is not null, 'created_at', j.created_at) order by j.priority desc, j.position), '[]'::jsonb)
    into v_open from (select * from public.jobs where owner_id = d.owner_id and origin = 'remote' and cancel_requested_at is null
      -- «preparing» compreso: se la risposta alla presa in carico si è persa, la si ripete.
      and ((status = 'queued' and (device_id = d.id or device_id is null)) or (status = 'preparing' and device_id = d.id)) order by priority desc, position limit 200) j;
  v_rev := md5(v_open::text);
  perform private.cleanup(d.owner_id);
  return jsonb_build_object('ok', true, 'server_time', now(), 'commands', v_commands, 'lost', v_jobs -> 'lost', 'cancelled', v_jobs -> 'cancelled', 'queue_rev', v_rev,
    'open', (select coalesce(jsonb_agg(id), '[]'::jsonb) from public.jobs where device_id = d.id and status in ('running', 'paused', 'attention')),
    'devices', (select count(*) from public.devices where owner_id = d.owner_id and revoked_at is null))
    || case when v_rev is distinct from p ->> 'queue_rev' then jsonb_build_object('queue', v_open) else '{}'::jsonb end;
end $$;

-- ------------------------------------------------------------ Catalogo

create or replace function public.agent_catalog(p_device uuid, p_secret text, p_items jsonb, p_removed text[] default '{}', p_meta jsonb default null, p_reset boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if p_reset then delete from public.catalog_items where device_id = d.id; end if;
  delete from public.catalog_items where device_id = d.id and item_key = any (coalesce(p_removed, '{}'));
  insert into public.catalog_items (device_id, owner_id, item_key, title, price_cents, category, store_categories, image_url, source_url, state)
  select distinct on (e ->> 'item_key') d.id, d.owner_id, e ->> 'item_key', left(coalesce(e ->> 'title', ''), 200), (e ->> 'price_cents')::integer, left(e ->> 'category', 200),
    coalesce((select array_agg(left(c #>> '{}', 20)) from private.arr(e -> 'store_categories', 20) c), '{}'), private.https(e ->> 'image_url'), private.https(e ->> 'source_url'), coalesce(e ->> 'state', 'todo')
  from private.arr(p_items, 500) e
  on conflict (device_id, item_key) do update set title = excluded.title, price_cents = excluded.price_cents, category = excluded.category, store_categories = excluded.store_categories,
    image_url = excluded.image_url, source_url = excluded.source_url, state = excluded.state, updated_at = now();
  if p_meta is not null then 
    insert into public.device_catalogs (device_id, owner_id, meta) values (d.id, d.owner_id, p_meta)
    on conflict (device_id) do update set meta = excluded.meta, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ------------------------------------------------------------ Schermate

-- Il computer chiede un posto con un nome impossibile da indovinare, valido
-- pochi minuti; la regola sull'archivio (file 5) accetta solo quel nome.
create or replace function public.agent_artifact(p_device uuid, p_secret text, p_info jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices; a public.artifacts; v_id uuid := gen_random_uuid(); v_hours integer;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  if not private.hit('shot:' || d.id, 30, 3600) then return jsonb_build_object('ok', false, 'error', 'rate_limited', 'message', 'Troppe schermate in un''ora'); end if;
  v_hours := coalesce((select artifact_hours from public.user_settings where owner_id = d.owner_id), 24);
  insert into public.artifacts (id, owner_id, device_id, job_id, command_id, item_key, reason, path, captured_at, expires_at)
  values (v_id, d.owner_id, d.id, (select id from public.jobs where id = (p_info ->> 'job_id')::uuid and owner_id = d.owner_id), (select id from public.commands where id = (p_info ->> 'command_id')::uuid and device_id = d.id),
    left(p_info ->> 'item_key', 120), coalesce(p_info ->> 'reason', 'request'), d.owner_id || '/' || v_id || '-' || replace(gen_random_uuid()::text, '-', '') || '.jpg',
    least(now(), coalesce((p_info ->> 'captured_at')::timestamptz, now())), now() + make_interval(hours => v_hours))
  returning * into a;
  return jsonb_build_object('ok', true, 'id', a.id, 'path', a.path, 'bucket', 'duofind-schermate');
end $$;

create or replace function public.agent_artifact_done(p_device uuid, p_secret text, p_id uuid, p_bytes integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.devices;
begin
  d := private.device_auth(p_device, p_secret);
  if d.id is null then return jsonb_build_object('ok', false, 'error', 'unauthorized'); end if;
  update public.artifacts set status = 'ready', bytes = p_bytes where id = p_id and device_id = d.id and status = 'pending';
  return jsonb_build_object('ok', found);
end $$;

-- ============================== 20261225000500_platform.sql

-- DuoFind Remote · 5/5 · pulizia, tempo reale, archivio, push, permessi.

-- ------------------------------------------------------------ Conservazione

-- Al massimo una volta al giorno per utente, dentro la sincronizzazione: non serve un orologio.
create or replace function private.cleanup(p_owner uuid, p_force boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare v timestamptz; k text := 'cleanup:' || p_owner; done text;
begin
  select value into done from private.config where key = k;
  if not p_force and done = to_char(now(), 'YYYY-MM-DD') then return; end if;
  insert into private.config (key, value) values (k, to_char(now(), 'YYYY-MM-DD')) on conflict (key) do update set value = excluded.value;
  v := now() - make_interval(days => coalesce((select retention_days from public.user_settings where owner_id = p_owner), 30));
  delete from public.events where owner_id = p_owner and at < v;
  delete from public.notifications where owner_id = p_owner and created_at < v;
  delete from public.commands where owner_id = p_owner and created_at < v and status in ('completed', 'failed', 'expired', 'cancelled');
  delete from public.jobs where owner_id = p_owner and finished_at < v and status in ('completed', 'failed', 'cancelled');
  delete from public.sessions where owner_id = p_owner and ended_at < v;
  delete from public.artifacts where owner_id = p_owner and status <> 'ready' and created_at < now() - interval '1 day';
  delete from public.audit_log where owner_id = p_owner and at < now() - interval '1 year';
  delete from private.pairing_codes where owner_id = p_owner and expires_at < now() - interval '1 day';
  delete from private.rate_limits where window_start < now() - interval '1 day';
end $$;

-- ------------------------------------------------------------ Tempo reale

do $$
declare t text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['devices', 'sessions', 'jobs', 'job_items', 'commands', 'events', 'notifications', 'artifacts'] loop
      if not exists (select 1 from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ------------------------------------------------------------ Archivio privato delle schermate

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('duofind-schermate', 'duofind-schermate', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function private.upload_allowed(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.artifacts where path = p_name and status = 'pending' and created_at > now() - interval '5 minutes')
$$;

drop policy if exists "DuoFind: il computer carica solo dove gli è stato detto" on storage.objects;
create policy "DuoFind: il computer carica solo dove gli è stato detto" on storage.objects for insert to anon
  with check (bucket_id = 'duofind-schermate' and private.upload_allowed(name));
drop policy if exists "DuoFind: vedi le tue schermate" on storage.objects;
create policy "DuoFind: vedi le tue schermate" on storage.objects for select to authenticated
  using (bucket_id = 'duofind-schermate' and split_part(name, '/', 1) = (select auth.uid())::text);
drop policy if exists "DuoFind: cancelli le tue schermate" on storage.objects;
create policy "DuoFind: cancelli le tue schermate" on storage.objects for delete to authenticated
  using (bucket_id = 'duofind-schermate' and split_part(name, '/', 1) = (select auth.uid())::text);

-- ------------------------------------------------------------ Notifiche push (facoltative)

-- Finché non si esegue private.configure_push non parte nessuna richiesta.
create or replace function private.configure_push(p_url text, p_token text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if p_url !~ '^https://' or char_length(p_token) < 24 then raise exception 'Serve un indirizzo https e un token di almeno 24 caratteri'; end if;
  create extension if not exists pg_net;
  insert into private.config values ('push_url', p_url), ('push_token', p_token) on conflict (key) do update set value = excluded.value;
  return 'Notifiche push configurate';
end $$;

create or replace function private.push_notification() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_token text;
begin
  select value into v_url from private.config where key = 'push_url';
  if v_url is null or not exists (select 1 from public.push_subscriptions where owner_id = new.owner_id) then return new; end if;
  select value into v_token from private.config where key = 'push_token';
  begin
    perform net.http_post(url := v_url, body := jsonb_build_object('notification_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-duofind-token', v_token));
  exception when others then null; -- la notifica interna resta comunque
  end;
  return new;
end $$;
drop trigger if exists push_notification on public.notifications;
create trigger push_notification after insert on public.notifications for each row execute function private.push_notification();

-- ------------------------------------------------------------ Controllo dei computer spenti

-- Ogni minuto, se il progetto ha pg_cron. Senza, lo fa il sito quando è aperto.
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('duofind-remote-offline', '* * * * *', 'select private.mark_offline()');
exception when others then
  raise notice 'pg_cron non disponibile: l''avviso «computer offline» arriverà quando apri il sito (%)', sqlerrm;
end $$;

-- ------------------------------------------------------------ Permessi sulle funzioni

do $$
declare f record;
  web constant text[] := array['create_pairing_code', 'rename_device', 'revoke_device', 'create_job', 'update_job', 'reorder_jobs', 'send_command', 'cancel_job', 'release_job', 'cancel_command',
    'overview', 'mark_notifications_read', 'save_settings', 'save_push_subscription', 'delete_push_subscription', 'artifacts_deleted', 'clear_history'];
  agent constant text[] := array['agent_pair', 'agent_unpair', 'agent_claim_job', 'agent_reserve', 'agent_sync', 'agent_catalog', 'agent_artifact', 'agent_artifact_done'];
begin
  for f in select p.oid::regprocedure as sig, n.nspname, p.proname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' or (n.nspname = 'public' and p.proname = any (web || agent)) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.nspname = 'public' and f.proname = any (web) then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.nspname = 'public' and f.proname = any (agent) then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;
-- L'unica funzione privata che serve a chi carica: la usa la regola dell'archivio.
grant usage on schema private to anon;
grant execute on function private.upload_allowed(text) to anon;

-- ============================== 20261225000600_update_duofind.sql

-- DuoFind Remote · aggiornare DuoFind dal telefono (dalla 2.7.1).
-- Due comandi in più, senza dati: il computer sa da solo da dove scaricare.
-- Si può rieseguire: non cancella e non sovrascrive dati.

alter table public.commands drop constraint if exists commands_type_check;
alter table public.commands add constraint commands_type_check check (type in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM',
  'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG', 'CHECK_UPDATE', 'INSTALL_UPDATE'));

create or replace function private.command_ttl(p_type text) returns interval
language sql immutable set search_path = '' as $$
  select case p_type when 'CANCEL_JOB' then interval '7 days' when 'START_JOB' then interval '12 hours'
    when 'REQUEST_STATUS' then interval '2 minutes' when 'REQUEST_SCREENSHOT' then interval '3 minutes'
    when 'UPDATE_ITEM' then interval '12 hours' when 'INSTALL_UPDATE' then interval '12 hours' else interval '15 minutes' end
$$;

create or replace function public.send_command(p_id uuid, p_device uuid, p_type text, p_payload jsonb default '{}'::jsonb, p_job uuid default null) returns public.commands
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := private.require_user(); c public.commands; d public.devices; j public.jobs;
begin
  if p_id is null then perform private.invalid('Manca l''identificativo'); end if;
  select * into c from public.commands where id = p_id;
  if c.id is not null then
    if c.owner_id <> v_owner then perform private.invalid('Identificativo non valido'); end if;
    return c;
  end if;
  perform private.limit_user(v_owner, 'command', 60, 60);
  perform private.expire_commands(v_owner);
  d := private.own_device(v_owner, p_device);
  if p_type is null or p_type not in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG', 'CHECK_UPDATE', 'INSTALL_UPDATE') then
    perform private.invalid('Comando non previsto');
  end if;
  if d.capabilities ? 'commands' and not d.capabilities -> 'commands' ? p_type then perform private.invalid('Quel computer non accetta questo comando'); end if;
  if p_type in ('START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM') then
    if p_job is null then perform private.invalid('Manca l''operazione'); end if;
    j := private.own_job(v_owner, p_job);
    if j.device_id is distinct from p_device then perform private.invalid('L''operazione è di un altro computer'); end if;
  end if;
  insert into public.commands (id, owner_id, device_id, job_id, type, payload, expires_at)
  values (p_id, v_owner, p_device, p_job, p_type, private.clean_command(p_type, coalesce(p_payload, '{}'::jsonb)), now() + private.command_ttl(p_type))
  returning * into c;
  if p_type = 'CANCEL_JOB' then update public.jobs set cancel_requested_at = now(), updated_at = now() where id = p_job; end if;
  perform private.audit(v_owner, 'user', p_device, 'command', jsonb_build_object('command', p_id, 'type', p_type, 'job', p_job));
  perform private.wake(v_owner, p_device);
  return c;
end $$;

commit;
