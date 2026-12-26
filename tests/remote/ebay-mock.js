// Un eBay finto, solo su questo computer, che si comporta come quello vero
// visto a dicembre 2026: elenco a pagine, altre foto con una richiesta a parte, intestazione con o senza accesso,
// rifiuti (HTTP 429) e verifica anti-robot. Dati inventati.
import { createServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ebayDescriptionPage, ebayItemPage, ebaySellerPage } from '../lib/listing-pages.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function certificate() {
  const dir = mkdtempSync(join(tmpdir(), 'duofind-cert-'));
  const bin = ['openssl', 'C:/Program Files/Git/usr/bin/openssl.exe', 'C:/Program Files/Git/mingw64/bin/openssl.exe'].find((p) => { try { execFileSync(p, ['version'], { stdio: 'ignore' }); return true; } catch { return false; } });
  if (!bin) return null;
  execFileSync(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=www.ebay.it', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  const pair = existsSync(join(dir, 'k.pem')) && { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
  rmSync(dir, { recursive: true, force: true });
  return pair;
}

/** @param {{pages: number[][]}} p */
export async function startEbay({ pages }) {
  const tls = certificate();
  if (!tls) return null;
  const s = { pages, log: [], active: 0, peak: 0, mode: 'ok', missing: new Set() };
  const id = (n) => String(300000000000 + n);
  const header = (signed) => `<header id="gh" class="gh-header"><span class="gh-identity">${signed ? '<button>Ciao Nome!</button>' : '<span class="gh-identity-signed-out-unrecognized">Ciao! <a href="https://signin.ebay.it/ws/eBayISAPI.dll?SignIn&ru=x">Accedi</a> o <a href="https://signup.ebay.it/pa/crte">registrati</a></span>'}</span></header>`;
  const server = createServer(tls, (req, res) => {
    const url = new URL(req.url, `https://${req.headers.host}`);
    const host = url.hostname; let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      const send = (status, type, data, extra = {}) => { res.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', ...extra }); res.end(data); };
      const html = (status, h) => send(status, 'text/html; charset=utf-8', h);
      if (host === 'i.ebayimg.com') return send(200, 'image/png', PNG);
      if (host === 'itm.ebaydesc.com') return html(200, ebayDescriptionPage('<p>Descrizione inventata della lampada.</p>'));
      if (host !== 'www.ebay.it') return send(404, 'text/plain', '');
      const signed = /acct=1/.test(req.headers.cookie || '');
      const what = url.pathname.startsWith('/itm/') ? `annuncio ${url.pathname.split('/')[2]}` : url.pathname === '/sch/i.html' ? `elenco ${url.searchParams.get('_pgn') || 1}` : url.pathname.startsWith('/str/') ? 'negozio' : url.pathname.includes('multiple_images') ? 'foto' : null;
      if (url.pathname === '/accedi') return send(200, 'text/html', 'ok', { 'set-cookie': 'acct=1; Path=/; Max-Age=9999; Secure' });
      if (url.pathname === '/esci') return send(200, 'text/html', 'ok', { 'set-cookie': 'acct=0; Path=/; Max-Age=0; Secure' });
      if (!what) return send(404, 'text/plain', '');
      const row = { what, at: Date.now(), signed, mode: s.mode }; s.log.push(row);
      if (what === 'foto') {
        const { listingIds } = JSON.parse(body);
        return send(200, 'application/json', JSON.stringify({ items: listingIds.map((k) => ({ listingId: k, secondaryImages: Array.from({ length: Number(k) % 4 }, (_, j) => ({ URL: `https://i.ebayimg.com/images/g/S${k}x${j}/s-l140.jpg`, imageId: `S${k}x${j}` })) })) }));
      }
      s.peak = Math.max(s.peak, ++s.active);
      await new Promise((r) => { setTimeout(r, 250); });
      s.active--;
      if (s.mode === 'refuse') return html(429, '<html><head><title>429</title></head><body>Too Many Requests</body></html>');
      if (s.mode === 'challenge' && url.pathname !== '/splashui/challenge') return html(403, '<html><head><title>Pardon Our Interruption...</title></head><body></body></html>');
      if (what.startsWith('annuncio')) {
        const k = url.pathname.split('/')[2];
        return html(200, ebayItemPage(k, { gallery: 6, ...(s.missing.has(k) ? { listingStatus: 'ENDED', availability: 'https://schema.org/OutOfStock' } : {}) }).replace('<body>', `<body>${header(signed)}`));
      }
      if (what === 'negozio') return html(200, `<html><head><title>Negozio finto</title></head><body>${header(signed)}<a href="https://www.ebay.it/sch/i.html?_dkr=1&_ssn=venditore_finto&store_name=negoziofinto">Articoli</a></body></html>`);
      const n = Number(url.searchParams.get('_pgn')) || 1; const total = new Set(s.pages.flat()).size;
      const next = new URL(url); next.searchParams.set('_pgn', n + 1);
      return html(200, ebaySellerPage((s.pages[n - 1] || []).map((k) => ({ id: id(k), title: `Oggetto finto ${k}` })), { total, next: n < s.pages.length })
        .replace(/href="https:\/\/www\.ebay\.it\/sch\/i\.html\?_ssn=x[^"]*"/, `href="${next.href.replaceAll('&', '&amp;')}"`).replace('<body>', `<body>${header(signed)}`));
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const { port } = server.address();
  return Object.assign(s, {
    id, port,
    hosts: ['www.ebay.it', 'i.ebayimg.com', 'itm.ebaydesc.com'].map((h) => `MAP ${h}:443 127.0.0.1:${port}, `).join(''),
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  });
}
