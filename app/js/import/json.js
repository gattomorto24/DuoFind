// JSON -> tabella {headers, records}: trova l'elenco degli annunci anche se
// annidato e appiattisce gli oggetti (chiavi "a.b"), unendo gli elenchi di foto.

const LIST_KEYS = ['listings', 'items', 'annunci', 'data', 'results', 'products', 'articoli', 'records', 'rows'];

function findArray(data, depth = 0) {
  if (Array.isArray(data)) return data.filter((x) => x && typeof x === 'object');
  if (!data || typeof data !== 'object' || depth > 3) return null;
  for (const k of LIST_KEYS) if (Array.isArray(data[k])) return findArray(data[k], depth + 1);
  for (const v of Object.values(data)) {
    const r = findArray(v, depth + 1);
    if (r && r.length) return r;
  }
  return null;
}

const urlOf = (o) => o.url || o.src || o.href || o.full_size_url || o.image || o.link || null;

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined) out[key] = '';
    else if (Array.isArray(v)) {
      if (v.every((x) => x === null || typeof x !== 'object')) out[key] = v.filter((x) => x !== null).join(' | ');
      else if (v.every((x) => x && typeof x === 'object' && urlOf(x))) out[key] = v.map(urlOf).join(' | ');
      else out[key] = JSON.stringify(v);
    } else if (typeof v === 'object') {
      if (Object.keys(v).length <= 12) flatten(v, key, out); else out[key] = JSON.stringify(v);
    } else out[key] = v;
  }
  return out;
}

export function jsonToTable(data) {
  const arr = findArray(data);
  if (!arr || !arr.length) throw new Error('Nel file JSON non è stato trovato un elenco di annunci');
  const headers = [];
  const seen = new Set();
  const records = arr.map((o) => {
    const flat = flatten(o);
    for (const k of Object.keys(flat)) if (!seen.has(k)) { seen.add(k); headers.push(k); }
    return Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
  });
  for (const r of records) for (const h of headers) if (!(h in r)) r[h] = '';
  return { headers, records };
}
