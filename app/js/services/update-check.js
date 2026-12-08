// Controllo degli aggiornamenti di DuoFind sulle «release» di GitHub.
//
// Si legge solo la pagina pubblica dell'ultima release del repository
// indicato (api.github.com/repos/<proprietario>/<nome>/releases/latest):
// nessun dato dell'utente viene inviato. L'installazione (self-update.js)
// scrive i file nuovi nella STESSA cartella, così il browser mantiene lo
// stesso ID dell'estensione e tutti i dati (annunci, coda, armadio) restano.

export const REPO_RE = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
export const ASSET_RE = /^DuoFind-estensione-[\d.]+\.zip$/i;
export const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;

/** Normalizza "owner/repo" o un indirizzo github.com/owner/repo; '' se non valido. */
export function normalizeRepo(value) {
  let s = String(value || '').trim();
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+\/[^/\s#?]+)/i.exec(s);
  if (m) s = m[1];
  s = s.replace(/\.git$/i, '').replace(/\/+$/, '');
  return REPO_RE.test(s) ? s : '';
}

const parts = (v) => String(v || '').trim().replace(/^v/i, '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));

/** Confronta due versioni "1.2.3" (anche "v1.2.3"): >0 se a è più nuova di b. */
export function compareVersions(a, b) {
  const pa = parts(a); const pb = parts(b);
  if (pa.some(Number.isNaN) || pb.some(Number.isNaN)) return 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Riassunto di una release di GitHub rispetto alla versione installata. */
export function releaseInfo(json, current) {
  if (!json || typeof json !== 'object' || json.draft || json.prerelease) return null;
  const version = String(json.tag_name || '').replace(/^v/i, '');
  if (!/^\d+(\.\d+){0,3}$/.test(version)) return null;
  const asset = (Array.isArray(json.assets) ? json.assets : []).find((a) => ASSET_RE.test(String(a?.name || '')));
  const safe = (u) => (/^https:\/\/github\.com\//i.test(String(u || '')) ? String(u) : '');
  return {
    version,
    newer: compareVersions(version, current) > 0,
    name: String(json.name || `DuoFind ${version}`).slice(0, 120),
    notes: String(json.body || '').slice(0, 4000),
    publishedAt: json.published_at || null,
    pageUrl: safe(json.html_url),
    assetUrl: asset ? safe(asset.browser_download_url) : '',
    assetName: asset ? String(asset.name) : '',
    assetSize: asset ? Number(asset.size) || 0 : 0,
    // Impronta pubblicata da GitHub («sha256:…»): controllata dopo il download.
    assetDigest: asset ? (/^sha256:([0-9a-f]{64})$/i.exec(String(asset.digest || ''))?.[1] || '').toLowerCase() : '',
  };
}

/** Legge l'ultima release; lancia un errore comprensibile. */
export async function fetchLatestRelease(repo, current, { timeoutMs = 15000 } = {}) {
  const r = normalizeRepo(repo);
  if (!r) throw new Error('Repository GitHub non valido: scrivilo come proprietario/nome');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${r}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store', credentials: 'omit', signal: ctrl.signal,
    });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'GitHub non ha risposto' : 'GitHub non raggiungibile');
  } finally { clearTimeout(t); }
  if (res.status === 404) throw new Error('Nessuna release pubblicata (o repository privato/inesistente)');
  if (res.status === 403 || res.status === 429) throw new Error('GitHub chiede di riprovare più tardi (limite di richieste)');
  if (!res.ok) throw new Error(`GitHub ha risposto ${res.status}`);
  const info = releaseInfo(await res.json(), current);
  if (!info) throw new Error('L\'ultima release non ha un numero di versione valido (usa un tag come v1.4.1)');
  return { repo: r, ...info };
}
