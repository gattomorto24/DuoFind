// Grafici SVG/HTML senza librerie: barra segmentata e istogramma.
// Specifiche: colonne <= 24px con estremità arrotondate di 4px, griglia
// sottile, testi con i colori del testo, tooltip al passaggio del mouse.

import { esc, fmtNum } from '../lib/dom.js';

// Barra segmentata (un totale diviso in parti) con legenda.
// parts: [{label, value, color (variabile CSS), ink: 'light'|'dark'}]
export function segmentedBar(parts, { ariaLabel = 'Composizione' } = {}) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return '<p class="muted small">Nessun dato.</p>';
  const blocks = parts.filter((p) => p.value > 0).map((p) => {
    const share = p.value / total;
    const pct = Math.round(share * 100);
    const label = share >= 0.08 ? `${pct}%` : '';
    return `<div style="flex:${p.value} 1 0;background:var(${p.color})" class="${p.ink === 'dark' ? 'dark-ink' : ''}" title="${esc(p.label)}: ${fmtNum(p.value)} (${pct}%)" role="img" aria-label="${esc(p.label)}: ${fmtNum(p.value)}, ${pct}%">${label}</div>`;
  }).join('');
  const legend = parts.map((p) => `<span><i style="background:var(${p.color})"></i>${esc(p.label)} <b>${fmtNum(p.value)}</b></span>`).join('');
  return `<div class="segbar" role="group" aria-label="${esc(ariaLabel)}">${blocks}</div><div class="legend">${legend}</div>`;
}

// Istogramma a colonne (una sola serie) con linee di soglia etichettate.
// bins: [{label, value, from, to}], thresholds: [{value, label}] sul dominio di bins (from/to)
export function histogram(el, bins, { thresholds = [], domain = [0, 100], height = 200, unit = 'coppie' } = {}) {
  const W = 640; const H = height; const m = { t: 22, r: 8, b: 26, l: 34 };
  const iw = W - m.l - m.r; const ih = H - m.t - m.b;
  const max = Math.max(1, ...bins.map((b) => b.value));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const x = (v) => m.l + ((v - domain[0]) / (domain[1] - domain[0])) * iw;
  const y = (v) => m.t + ih - (v / top) * ih;
  const band = iw / bins.length;
  const bw = Math.min(24, band * 0.7);
  let g = '';
  for (let v = 0; v <= top; v += step) {
    g += `<line class="grid-line" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v)}</text>`;
  }
  g += `<line class="axis-line" x1="${m.l}" x2="${W - m.r}" y1="${y(0)}" y2="${y(0)}"/>`;
  bins.forEach((b, i) => {
    const cx = m.l + band * i + band / 2;
    const h = y(0) - y(b.value);
    if (b.value > 0) {
      const r = Math.min(4, h / 2, bw / 2);
      const x0 = cx - bw / 2; const y0 = y(b.value); const y1 = y(0);
      g += `<path class="col" d="M${x0},${y1} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bw - r} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} V${y1} Z"/>`;
    }
    g += `<rect class="hit" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}" fill="transparent" data-tip="${esc(b.label)}: ${fmtNum(b.value)} ${unit}"/>`;
    if (i % 2 === 0 || bins.length <= 8) g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${esc(b.short ?? b.label)}</text>`;
  });
  for (const t of thresholds) {
    const tx = x(t.value);
    g += `<line class="thr" x1="${tx}" x2="${tx}" y1="${m.t - 4}" y2="${y(0)}"/><text x="${tx + 4}" y="${m.t - 8}">${esc(t.label)}</text>`;
  }
  el.innerHTML = `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Distribuzione dei punteggi">${g}</svg></div>`;
  const chart = el.firstElementChild;
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.hidden = true;
  chart.append(tip);
  chart.addEventListener('mousemove', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    const r = chart.getBoundingClientRect();
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    tip.style.left = `${e.clientX - r.left}px`;
    tip.style.top = `${e.clientY - r.top}px`;
  });
  chart.addEventListener('mouseleave', () => { tip.hidden = true; });
}

function niceStep(max) {
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const n = raw / p;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p);
}
