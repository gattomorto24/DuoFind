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
