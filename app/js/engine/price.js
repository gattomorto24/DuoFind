// Prezzi: lettura da testo e confronto. Gli importi sono in centesimi interi.

const CURRENCY_SIGNS = [
  [/€|\beur(o|os)?\b/i, 'EUR'], [/£|\bgbp\b/i, 'GBP'], [/\bus\s?\$|\busd\b/i, 'USD'], [/\bchf\b/i, 'CHF'],
  [/\bpln\b|zł/i, 'PLN'], [/\bsek\b/i, 'SEK'], [/\bczk\b|kč/i, 'CZK'], [/\bhuf\b|\bft\b/i, 'HUF'], [/\bron\b|\blei\b/i, 'RON'],
  [/\bdkk\b/i, 'DKK'], [/\$/, 'USD'],
];

export function detectCurrency(text) {
  const s = String(text ?? '');
  for (const [re, code] of CURRENCY_SIGNS) if (re.test(s)) return code;
  return null;
}

// "38,00 €" / "EUR 1.250,00" / "1,250.00" / "38" / 38.5 -> centesimi (intero) o null.
// Se compaiono sia punto che virgola, il separatore decimale è l'ultimo.
// Se compare un solo separatore seguito da esattamente 3 cifre, è delle migliaia.
export function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) : null;
  let s = String(value).replace(/ /g, ' ');
  const m = s.match(/\d[\d.,' ]*/);
  if (!m) return null;
  s = m[0].replace(/[' ]/g, '').replace(/[.,]$/, '');
  const lc = s.lastIndexOf(','); const ld = s.lastIndexOf('.');
  let dec = null;
  if (lc >= 0 && ld >= 0) dec = lc > ld ? ',' : '.';
  else if (lc >= 0 || ld >= 0) {
    const sep = lc >= 0 ? ',' : '.';
    const parts = s.split(sep);
    dec = parts.length > 2 || parts[parts.length - 1].length === 3 ? null : sep;
  }
  if (dec === ',') s = s.replace(/\./g, '').replace(',', '.');
  else if (dec === '.') s = s.replace(/,/g, '');
  else s = s.replace(/[.,]/g, '');
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return null;
  return Math.round(n * 100);
}

// Similarità di prezzo in [0,1], o null se manca un prezzo o la valuta è diversa.
// Volutamente "morbida": 30 € contro 38 € dà ancora ~0.7.
export function priceSimilarity(a, b, currencyA = 'EUR', currencyB = 'EUR') {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a <= 0 || b <= 0) return null;
  if ((currencyA || 'EUR') !== (currencyB || 'EUR')) return null;
  const r = Math.min(a, b) / Math.max(a, b);
  if (r >= 0.9) return 1;
  return Math.max(0, (r - 0.5) / 0.4);
}

// Creare un Intl.NumberFormat è costoso: uno per valuta, riutilizzato.
const formatters = new Map();
export function formatCents(c, currency = 'EUR') {
  if (!Number.isInteger(c)) return '–';
  const cur = currency || 'EUR';
  try {
    let f = formatters.get(cur);
    if (!f) { f = new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur }); formatters.set(cur, f); }
    return f.format(c / 100);
  } catch {
    return `${(c / 100).toFixed(2)} ${cur}`.trim();
  }
}
