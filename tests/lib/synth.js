// Generatore di foto sintetiche di prodotti (nessuna foto reale, nessun dato
// personale). Ogni prodotto ha forma, colori e motivo propri; ogni "scatto"
// ha sfondo, posizione, luce e trama proprie. Le varianti simulano ciò che
// succede ripubblicando la stessa foto su un'altra piattaforma:
// ridimensionamento, compressione JPEG, luminosità/contrasto, leggero ritaglio.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pickOf = (r, arr) => arr[Math.floor(r() * arr.length)];
export const between = (r, a, b) => a + (b - a) * r();

export const KINDS = ['shoe', 'tshirt', 'hoodie', 'jeans', 'bag', 'jacket', 'dress', 'cap', 'box', 'watch'];

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

// ---------------------------------------------------------------- Forme (riquadro -150..150)

const SHAPES = {
  shoe(c) {
    c.moveTo(-135, 40); c.bezierCurveTo(-142, -8, -92, -38, -42, -44); c.lineTo(8, -72);
    c.bezierCurveTo(40, -84, 72, -62, 82, -30); c.bezierCurveTo(122, -12, 142, 8, 138, 40); c.closePath();
  },
  tshirt(c) {
    c.moveTo(-58, -122); c.quadraticCurveTo(0, -88, 58, -122); c.lineTo(132, -92); c.lineTo(152, -28); c.lineTo(104, -14);
    c.lineTo(100, 132); c.lineTo(-100, 132); c.lineTo(-104, -14); c.lineTo(-152, -28); c.lineTo(-132, -92); c.closePath();
  },
  hoodie(c) {
    c.moveTo(-50, -110); c.quadraticCurveTo(0, -150, 50, -110); c.lineTo(120, -90); c.lineTo(150, 110); c.lineTo(115, 115);
    c.lineTo(98, -10); c.lineTo(96, 135); c.lineTo(-96, 135); c.lineTo(-98, -10); c.lineTo(-115, 115); c.lineTo(-150, 110); c.lineTo(-120, -90); c.closePath();
  },
  jeans(c) {
    c.moveTo(-92, -132); c.lineTo(92, -132); c.lineTo(104, 140); c.lineTo(16, 140); c.lineTo(0, -38); c.lineTo(-16, 140); c.lineTo(-104, 140); c.closePath();
  },
  bag(c) {
    c.moveTo(-118, -40); c.lineTo(118, -40); c.lineTo(140, 118); c.lineTo(-140, 118); c.closePath();
  },
  jacket(c) {
    c.moveTo(-45, -125); c.lineTo(45, -125); c.lineTo(125, -95); c.lineTo(148, 120); c.lineTo(112, 124); c.lineTo(100, -5);
    c.lineTo(98, 138); c.lineTo(-98, 138); c.lineTo(-100, -5); c.lineTo(-112, 124); c.lineTo(-148, 120); c.lineTo(-125, -95); c.closePath();
  },
  dress(c) {
    c.moveTo(-48, -132); c.lineTo(48, -132); c.lineTo(60, -58); c.quadraticCurveTo(110, 40, 132, 136); c.lineTo(-132, 136);
    c.quadraticCurveTo(-110, 40, -60, -58); c.closePath();
  },
  cap(c) {
    c.moveTo(-110, 20); c.bezierCurveTo(-110, -110, 110, -110, 110, 20); c.lineTo(150, 34); c.quadraticCurveTo(60, 62, -110, 30); c.closePath();
  },
  box(c) {
    c.roundRect(-140, -90, 280, 180, 26);
  },
  watch(c) {
    c.rect(-38, -150, 76, 300); c.moveTo(78, 0); c.arc(0, 0, 78, 0, Math.PI * 2);
  },
};

