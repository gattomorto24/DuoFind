// Popup dell'estensione: riepilogo dell'archivio e acquisizione della scheda attiva.
import { parseListingUrl } from '../../app/js/import/platforms.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PF = { ebay: 'eBay', vinted: 'Vinted' };

function send(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (res) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else if (res && res.error) reject(new Error(res.error));
      else resolve(res || {});
    });
  });
}

const rel = (iso) => {
  if (!iso) return 'mai';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'pochi secondi fa';
  if (s < 3600) return `${Math.round(s / 60)} min fa`;
  if (s < 86400) return `${Math.round(s / 3600)} ore fa`;
  return new Date(iso).toLocaleDateString('it-IT');
};

async function loadStatus() {
  try {
    const s = await send({ type: 'status' });
    $('#s-ebay').textContent = s.ebay;
    $('#s-vinted').textContent = s.vinted;
    $('#s-dup').textContent = s.duplicates;
    $('#s-review').textContent = s.review;
    $('#version').textContent = ` v${s.version}`;
    if (s.restartNeeded || s.newVersion) {
      // Nuova versione su GitHub (o già nella cartella): si aggiorna dalla Home di DuoFind.
      const v = $('#version');
      v.innerHTML = ` v${esc(s.version)} · <a href="#" id="upd-link">${s.restartNeeded ? 'riavvia per aggiornare' : `nuova ${esc(s.newVersion)}`}</a>`;
      $('#upd-link').addEventListener('click', (e) => { e.preventDefault(); send({ type: 'openApp', hash: '#/dashboard' }); window.close(); });
    }
    $('#last').textContent = s.lastUpdate ? `Aggiornato ${rel(s.lastUpdate)} · si aggiorna da solo` : 'Si aggiorna da solo';
    $('#v-pending').textContent = s.vintedPending;
    $('#v-publish').disabled = !s.vintedPending;
    // In vendita da una parte e non dall'altra.
    const del = s.toDelete;
    $('#del').hidden = !del?.total;
    if (del?.total) {
      $('#del-n').textContent = del.total;
      $('#del-text').textContent = del.total === 1 ? 'annuncio da cancellare' : 'annunci da cancellare';
      const where = [del.vinted ? `${del.vinted} su Vinted` : '', del.ebay ? `${del.ebay} su eBay` : ''].filter(Boolean).join(' · ');
      $('#del-sub').textContent = `${where}: in vendita da una parte e non dall'altra${del.gone ? ` · ${del.gone} con il doppio sparito o venduto` : ''}.`;
    }
  } catch (e) {
    $('#last').innerHTML = `<span class="pill err">Errore</span> ${esc(e.message)}`;
  }
}

function matchLine(m) {
  if (!m) return '';
  const cls = m.kind === 'duplicate' ? 'ok' : 'warn';
  const label = m.kind === 'duplicate' ? (m.status === 'confirmed' ? 'Doppio confermato' : 'Doppio') : 'Da verificare';
  return `<p><span class="pill ${cls}">${label} su ${esc(PF[m.other.platform] || m.other.platform)} · ${m.score}%</span></p>
    <p class="tiny">${m.other.url ? `<a href="${esc(m.other.url)}" target="_blank" rel="noopener">${esc(m.other.title || m.other.url)}</a>` : esc(m.other.title || '')}</p>`;
}

function previewLine(list) {
  if (!list || !list.length) return '<p class="muted tiny">Nessun possibile doppio tra gli annunci già in archivio.</p>';
  return `<p><span class="pill info">Possibile doppio · ${list[0].score}%</span></p>
    <p class="tiny">${list[0].url ? `<a href="${esc(list[0].url)}" target="_blank" rel="noopener">${esc(list[0].title || list[0].url)}</a>` : esc(list[0].title || '')}</p>
    <p class="muted tiny">Anteprima: il confronto completo si rifà da solo.</p>`;
}

