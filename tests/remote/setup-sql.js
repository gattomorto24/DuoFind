// Unisce supabase/migrations/*.sql in supabase/setup.sql, per chi li incolla a mano.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const dir = new URL('../../supabase/', import.meta.url);
const lf = (s) => s.replace(/\r\n/g, '\n');
export async function setupSql() {
  const names = (await readdir(new URL('migrations/', dir))).filter((n) => n.endsWith('.sql')).sort();
  const parts = await Promise.all(names.map(async (n) => `-- ============================== ${n}\n\n${lf(await readFile(new URL(`migrations/${n}`, dir), 'utf8')).trim()}\n`));
  return `-- DuoFind Remote: tutte le migrazioni in un file, da incollare nell'SQL Editor di Supabase.\n-- Lo crea «npm run setup-sql» (tests/remote): non si modifica a mano.\n-- Si può rieseguire: non cancella dati.\n\nbegin;\n\n${parts.join('\n')}\ncommit;\n`;
}
export const saved = async () => lf(await readFile(new URL('setup.sql', dir), 'utf8'));
if (process.argv[1] === fileURLToPath(import.meta.url)) { await writeFile(new URL('setup.sql', dir), await setupSql()); console.log('supabase/setup.sql aggiornato'); }
