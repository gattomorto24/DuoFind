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