function details(c, kind, p, r) {
  c.lineWidth = 6; c.strokeStyle = p.accent; c.fillStyle = p.accent;
  switch (kind) {
    case 'shoe':
      c.fillStyle = p.sole; c.beginPath(); c.roundRect(-142, 36, 284, 30, 14); c.fill();
      c.strokeStyle = p.accent; c.lineWidth = 10; c.beginPath(); c.moveTo(-90, 12); c.bezierCurveTo(-30, 30, 40, -20, 100, -10); c.stroke();
      c.strokeStyle = shade(p.color, 0.6); c.lineWidth = 4;
      for (let i = 0; i < 5; i++) { c.beginPath(); c.moveTo(-24 + i * 12, -52 + i * 4); c.lineTo(-8 + i * 12, -38 + i * 4); c.stroke(); }
      break;
    case 'tshirt': case 'hoodie': case 'jacket': {
      if (kind === 'jacket') { c.beginPath(); c.moveTo(0, -120); c.lineTo(0, 136); c.stroke(); c.fillRect(-80, 50, 50, 8); c.fillRect(30, 50, 50, 8); }
      if (kind === 'hoodie') { c.beginPath(); c.roundRect(-60, 40, 120, 60, 16); c.stroke(); }
      if (p.print === 'circle') { c.beginPath(); c.arc(0, -20, 34, 0, Math.PI * 2); c.fill(); }
      if (p.print === 'band') c.fillRect(-100, -40, 200, 26);
      break;
    }
    case 'jeans':
      c.strokeStyle = p.accent; c.lineWidth = 3; c.setLineDash([8, 6]);
      c.beginPath(); c.moveTo(-90, -110); c.lineTo(90, -110); c.stroke();
      c.beginPath(); c.moveTo(-70, -100); c.quadraticCurveTo(-60, -60, -30, -70); c.stroke();
      c.beginPath(); c.moveTo(70, -100); c.quadraticCurveTo(60, -60, 30, -70); c.stroke(); c.setLineDash([]);
      break;
    case 'bag':
      c.strokeStyle = shade(p.color, -0.35); c.lineWidth = 12; c.beginPath(); c.arc(0, -40, 70, Math.PI, 0); c.stroke();
      c.fillStyle = shade(p.color, -0.2); c.beginPath(); c.moveTo(-118, -40); c.lineTo(118, -40); c.lineTo(100, 30); c.lineTo(-100, 30); c.closePath(); c.fill();
      c.fillStyle = p.accent; c.beginPath(); c.arc(0, 24, 12, 0, Math.PI * 2); c.fill();
      break;
    case 'dress':
      c.fillRect(-58, -50, 116, 14);
      break;
    case 'cap':
      c.beginPath(); c.arc(0, -40, 22, 0, Math.PI * 2); c.fill();
      break;
    case 'box':
      c.fillStyle = shade(p.color, -0.45); c.beginPath(); c.roundRect(-110, -64, 160, 128, 10); c.fill();
      c.fillStyle = p.accent; for (let i = 0; i < 4; i++) { c.beginPath(); c.arc(90, -40 + i * 26, 8, 0, Math.PI * 2); c.fill(); }
      break;
    case 'watch':
      c.fillStyle = '#f4f4f4'; c.beginPath(); c.arc(0, 0, 60, 0, Math.PI * 2); c.fill();
      c.strokeStyle = '#222'; c.lineWidth = 5; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -44); c.moveTo(0, 0); c.lineTo(30, 12); c.stroke();
      c.fillStyle = p.accent; for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.fillRect(Math.cos(a) * 50 - 2, Math.sin(a) * 50 - 2, 4, 4); }
      break;
    default:
  }
  if (p.logo) {
    c.fillStyle = p.logoColor; c.font = `bold ${kind === 'shoe' ? 22 : 26}px Arial, sans-serif`; c.textAlign = 'center';
    const y = { shoe: -2, cap: -62, bag: 80, box: 70, watch: 112, jeans: -88, dress: 30 }[kind] ?? 20;
    c.fillText(p.logo, kind === 'shoe' ? 40 : 0, y);
  }
  void r;
}

