// Parole e numeri: come si dicono stati, tempi e prezzi. Funzioni pure.
export const num = (n) => new Intl.NumberFormat('it-IT').format(Number(n) || 0);
export const euro = (cents) => (cents == null ? '' : new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100));
const t = (v) => (v ? new Date(v).getTime() : 0);
export const clock = (v) => (v ? new Date(v).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '');
export const day = (v) => (v ? new Date(v).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }) : '');
export function when(v, now = Date.now()) {
  if (!v) return '';
  const d = new Date(v); const today = new Date(now).toDateString() === d.toDateString();
  return today ? clock(v) : `${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'short' })}, ${clock(v)}`;
}
export function ago(v, now = Date.now()) {
  if (!v) return 'mai';
  const s = Math.max(0, (now - t(v)) / 1000);
  if (s < 10) return 'adesso';
  if (s < 60) return `${Math.floor(s / 10) * 10} secondi fa`;
  if (s < 3600) return `${Math.floor(s / 60)} min fa`;
  if (s < 86400) return Math.floor(s / 3600) === 1 ? '1 ora fa' : `${Math.floor(s / 3600)} ore fa`;
  return Math.floor(s / 86400) === 1 ? 'ieri' : `${Math.floor(s / 86400)} giorni fa`;
}
export function lasting(ms) {
  const m = Math.round(ms / 60000);
  if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} s`;
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
export const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

export const STATES = {
  processing: ['In elaborazione', 'run'], idle: ['Inattivo', 'ok'], waiting: ['In attesa', 'ok'], paused: ['In pausa', 'wait'], attention: ['Richiede intervento', 'warn'],
  error: ['Errore', 'bad'], reconnecting: ['Riconnessione', 'wait'], offline: ['Offline', 'off'], unknown: ['Stato sconosciuto', 'off'], revoked: ['Scollegato', 'off'],
};
/**
 * Lo stato di un computer, tenendo separati collegamento e lavoro. Un lavoro
 * «in corso» di un computer che non risponde non si racconta come attuale.
 * @returns {{key: string, label: string, tone: string, fresh: boolean, seen: string|null}}
 */
export function deviceState(device, session, now) {
  const out = (key, fresh) => ({ key, label: STATES[key][0], tone: STATES[key][1], fresh, seen: device.last_seen_at });
  if (device.revoked_at) return out('revoked', false);
  if (!device.last_seen_at) return out('unknown', false);
  const silent = (now - t(device.last_seen_at)) / 1000; const beat = device.heartbeat_seconds || 30;
  if (silent > beat * 4 + 30) return out('offline', false);
  if (silent > beat * 2 + 15) return out('reconnecting', false);
  return out(session && STATES[session.status] ? session.status : 'unknown', true);
}

export const JOB_STATES = {
  queued: ['In attesa', 'off'], preparing: ['In preparazione', 'run'], running: ['In esecuzione', 'run'], paused: ['In pausa', 'wait'], attention: ['Richiede intervento', 'warn'],
  completed: ['Completata', 'good'], failed: ['Fallita', 'bad'], cancelled: ['Annullata', 'off'],
};
export const OPEN = ['queued', 'preparing', 'running', 'paused', 'attention'];
export const isOpen = (job) => OPEN.includes(job.status);
export const isActive = (job) => ['preparing', 'running', 'paused', 'attention'].includes(job.status);
export function jobState(job, now) {
  if (job.status === 'queued') {
    if (!job.auto_start) return ['Avvio manuale', 'wait'];
    if (job.run_at && t(job.run_at) > now) return [`Programmata: ${when(job.run_at, now)}`, 'off'];
  }
  if (job.status === 'completed' && job.failed) return ['Completata con errori', 'warn'];
  return JOB_STATES[job.status] || [job.status, 'off'];
}
export const ITEM_STATES = { pending: ['In attesa', 'off'], running: ['In lavorazione', 'run'], completed: ['Fatto', 'good'], failed: ['Non riuscito', 'bad'], skipped: ['Saltato', 'off'], attention: ['Da verificare', 'warn'] };
export const itemState = (it) => (it.status === 'completed' ? [{ check: 'Provato', draft: 'In bozza', publish: 'Pubblicato' }[it.mode] || 'Fatto', 'good'] : ITEM_STATES[it.status] || [it.status, 'off']);
export const TYPES = { publish: 'Pubblica su Vinted', prepare: 'Prepara la coda', sync: 'Aggiorna l’archivio', verify: 'Controlla i pubblicati' };
export const MODES = { publish: 'Pubblica', draft: 'Salva in bozza', check: 'Solo prova' };
export const PRIORITY = ['Bassa', 'Normale', 'Alta'];
export const jobTitle = (j) => j.title || TYPES[j.type] || 'Operazione';
export const remaining = (j) => Math.max(0, (j.total || 0) - (j.done || 0) - (j.failed || 0) - (j.skipped || 0));

export const COMMANDS = {
  START_JOB: 'Avvia ora', PAUSE_JOB: 'Pausa', RESUME_JOB: 'Riprendi', CANCEL_JOB: 'Annulla', SKIP_ITEM: 'Salta annuncio', RETRY_ITEM: 'Riprova annuncio', RETRY_FAILED_ITEMS: 'Riprova i falliti',
  UPDATE_ITEM: 'Correggi annuncio', REQUEST_STATUS: 'Aggiorna stato', REQUEST_SCREENSHOT: 'Schermata', REFRESH_CATALOG: 'Aggiorna annunci', CHECK_UPDATE: 'Cerca aggiornamenti', INSTALL_UPDATE: 'Aggiorna DuoFind',
};
/**
 * L'aggiornamento di DuoFind su un computer: cosa dire e se si può chiedere.
 * @returns {null|{state: string, title: string, text: string, version?: string}} null: quel DuoFind non lo sa fare
 */
export function updateState(device, now) {
  const caps = device.capabilities || {}; const u = caps.update; const j = u?.job;
  if (!u || !caps.commands?.includes('INSTALL_UPDATE')) return null;
  if (j?.status === 'waiting') return { state: 'busy', title: 'Aggiornamento in attesa', text: 'Parte appena il computer ha finito il lavoro in corso.' };
  if (j?.status === 'running' || j?.status === 'restarting') return { state: 'busy', title: j.to ? `Passa a DuoFind ${j.to}` : 'Aggiorna DuoFind', text: `${j.phase || 'In corso'}…` };
  const recent = j?.message && now - t(j.at) < 24 * 3600e3;
  if (u.newer) {
    const failed = recent && j.status === 'failed';
    return { state: 'new', version: u.latest, failed, title: failed ? 'Aggiornamento non riuscito' : `C’è DuoFind ${u.latest}`,
      text: failed ? j.message.replace(/^Aggiornamento non riuscito: /, '') : u.folder === 'ready' ? 'Dopo si riavvia da solo. Annunci, coda e lotti in pausa restano.' : 'Serve prima un permesso, una volta sola, dal computer: DuoFind, Impostazioni, DuoFind Remote, «Dai il permesso».' };
  }
  return { state: 'latest', failed: recent && j.status === 'failed', title: '', text: recent ? j.message : '' };
}
export const COMMAND_STATES = {
  pending: ['Inviato', 'off'], acknowledged: ['Ricevuto', 'run'], executing: ['In esecuzione', 'run'], completed: ['Fatto', 'good'], failed: ['Non riuscito', 'bad'], expired: ['Scaduto', 'warn'], cancelled: ['Annullato', 'off'],
};
export const commandOpen = (c) => ['pending', 'acknowledged', 'executing'].includes(c.status);

/** Tempo che manca: solo se il computer lo sta calcolando e lo stato è recente. */
export const etaText = (session, fresh) => (fresh && session?.status === 'processing' && session?.progress?.eta_seconds > 0 ? `circa ${lasting(session.progress.eta_seconds * 1000)}` : '');

/** Le parole di un filtro di operazione, per il riepilogo. */
export function describeSource(s = {}, meta = {}) {
  if (s.kind === 'selection') return plural(s.ids?.length || 0, 'annuncio scelto', 'annunci scelti');
  if (s.kind === 'queue') return 'Quelli già pronti nella coda del computer';
  const bits = [];
  if (s.category) bits.push(s.category);
  if (s.store_category) bits.push(meta.store?.categories?.find((c) => c.id === s.store_category)?.label || 'Categoria del negozio');
  if (s.kind === 'ebay_category') bits.push(meta.ebay_categories?.find((c) => String(c.id ?? c[0]) === String(s.category_id))?.label || 'Ricerca su eBay');
  if (s.text) bits.push(`«${s.text}»`);
  if (s.price_min != null || s.price_max != null) bits.push(s.price_min == null ? `fino a ${euro(s.price_max)}` : s.price_max == null ? `da ${euro(s.price_min)}` : `da ${euro(s.price_min)} a ${euro(s.price_max)}`);
  return bits.join(', ') || 'Tutti quelli non ancora su Vinted';
}
