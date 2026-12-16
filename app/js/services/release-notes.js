// Note di rilascio: quelle dentro DuoFind (app/js/data/release-notes.js,
// generate da CHANGELOG.md) più, se GitHub risponde, giorno e ora di
// pubblicazione e le versioni uscite dopo. Si legge solo l'elenco pubblico
// delle release del repository: nessun dato dell'utente viene inviato.

import { RELEASE_NOTES } from '../data/release-notes.js';
import { normalizeRepo, compareVersions } from './update-check.js';

export const FIRST_VERSION = '2.0.0';
const VERSION_RE = /^\d+\.\d+\.\d+$/;

const clean = (r) => ({
  version: String(r?.version || ''),
  publishedAt: r?.publishedAt && !Number.isNaN(Date.parse(r.publishedAt)) ? r.publishedAt : null,
  notes: String(r?.notes || '').slice(0, 20000),
});

/**
 * Unisce le note dentro DuoFind con quelle di GitHub: la data di GitHub
 * vince (è quella vera), il testo resta quello dentro DuoFind se c'è.
 * Solo dalla 2.0.0 in poi, dalla più nuova.
 */
export function mergeReleases(bundled = [], live = []) {
  const byVersion = new Map();
  for (const r of bundled.map(clean)) if (VERSION_RE.test(r.version)) byVersion.set(r.version, r);
  for (const r of live.map(clean)) {
    if (!VERSION_RE.test(r.version)) continue;
    const had = byVersion.get(r.version);
    byVersion.set(r.version, { version: r.version, publishedAt: r.publishedAt || had?.publishedAt || null, notes: had?.notes || r.notes });
  }
  return [...byVersion.values()]
    .filter((r) => compareVersions(r.version, FIRST_VERSION) >= 0)
    .sort((a, b) => compareVersions(b.version, a.version));
}

/** Le release di GitHub in forma {version, publishedAt, notes}; [] se non si può. */
export function liveFromGithub(json) {
  if (!Array.isArray(json)) return [];
  return json.filter((r) => r && !r.draft && !r.prerelease).map((r) => ({
    version: String(r.tag_name || '').replace(/^v/i, ''),
    publishedAt: r.published_at || null,
    // Il testo di GitHub a volte comincia con «## DuoFind 2.0.3»: il titolo c'è già.
    notes: String(r.body || '').replace(/^\s*#{1,3}\s*DuoFind\s+[\d.]+\s*\n/i, '').trim(),
  }));
}

let cache = null;

/** Note dentro DuoFind, subito. */
export const bundledReleases = () => mergeReleases(RELEASE_NOTES);

/** Note con le date di GitHub (una volta per apertura di DuoFind). Lancia un errore se GitHub non risponde. */
export async function fetchReleases(repo, { timeoutMs = 12000 } = {}) {
  if (cache) return cache;
  const r = normalizeRepo(repo);
  if (!r) throw new Error('Repository GitHub non indicato');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`https://api.github.com/repos/${r}/releases?per_page=100`, {
      headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', credentials: 'omit', signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`GitHub ha risposto ${res.status}`);
    cache = mergeReleases(RELEASE_NOTES, liveFromGithub(await res.json()));
    return cache;
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'GitHub non ha risposto' : e.message || 'GitHub non raggiungibile');
  } finally { clearTimeout(t); }
}

// ------------------------------------------------------------ Testo

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => escHtml(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');

/** Il poco Markdown del CHANGELOG (paragrafi, elenchi anche annidati, grassetto, codice) in HTML sicuro. */
export function notesToHtml(text) {
  const out = [];
  const stack = []; // rientri degli elenchi aperti
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  const closeLists = (to = -1) => { while (stack.length && stack.at(-1) > to) { out.push('</li></ul>'); stack.pop(); } };
  for (const raw of String(text || '').replace(/\r\n?/g, '\n').split('\n')) {
    const item = /^(\s*)[-*]\s+(.*)$/.exec(raw);
    if (item) {
      flushPara();
      const indent = item[1].length;
      if (!stack.length || indent > stack.at(-1)) { out.push('<ul><li>'); stack.push(indent); } else {
        closeLists(indent);
        if (!stack.length) { out.push('<ul><li>'); stack.push(indent); } else out.push('</li><li>');
      }
      out.push(inline(item[2]));
    } else if (!raw.trim()) {
      flushPara();
    } else if (stack.length && /^\s+/.test(raw)) {
      out.push(` ${inline(raw.trim())}`); // seguito della voce
    } else {
      closeLists();
      const h = /^#{1,4}\s+(.*)$/.exec(raw);
      if (h) { flushPara(); out.push(`<h4>${inline(h[1])}</h4>`); } else para.push(raw.trim());
    }
  }
  flushPara();
  closeLists();
  return out.join('');
}