function pattern(c, p) {
  c.strokeStyle = p.patternColor; c.fillStyle = p.patternColor; c.lineWidth = p.patternWidth;
  if (p.pattern === 'stripes') {
    for (let x = -320; x < 320; x += p.patternGap) { c.beginPath(); c.moveTo(x, -170); c.lineTo(x + p.patternTilt, 170); c.stroke(); }
  } else if (p.pattern === 'dots') {
    for (let y = -160; y < 160; y += p.patternGap) for (let x = -160; x < 160; x += p.patternGap) { c.beginPath(); c.arc(x + ((y / p.patternGap) % 2) * p.patternGap / 2, y, p.patternWidth, 0, Math.PI * 2); c.fill(); }
  } else if (p.pattern === 'check') {
    c.globalAlpha = 0.55;
    for (let x = -160; x < 160; x += p.patternGap) { c.fillRect(x, -170, p.patternWidth * 2, 340); c.fillRect(-170, x, 340, p.patternWidth * 2); }
    c.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- API

const PALETTE = ['#1f1f24', '#f3f3f0', '#c62828', '#1565c0', '#2e7d32', '#f9a825', '#6a1b9a', '#8d6e63', '#ef6c00', '#90a4ae', '#ad1457', '#00838f', '#4e342e', '#283593', '#9e9d24'];
const BGS = ['#ffffff', '#f1eee8', '#e7ecef', '#efe7dc', '#dfe6dd', '#f4f0f6', '#d9d4cc', '#eae6df'];

// Descrizione visiva di un prodotto (stessa per tutte le sue foto).
export function productLook(r, { kind = pickOf(r, KINDS), color = pickOf(r, PALETTE), logo = '' } = {}) {
  let accent = pickOf(r, PALETTE);
  if (accent === color) accent = PALETTE[(PALETTE.indexOf(color) + 5) % PALETTE.length];
  return {
    kind, color, accent, logo, logoColor: r() < 0.5 ? accent : '#ffffff',
    sole: r() < 0.6 ? '#f5f5f5' : shade(color, -0.4),
    pattern: pickOf(r, ['solid', 'solid', 'stripes', 'dots', 'check']),
    patternColor: shade(accent, 0.15), patternGap: Math.round(between(r, 16, 40)), patternWidth: Math.round(between(r, 3, 8)), patternTilt: Math.round(between(r, -60, 60)),
    print: pickOf(r, ['none', 'circle', 'band']),
  };
}

// Inquadratura di uno scatto (sfondo, posizione, luce).
export function shotOf(r, view = 0) {
  return {
    view, bg: pickOf(r, BGS), floor: r() < 0.5, dx: between(r, -0.08, 0.08), dy: between(r, -0.06, 0.06),
    scale: between(r, 0.82, 1.08), rot: between(r, -0.12, 0.12), light: between(r, -0.18, 0.18), texture: Math.floor(r() * 1e9),
  };
}

/** Disegna una foto del prodotto. */
export function renderPhoto(look, shot, W = 480, H = 480) {
  const cv = canvas(W, H);
  const c = cv.getContext('2d');
  c.fillStyle = shot.bg; c.fillRect(0, 0, W, H);
  if (shot.floor) { c.fillStyle = shade(shot.bg, -0.08); c.fillRect(0, H * 0.68, W, H * 0.32); }
  // trama dello sfondo (diversa per ogni scatto)
  const tr = mulberry32(shot.texture);
  c.globalAlpha = 0.06;
  for (let i = 0; i < 60; i++) { c.fillStyle = tr() < 0.5 ? '#000' : '#fff'; c.fillRect(tr() * W, tr() * H, 4 + tr() * 90, 1 + tr() * 3); }
  c.globalAlpha = 1;

  const s = (Math.min(W, H) / 360) * shot.scale;
  c.save();
  c.translate(W / 2 + shot.dx * W, H / 2 + shot.dy * H);
  // viste: 0 fronte, 1 retro (specchiata e più piccola), 2 dettaglio (zoom), 3 etichetta
  if (shot.view === 1) c.scale(-0.86, 0.86);
  if (shot.view === 2) { c.scale(2.1, 2.1); c.translate(-40, 10); }
  c.rotate(shot.rot);
  c.scale(s, s);
  // ombra
  c.fillStyle = 'rgba(0,0,0,0.13)'; c.beginPath(); c.ellipse(8, 150, 150, 16, 0, 0, Math.PI * 2); c.fill();
  c.beginPath(); SHAPES[look.kind](c);
  c.fillStyle = look.color; c.fill();
  c.save(); c.clip(); pattern(c, look);
  // volume: gradiente sul prodotto
  const g = c.createLinearGradient(-150, -150, 150, 150);
  g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(0,0,0,0.22)');
  c.fillStyle = g; c.fillRect(-170, -170, 340, 340);
  c.restore();
  c.strokeStyle = shade(look.color, -0.45); c.lineWidth = 3; c.stroke();
  details(c, look.kind, look);
  if (shot.view === 3) {
    c.fillStyle = '#fbfbf7'; c.strokeStyle = '#999'; c.lineWidth = 2;
    c.beginPath(); c.roundRect(-70, -60, 140, 110, 8); c.fill(); c.stroke();
    c.fillStyle = '#222'; c.font = 'bold 22px Arial, sans-serif'; c.textAlign = 'center';
    c.fillText(look.logo || 'MADE IN', 0, -22); c.font = '18px Arial, sans-serif'; c.fillText(look.sizeLabel || 'SIZE', 0, 10); c.fillText(look.kind.toUpperCase(), 0, 36);
  }
  c.restore();
  // luce
  const lg = c.createLinearGradient(0, 0, W, H);
  const L = shot.light;
  lg.addColorStop(0, L >= 0 ? `rgba(255,255,255,${L})` : `rgba(0,0,0,${-L})`);
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = lg; c.fillRect(0, 0, W, H);
  return cv;
}

export async function toJpeg(cv, quality = 0.9) {
  if (cv.convertToBlob) return cv.convertToBlob({ type: 'image/jpeg', quality });
  return new Promise((res) => cv.toBlob(res, 'image/jpeg', quality));
}

/**
 * Variante di una foto, come se fosse stata ripubblicata altrove.
 * @param {OffscreenCanvas|HTMLCanvasElement} src
 * @param {{scale?: number, quality?: number, brightness?: number, contrast?: number, crop?: number[]}} t
 *   crop = [sinistra, alto, destra, basso] in frazioni (es. 0.05)
 */
export async function variant(src, { scale = 1, quality = 0.85, brightness = 0, contrast = 1, crop = [0, 0, 0, 0] } = {}) {
  const W = src.width; const H = src.height;
  const sx = Math.round(W * crop[0]); const sy = Math.round(H * crop[1]);
  const sw = Math.round(W * (1 - crop[0] - crop[2])); const sh = Math.round(H * (1 - crop[1] - crop[3]));
  const dw = Math.max(16, Math.round(sw * scale)); const dh = Math.max(16, Math.round(sh * scale));
  const cv = canvas(dw, dh);
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.imageSmoothingQuality = 'high';
  c.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
  if (brightness || contrast !== 1) {
    const img = c.getImageData(0, 0, dw, dh);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, (d[i + k] - 128) * contrast + 128 + brightness * 255));
    }
    c.putImageData(img, 0, 0);
  }
  return toJpeg(cv, quality);
}

// Variante casuale "realistica" (parametri entro i limiti della specifica).
export function randomTransform(r) {
  const t = {};
  const n = 1 + Math.floor(r() * 3); // 1-3 modifiche combinate
  const opts = ['scale', 'quality', 'brightness', 'crop', 'contrast'];
  for (let i = 0; i < n; i++) {
    const o = opts.splice(Math.floor(r() * opts.length), 1)[0];
    if (o === 'scale') t.scale = between(r, 0.45, 0.85);
    if (o === 'quality') t.quality = between(r, 0.45, 0.7);
    if (o === 'brightness') t.brightness = between(r, -0.14, 0.14);
    if (o === 'contrast') t.contrast = between(r, 0.85, 1.15);
    if (o === 'crop') { const m = between(r, 0.02, 0.07); t.crop = [m * r(), m * r(), m * r(), m * r()].map((x) => x + 0.01); }
  }
  if (!t.quality) t.quality = between(r, 0.7, 0.9);
  return t;
}
