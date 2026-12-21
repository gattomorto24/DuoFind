// Riconcilia la coda con lo storico di CronoBridge e gli annunci recenti.
import { parseVintedProfileInput, parseWardrobePage } from '../import/vinted-profile.js';
import { challengeOf, VINTED_DOMAINS } from './listing-status.js';
import '../../../cronobridge/autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;
export const PUBLICATION_REVIEW = 'duofindVintedPublicationReview';

export function heldPublicationKeys(queue, archive, review) {
  const { changes } = reviewPublications(queue, archive, []);
  return new Set([...changes.keys(), ...(review?.possible || []).map(item => item.key)]);
}

function sourceKey(key, url) {
  const ebayId = /^duofind:ebay:(\d+)$/.exec(String(key || ''))?.[1]
    || /^https?:\/\/(?:[^/]+\.)?ebay\.[^/]+\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?:[/?#]|$)/i.exec(String(url || ''))?.[1];
  return ebayId ? `ebay:${ebayId}` : key || '';
}

function itemLink(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' && VINTED_DOMAINS.includes(parsed.hostname.replace(/^www\./, '')) && core.isSuccessPath(parsed.pathname)) {
      return parsed.origin + parsed.pathname;
    }
  } catch { /* Il record può non avere un link all'annuncio. */ }
  return '';
}

const titleKey = (title) => core.normalize(core.vintedTitle(title, { plain: true }));

export function publishedEbayHistory(archive) {
  return [...new Set((Array.isArray(archive) ? archive : [])
    .filter(entry => entry.platform === 'vinted' && entry.status === 'published')
    .map(entry => sourceKey(entry.metadata?.key, entry.source_url))
    .filter(key => key.startsWith('ebay:')))];
}

export function reviewPublications(queue, archive, recent) {
  const completed = new Map();
  for (const entry of Array.isArray(archive) ? archive : []) {
    if (entry.platform !== 'vinted' || entry.status !== 'published') continue;
    const key = sourceKey(entry.metadata?.key, entry.source_url);
    if (key) completed.set(key, { title: entry.title, url: itemLink(entry.listing_url), at: entry.published_at });
  }
  for (const item of queue) {
    if (item.status !== 'published') continue;
    const key = sourceKey(item.key, item.ebayUrl || item.itemUrl);
    const previous = completed.get(key);
    completed.set(key, { title: item.title, url: itemLink(item.vintedListingUrl) || previous?.url || '', at: item.completedAt || previous?.at });
  }

  const onlineByTitle = new Map();
  for (const item of recent) {
    const key = titleKey(item.title);
    if (key && !onlineByTitle.has(key)) onlineByTitle.set(key, item);
  }
  const possible = [];
  const changes = new Map();
  for (const item of queue) {
    if (item.status !== 'pending') continue;
    const saved = completed.get(sourceKey(item.key, item.ebayUrl || item.itemUrl));
    if (saved) {
      changes.set(item.key, { status: 'published', autoError: '', autoCheck: '', completedAt: saved.at || item.completedAt, vintedListingUrl: saved.url });
      continue;
    }
    const match = onlineByTitle.get(titleKey(item.title));
    if (match) possible.push({ key: item.key, title: item.title, url: itemLink(match.url) });
  }
  return { changes, possible, published: [...completed.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))) };
}

/** Un controllo breve e in sola lettura. Le pagine non lette non provano un'assenza. */
export async function recentVintedPublications(settings, fallbackProfile, request, ctl) {
  const raw = settings?.profiles?.vinted;
  const inputs = (Array.isArray(raw) ? raw : String(raw || '').split(/[\n,;]+/)).filter(value => String(value).trim());
  const profiles = [...inputs, fallbackProfile].map(parseVintedProfileInput);
  const who = profiles.find(profile => !profile.error);
  if (!who) return { items: [], pages: 0 };
  const found = new Map();
  for (let page = 1; page <= 3; page++) {
    if (ctl.stopped) throw new Error('Verifica interrotta.');
    const response = await request({ memberId: who.memberId, domain: who.domain, page, delayMs: 2000 });
    const challenge = challengeOf(response.status || 0, response.html || '', response.finalUrl || '');
    if (challenge || response.status !== 200 || !Array.isArray(response.json?.items)) {
      throw new Error(`Verifica su Vinted interrotta. ${challenge || response.error || `Risposta HTTP ${response.status || 'non disponibile'}`}.`);
    }
    const parsed = parseWardrobePage(response.json, who);
    for (const item of parsed.items) found.set(item.externalId, item);
    if (!parsed.items.length || (parsed.totalPages !== null ? page >= parsed.totalPages : parsed.items.length < 20) || page === 3) {
      return { items: [...found.values()], pages: page };
    }
  }
}