async function capture(tab, mode, btn) {
  btn.disabled = true;
  const box = $('#page');
  box.insertAdjacentHTML('beforeend', `<p class="muted" id="working"><span class="spinner"></span> ${mode === 'list' ? 'Acquisizione degli annunci visibili e analisi delle foto… puoi chiudere questo riquadro, il lavoro continua.' : 'Lettura dell\'annuncio e analisi delle foto…'}</p>`);
  try {
    const r = await send({ type: 'captureTab', tabId: tab.id, mode });
    if (r.mode === 'list') {
      box.innerHTML = `<h2>Acquisizione completata</h2>
        <p>${r.found} annunci letti: <b>${r.added}</b> nuovi, ${r.updated} aggiornati, ${r.unchanged} invariati.</p>
        <p class="muted tiny">Foto analizzate: ${r.photosOk}${r.photosFailed ? ` · ${r.photosFailed} non leggibili` : ''}. Le schede degli elenchi non contengono la descrizione: per i dati completi apri i singoli annunci e premi «Aggiorna».</p>
        ${r.errors.length ? `<ul class="errors">${r.errors.slice(0, 10).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        <div class="row"><button class="btn primary" id="go">Apri DuoFind</button></div>`;
      $('#go').addEventListener('click', () => send({ type: 'openApp', hash: '#/dashboard' }).then(() => window.close()));
    } else {
      box.innerHTML = `<h2>${r.added ? 'Annuncio aggiunto' : 'Annuncio aggiornato'}</h2>
        <p class="muted tiny">Foto analizzate: ${r.photos.ok}/${r.photos.total}${r.photos.failed ? ` · ${r.photos.failed} non leggibili` : ''}</p>
        ${r.descriptionMissing ? '<p class="tiny"><span class="pill warn">Descrizione non letta</span> Scorri la pagina fino alla descrizione eBay, poi premi di nuovo «Aggiorna».</p>' : ''}
        ${r.match ? matchLine(r.match) : previewLine(r.preview)}`;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'refreshBadge' }).catch(() => {});
    loadStatus();
  } catch (e) {
    $('#working')?.remove();
    box.insertAdjacentHTML('beforeend', `<p><span class="pill err">Errore</span> ${esc(e.message)}</p>`);
    btn.disabled = false;
  }
}

async function loadPage() {
  const box = $('#page');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const info = tab && tab.url ? parseListingUrl(tab.url) : null;
  if (!info) {
    box.innerHTML = `<h2>Aggiungi i tuoi annunci</h2>
      <p class="muted">Apri un tuo annuncio su eBay o Vinted, oppure l'elenco dei tuoi annunci (profilo/guardaroba Vinted, inserzioni attive eBay), poi riapri questo riquadro.</p>
      <p class="muted tiny">Per molti annunci conviene importare il file CSV di eBay Seller Hub dall'app (sezione Importazione).</p>`;
    return;
  }
  if (info.externalId) {
    let st = { known: false };
    try { st = await send({ type: 'lookup', platform: info.platform, externalId: info.externalId }); } catch { /* mostra comunque il pulsante */ }
    const state = st.known
      ? `<p><span class="pill ok">In archivio</span>${st.incomplete ? ' <span class="pill warn">Dati incompleti</span>' : ''}</p>
         ${st.match ? matchLine(st.match) : `<p class="muted tiny">${st.analyzed ? 'Nessun doppio trovato.' : 'Non ancora confrontato: succede da solo.'}</p>`}`
      : '<p class="muted">Questo annuncio non è ancora in DuoFind.</p>';
    box.innerHTML = `<h2>Annuncio ${esc(PF[info.platform])} n. ${esc(info.externalId)}</h2>${st.title ? `<p class="title">${esc(st.title)}</p>` : ''}${state}
      <div class="row"><button class="btn primary" id="cap">${st.known ? 'Aggiorna i dati' : 'Aggiungi a DuoFind'}</button></div>`;
    $('#cap').addEventListener('click', (e) => capture(tab, 'item', e.currentTarget));
    return;
  }
  box.innerHTML = `<h2>Pagina ${esc(PF[info.platform])}</h2>
    <p class="muted">Se questa pagina mostra i <b>tuoi</b> annunci (profilo/guardaroba Vinted, elenco delle tue inserzioni eBay), puoi aggiungere quelli visibili. Scorri prima la pagina per caricarli tutti.</p>
    <p class="muted tiny">Vengono letti solo titolo, prezzo, link e foto di copertina mostrati nella pagina: nessuna altra pagina viene aperta.</p>
    <div class="row"><button class="btn primary" id="cap">Aggiungi gli annunci visibili</button></div>`;
  $('#cap').addEventListener('click', (e) => capture(tab, 'list', e.currentTarget));
}

$('#open').addEventListener('click', () => send({ type: 'openApp', hash: '#/dashboard' }).then(() => window.close()));
// CronoBridge: la coda di pubblicazione classica, con Duo AI.
$('#open-crono').addEventListener('click', () => send({ type: 'openTool', page: 'dashboard' }).then(() => window.close(), (e) => { $('#last').textContent = e.message; }));

// Duo AI al lavoro: a che punto è, e il tasto per fermarlo.
async function loadDuoAi() {
  const box = $('#duoai');
  let s;
  try { s = await send({ type: 'cbAutoState' }); } catch { return; }
  box.hidden = !s.running;
  if (!s.running) return;
  const done = { check: 'provati', draft: 'in bozza', publish: 'pubblicati' }[s.mode] || '';
  box.innerHTML = `<span class="pill info">Duo AI al lavoro</span> ${esc(s.done || 0)} di ${esc(s.limit || 0)} ${done} <button class="btn" id="duoai-stop">Ferma</button>`;
  $('#duoai-stop').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    await send({ type: 'cbAutoStop' }).catch(() => {});
    loadDuoAi();
  });
}
loadDuoAi();
$('#del-open').addEventListener('click', () => send({ type: 'openApp', hash: '#/da-cancellare' }).then(() => window.close()));
$('#v-publish').addEventListener('click', () => send({ type: 'openTool', page: 'vinted' }).then(() => window.close(), (e) => { $('#last').textContent = e.message; }));
$('#v-tools').addEventListener('click', () => send({ type: 'openApp', hash: '#/vinted' }).then(() => window.close()));
send({ type: 'prefs' }).then((p) => { $('#badge').checked = p.showBadge !== false; }).catch(() => {});
$('#badge').addEventListener('change', async (e) => {
  await send({ type: 'setPrefs', showBadge: e.target.checked });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) chrome.tabs.sendMessage(tab.id, { type: 'refreshBadge' }).catch(() => {});
});

loadStatus();
loadPage().catch((e) => { $('#page').innerHTML = `<p><span class="pill err">Errore</span> ${esc(e.message)}</p>`; });
