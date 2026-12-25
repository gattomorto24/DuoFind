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
