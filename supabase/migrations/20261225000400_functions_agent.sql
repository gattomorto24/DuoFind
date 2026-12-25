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
