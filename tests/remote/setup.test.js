import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { saved, setupSql } from './setup-sql.js';
import { createDatabase } from './lib/database.js';

test('setup.sql è allineato alle migrazioni', async () => assert.equal(await saved(), await setupSql(), 'esegui: npm run setup-sql'));
test('setup.sql si può rieseguire su un progetto già in uso: i dati restano', async () => {
  const d = await createDatabase(); const u = await d.user();
  const { code } = await d.rpc(u, 'create_pairing_code'); await d.rpc(null, 'agent_pair', { p_code: code, p_secret: 'a'.repeat(64), p_info: { name: 'PC' } }, { 'x-forwarded-for': '1' });
  const j = await d.rpc(u, 'create_job', { p_id: crypto.randomUUID(), p_type: 'sync', p_title: 'Resta', p_params: {} });
  await d.db.exec(await saved());
  assert.equal((await d.select(u, 'select title from public.jobs where id = $1', [j.id]))[0].title, 'Resta');
  await d.rpc(u, 'create_pairing_code'); await d.close();
});
test('nel sito, nell’estensione e negli esempi non c’è nessuna chiave vera', async () => {
  const root = new URL('../../', import.meta.url);
  for (const f of ['remote-web/config.js', '.env.example', 'extension/remote/client.js', 'app/js/ui/remote-ui.js', 'supabase/config.toml']) {
    const s = await readFile(new URL(f, root), 'utf8'); assert.ok(!/sb_(secret|publishable)_[A-Za-z0-9]{8}|eyJ[A-Za-z0-9_-]{20}/.test(s), f);
  }
});
