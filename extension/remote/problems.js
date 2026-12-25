// Cosa vuol dire, per chi guarda da lontano, il motivo scritto dal motore.
// Il testo resta quello del motore; qui si aggiunge un codice, se si può
// continuare, cosa si può fare e se serve qualcuno davanti al computer.
// Un motivo non riconosciuto resta «altro»: non si inventa una spiegazione.

const ITEM = ['retry', 'edit', 'skip'];
const RUN = ['resume', 'cancel'];

// [codice, titolo, espressione, { azioni, local: serve il computer, recoverable }]
const RULES = [
  ['uncertain', 'Pubblicazione da verificare', /^esito incerto/i, { actions: ['verify', 'confirm_absent'], recoverable: false }],
  ['skipped', 'Saltato da te', /^saltato da te/i, { actions: ['retry'], recoverable: true }],
  ['captcha', 'Verifica di sicurezza su eBay', /ebay.*(?:anti-?robot|captcha|chiede di accedere)/i, { actions: RUN, local: true, recoverable: true }],
  ['rate_limit', 'eBay ha limitato le letture', /ebay.*(?:HTTP 403|HTTP 429|rallentare|rifiuta altre letture)/i, { actions: RUN, recoverable: true }],
  ['captcha', 'Verifica di sicurezza su Vinted', /anti-?robot|captcha|verifica di sicurezza/i, { actions: RUN, local: true, recoverable: true }],
  ['rate_limit', 'Vinted ha chiesto di rallentare', /rallentare|troppe richieste|too many requests|HTTP 429/i, { actions: RUN, recoverable: true }],
  ['login', 'Accesso a Vinted scaduto', /effettuato l.accesso|rinnovare l.accesso|sessione scaduta/i, { actions: RUN, local: true, recoverable: true }],
  ['many_failures', 'Troppi annunci non riusciti di fila', /annunci di fila non riusciti/i, { actions: ['resume', 'retry_failed', 'cancel'], recoverable: true }],
  ['tab_closed', 'La scheda di lavoro si è chiusa', /scheda (?:di vinted|del pilota)/i, { actions: RUN, recoverable: true }],
  ['updated', 'DuoFind si è aggiornato', /duofind è stato aggiornato/i, { actions: RUN, recoverable: true }],
  ['no_draft', 'Bozze non disponibili', /non c.è «salva bozza»/i, { actions: ['cancel'], recoverable: false }],
  ['connection', 'Il computer non è in rete', /rete non raggiungibile|failed to fetch|networkerror/i, { actions: ['resume', 'cancel', 'retry'], recoverable: true }],
  ['profile', 'Profilo da collegare', /profilo (?:ebay|vinted) nelle|collega il profilo/i, { actions: ['cancel'], local: true, recoverable: false }],
  ['duplicate', 'Già su Vinted', /già su vinted|già pubblicat/i, { actions: [], recoverable: false }],
  ['category', 'Categoria da scegliere', /categori/i, { actions: ['category', ...ITEM], fields: ['category'], recoverable: true }],
  ['image', 'Foto non accettate o mancanti', /\bfoto\b/i, { actions: ['retry', 'skip'], recoverable: true }],
  ['min_price', 'Prezzo sotto il minimo', /sotto il minimo/i, { actions: ITEM, fields: ['price'], recoverable: true }],
  ['missing', 'Manca un dato', /da completare a mano|non compilati/i, { actions: ITEM, recoverable: true }],
  ['title', 'Titolo da correggere', /\btitolo\b/i, { actions: ITEM, fields: ['title'], recoverable: true }],
  ['isbn', 'ISBN da correggere', /\bisbn\b/i, { actions: ITEM, fields: ['isbn'], recoverable: true }],
  ['rejected', 'Vinted ha rifiutato i dati', /^vinted dice:/i, { actions: ITEM, recoverable: true }],
  ['form', 'Il modulo di Vinted non ha risposto', /modulo di vinted|tasto «carica»|boost/i, { actions: ['retry', 'skip'], recoverable: true }],
];

const FIELDS = [['condition', /condizion/i], ['size', /taglia/i], ['brand', /\bmarca\b/i], ['color', /colore/i], ['price', /prezzo/i], ['title', /titolo/i], ['isbn', /isbn/i], ['category', /categori/i]];

/** @returns {{code: string, title: string, message: string, actions: string[], fields: string[], local: boolean, recoverable: boolean}} */
export function describeProblem(reason, { stop = false } = {}) {
  const message = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const found = RULES.find(([, , re]) => re.test(message));
  const [code, title, , rule] = found || ['other', stop ? 'Operazione interrotta' : 'Annuncio non riuscito', null, { actions: stop ? RUN : ITEM, recoverable: true }];
  const fields = [...new Set([...(rule.fields || []), ...(code === 'missing' || code === 'rejected' ? FIELDS.filter(([, re]) => re.test(message)).map(([f]) => f) : [])])];
  return { code, title, message, actions: rule.actions, fields, local: Boolean(rule.local), recoverable: rule.recoverable };
}

export const isUncertain = (reason) => /^esito incerto\b/i.test(String(reason || ''));
