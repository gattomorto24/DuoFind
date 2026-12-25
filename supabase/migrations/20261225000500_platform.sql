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
