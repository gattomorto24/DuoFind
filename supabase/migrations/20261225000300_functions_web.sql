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
