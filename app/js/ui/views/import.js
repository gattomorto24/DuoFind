// Importazione: report eBay, archivio Vinted, file CSV/JSON universali,
// link, estensione, inserimento manuale. Con associazione delle colonne
// modificabile e anteprima prima del salvataggio.

import { esc, ICONS, fmtNum, fmtDateTime, openModal, modalHead, closeModal, guard, toast } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import * as repo from '../../db/repo.js';
import { readSourceFile, indexImageFiles, SUPPORTED_EXTENSIONS } from '../../import/sources.js';
import { FIELDS, autoMap, headerSignature } from '../../import/fields.js';
import { buildRecords, importRecords, importUrlList } from '../../services/importer.js';
import { pullFromExtension } from '../../services/extension-client.js';
import { hashListings } from '../../services/hashing.js';
import { parsePrice } from '../../engine/price.js';
import { platformBadge } from '../components.js';
import { formatCents } from '../../engine/price.js';
import { fingerprint } from '../../import/records.js';
import { parseListingUrl } from '../../import/platforms.js';
import { profilesOf, missingProfiles, applyEbayReport, isActiveReport, reportProblem } from '../../services/profile-sync.js';
import { openProfilesDialog } from '../profiles.js';

const extensionDocs = 'docs/05-estensione.md';

export function renderImport(main, ctx) {
  const ext = state.extension;
  main.innerHTML = `
    <div class="import-cards">
      <section class="icard">
        <div class="head"><div class="ico" style="color:var(--ebay)">${ICONS.file}</div><div><h3>eBay — report di Seller Hub</h3><span class="muted small">CSV ufficiale degli annunci attivi</span></div></div>
        <ol>
          <li>Apri <b>Seller Hub › Rapporti › Download</b> (ebay.it/sh/reports/downloads)</li>
          <li>Crea il rapporto delle <b>inserzioni attive</b> (Active listings) e scarica il CSV</li>
          <li>Importalo qui: titolo, prezzo, numero oggetto e data vengono riconosciuti da soli</li>
        </ol>
        <p class="small" style="margin:0"><b>eBay chiede di rallentare?</b> Il rapporto non passa dalle pagine pubbliche: aggiorna subito nuovi, in vendita e spariti.</p>
        <p class="note">Il report di eBay non contiene le foto: con l'estensione DuoFind attiva, gli aggiornamenti automatici aprono la pagina di questi annunci (un gruppo per volta), ne leggono le foto e ne salvano una copia sul computer.</p>
        <div class="actions"><label class="btn primary">${ICONS.upload}Scegli il CSV eBay<input type="file" accept=".csv,.tsv,.txt" hidden data-pick="ebay"></label></div>
      </section>
      <section class="icard">
        <div class="head"><div class="ico" style="color:var(--accent)">${ICONS.link}</div><div><h3>I tuoi profili eBay e Vinted</h3><span class="muted small">Gli annunci in vendita, sempre aggiornati</span></div></div>
        <p class="small" style="margin:0">${profileLines()}</p>
        <p class="muted small">DuoFind legge l’elenco pubblico degli articoli in vendita. Aggiorna automaticamente ogni ${state.settings.sync.everyHours} ore quando il browser è aperto e legge più pagine eBay in parallelo.${ext.available ? '' : ' <b>Richiede l\'estensione DuoFind.</b>'}</p>
        <div class="actions"><button class="btn primary" id="profiles-edit">${ICONS.link}${missingProfiles(state.settings).length ? 'Collega i profili' : 'Modifica i profili'}</button>
          <button class="btn" id="profiles-sync" ${ext.available && hasProfiles() ? '' : 'disabled'}>${ICONS.download}Leggi i profili ora</button></div>
      </section>
      <section class="icard">
        <div class="head"><div class="ico" style="color:var(--vinted)">${ICONS.archive}</div><div><h3>Vinted — archivio dei tuoi dati</h3><span class="muted small">ZIP scaricato dalle impostazioni privacy</span></div></div>
        <ol>
          <li>Nell'app Vinted: <b>Profilo › Impostazioni › Impostazioni privacy › Gestisci i dati dell'account › Richiedi dati</b></li>
          <li>Conferma l'email, poi scarica l'archivio quando è pronto (minuti, a volte giorni)</li>
          <li>Importa qui lo ZIP così com'è, senza estrarlo (anche se pesa centinaia di MB)</li>
        </ol>
        <p class="note">DuoFind legge solo la sezione <b>Annunci</b> dell'archivio (<code>listings/index.html</code> e le foto degli annunci): titolo, descrizione, prezzo, marca, taglia, colore, condizioni, data e foto. Messaggi, ordini, fatture, indirizzi e pagamenti non vengono aperti.</p>
        <div class="actions"><label class="btn primary">${ICONS.upload}Scegli lo ZIP Vinted<input type="file" accept=".zip,.html,.htm" hidden data-pick="vinted"></label></div>
      </section>
      <section class="icard">
        <div class="head"><div class="ico">${ICONS.upload}</div><div><h3>Importatore universale</h3><span class="muted small">CSV, JSON, HTML o ZIP, con o senza foto</span></div></div>
        <div class="drop" id="drop">Trascina qui un file (${SUPPORTED_EXTENSIONS.replaceAll(',', ' ')})<br>oppure
          <label class="btn sm" style="margin-top:6px">${ICONS.file}Scegli file<input type="file" accept="${SUPPORTED_EXTENSIONS}" hidden data-pick="auto"></label></div>
        <p class="muted small">Le colonne (titolo, prezzo, descrizione, link, foto, data, ID, piattaforma…) vengono associate in automatico e puoi correggerle. Le foto possono essere link oppure nomi di file: in quel caso seleziona anche la cartella delle foto.</p>
      </section>
      <section class="icard">
        <div class="head"><div class="ico">${ICONS.link}</div><div><h3>Da link agli annunci</h3><span class="muted small">Un link per riga</span></div></div>
        <textarea id="urls" placeholder="https://www.vinted.it/items/1234567890-...\nhttps://www.ebay.it/itm/123456789012"></textarea>
        <p class="muted small">Crea annunci "da completare" (piattaforma e ID). Con l'estensione, la verifica dello stato online li completa con titolo, prezzo e foto principale; per descrizione e tutte le foto aprili e acquisiscili con l'estensione.</p>
        <div class="actions"><button class="btn" id="add-urls">${ICONS.plus}Aggiungi link</button></div>
      </section>
      <section class="icard">
        <div class="head"><div class="ico">${ICONS.puzzle}</div><div><h3>Estensione Chrome</h3><span class="muted small">Acquisizione assistita dalle pagine che apri tu</span></div></div>
        ${ext.mode === 'extension'
    ? '<p><span class="status-chip on"><i class="dot"></i>Estensione attiva</span></p><p class="muted small">Stai usando DuoFind dall\'estensione: gli annunci che acquisisci (icona DuoFind › "Aggiungi a DuoFind") compaiono qui automaticamente.</p>'
    : ext.mode === 'bridge'
      ? `<p><span class="status-chip on"><i class="dot"></i>Estensione collegata (v${esc(ext.version)})</span></p><p class="muted small">Gli annunci acquisiti con l'estensione sono nel suo archivio: importali in questa pagina.</p><div class="actions"><button class="btn primary" id="pull">${ICONS.download}Importa dall'estensione</button></div>`
      : `<p><span class="status-chip"><i class="dot"></i>Estensione non rilevata</span></p><p class="muted small">Installa l'estensione (cartella DuoFind, modalità sviluppatore di Chrome) per acquisire titolo, prezzo, descrizione e foto dalle pagine eBay e Vinted che apri. Istruzioni: <code>${extensionDocs}</code>.</p>`}
      </section>
      <section class="icard">
        <div class="head"><div class="ico">${ICONS.edit}</div><div><h3>Inserimento manuale</h3><span class="muted small">Un annuncio alla volta</span></div></div>
        <p class="muted small">Per pochi annunci o per correggere un caso particolare: titolo, prezzo, link, descrizione e foto dal computer.</p>
        <div class="actions"><button class="btn" id="manual">${ICONS.plus}Aggiungi annuncio</button></div>
      </section>
    </div>
    <section class="panel" style="margin-top:18px">
      <div class="panel-head"><div><h2>Storico importazioni</h2><p class="muted small">Gli annunci già presenti vengono aggiornati, non duplicati (stessa piattaforma e stesso ID o link).</p></div></div>
      ${state.imports.length ? `<div class="table-wrap" style="box-shadow:none"><table class="data"><thead><tr><th>Data</th><th>Origine</th><th>Piattaforma</th><th>File</th><th class="r">Righe</th><th class="r">Nuovi</th><th class="r">Aggiornati</th><th class="r">Invariati</th><th class="r">Errori</th><th class="r">Foto</th><th>Stato</th></tr></thead>
        <tbody>${state.imports.map((i) => `<tr title="${esc((i.errors || []).slice(0, 8).join('\n'))}"><td class="nowrap small">${fmtDateTime(i.date)}</td><td>${esc(i.source || '')}</td><td>${i.platform === 'ebay' || i.platform === 'vinted' ? platformBadge(i.platform) : esc(i.platform || '')}</td>
          <td class="ellipsis small" style="max-width:220px">${esc(i.fileName || '')}</td><td class="r num">${fmtNum(i.counts?.rows)}</td><td class="r num">${fmtNum(i.counts?.added)}</td><td class="r num">${fmtNum(i.counts?.updated)}</td>
          <td class="r num">${fmtNum(i.counts?.unchanged)}</td><td class="r num">${i.counts?.errors ? `<span style="color:var(--critical-text)">${fmtNum(i.counts.errors)}</span>` : '0'}</td>
          <td class="r num small">${i.counts?.photos ? `${fmtNum(i.counts.photosOk)}/${fmtNum(i.counts.photos)}` : '–'}</td><td class="small">${esc(i.status || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nessuna importazione.</p>'}
    </section>`;

  main.querySelectorAll('input[data-pick]').forEach((inp) => inp.addEventListener('change', () => {
    const f = inp.files[0]; inp.value = '';
    if (f) openWizard(f, { platform: inp.dataset.pick === 'auto' ? null : inp.dataset.pick, source: inp.dataset.pick === 'vinted' ? 'zip' : null }, ctx);
  }));
  const drop = main.querySelector('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files];
    const data = files.find((f) => /\.(csv|tsv|txt|json|zip|html?)$/i.test(f.name));
    if (!data) { toast('Formato non supportato: usa CSV, JSON, HTML o ZIP', 'err'); return; }
    openWizard(data, { platform: null, extraImages: files.filter((f) => f !== data) }, ctx);
  });
  main.querySelector('#add-urls').addEventListener('click', () => guard(async () => {
    const s = await importUrlList(main.querySelector('#urls').value);
    toast(`${s.counts.added} annunci aggiunti, ${s.counts.updated + s.counts.unchanged} già presenti${s.counts.errors ? `, ${s.counts.errors} link non riconosciuti` : ''}`, s.counts.errors ? '' : 'ok');
    main.querySelector('#urls').value = '';
    await ctx.refresh();
  }));
  main.querySelector('#pull')?.addEventListener('click', () => guard(async () => {
    const r = await ctx.withProgress('Importazione dall\'estensione', (p) => pullFromExtension(repo, { onProgress: (x) => p({ label: `Annunci ${x.done}/${x.total}`, done: x.done, total: x.total }) }));
    await repo.addImport({ source: 'extension', platform: 'da estensione', fileName: 'Archivio estensione', status: 'completata', counts: { rows: r.total, added: r.added, updated: r.updated, unchanged: r.unchanged, errors: 0 } });
    toast(`Dall'estensione: ${r.added} nuovi, ${r.updated} aggiornati, ${r.unchanged} invariati`, 'ok');
    await ctx.refresh();
  }));
  main.querySelector('#manual').addEventListener('click', () => manualForm(ctx));

  main.querySelector('#profiles-edit').addEventListener('click', () => openProfilesDialog());
  main.querySelector('#profiles-sync').addEventListener('click', () => ctx.checkStatus());
}

const hasProfiles = () => { const p = profilesOf(state.settings); return p.ebay.length + p.vinted.length > 0; };

function profileLines() {
  const p = profilesOf(state.settings);
  const skip = state.settings.profiles?.skip || {};
  const last = state.lastProfileSync?.platforms || {};
  const line = (k) => {
    const who = p[k].map((x) => esc(k === 'ebay' ? `${x.user || `negozio ${x.store}`} (${x.domain})` : `${x.login || `membro ${x.memberId}`} (${x.domain})`)).join(', ');
    if (!who) return `${platformBadge(k)} ${skip[k] ? '<span class="muted">non usato</span>' : '<span style="color:var(--critical-text)">profilo non collegato</span>'}`;
    return `${platformBadge(k)} <b>${who}</b>${last[k] ? ` <span class="muted">· ${fmtNum(last[k].found)} annunci all'ultima lettura</span>` : ''}`;
  };
  return `${line('ebay')}<br>${line('vinted')}`;
}

// ---------------------------------------------------------------- Procedura guidata

async function openWizard(file, { platform = null, source = null, extraImages = [] }, ctx) {
  let src;
  try {
    src = await ctx.withProgress(`Lettura di ${file.name}`, () => readSourceFile(file));
  } catch (e) { toast(e.message, 'err'); return; }
  const images = src.images;
  indexImageFiles(extraImages, images);
  if (src.platform && platform && src.platform !== platform) toast(`Il file è un archivio ${src.platform === 'vinted' ? 'Vinted' : 'eBay'}: gli annunci verranno importati come tali`);
  const st = {
    table: src.tables.sort((a, b) => b.records.length - a.records.length)[0],
    platform: src.platform || platform,
    analyze: true,
    whole: true, // rapporto eBay: vale come lettura completa del profilo
    mapping: null,
  };
  const setTable = async (t) => {
    st.table = t;
    const saved = await repo.getSetting(`mapping:${headerSignature(t.headers)}`);
    st.mapping = saved && typeof saved === 'object' ? { ...autoMap(t.headers, t.records), ...filterValid(saved, t.headers) } : autoMap(t.headers, t.records);
    st.remembered = !!saved;
  };
  await setTable(st.table);
  if (!st.platform && isActiveReport(st.table.headers)) st.platform = 'ebay'; // rapporto di Seller Hub trascinato qui
  const fileSource = source || (/\.zip$/i.test(file.name) ? 'zip' : /\.json$/i.test(file.name) ? 'json' : /\.html?$/i.test(file.name) ? 'html' : 'csv');

  const m = openModal(`${modalHead(`Importa ${esc(file.name)}`, 'Controlla l\'associazione delle colonne e l\'anteprima, poi importa.')}
    <div class="modal-body" id="wz"></div>
    <div class="modal-foot"><span class="muted small" id="wz-sum" style="margin-right:auto;align-self:center"></span><button class="btn" data-close>Annulla</button><button class="btn primary" id="wz-go">Importa</button></div>`, { wide: true });

  const draw = () => {
    const sample = (h) => { const r = st.table.records.find((x) => x[h]); return r ? String(r[h]).slice(0, 60) : ''; };
    const built = buildRecords(st.table.records, st.mapping, { platform: st.platform, source: fileSource });
    const photoRefs = built.items.flatMap((x) => x.record.photos);
    const localRefs = photoRefs.filter((p) => p.name);
    const found = localRefs.filter((p) => images.has(String(p.name).toLowerCase())).length;
    const existing = built.items.filter((x) => state.byId.has(x.record.id)).length;
    const report = ebayReport(st, built, file);
    const platforms = built.items.reduce((acc, x) => { acc[x.record.platform] = (acc[x.record.platform] || 0) + 1; return acc; }, {});
    m.querySelector('#wz').innerHTML = `
      ${src.tables.length > 1 ? `<label class="field" style="margin-bottom:12px">Tabella da importare<select id="wz-table">${src.tables.map((t, i) => `<option value="${i}"${t === st.table ? ' selected' : ''}>${esc(t.label)} — ${t.records.length} righe, ${t.headers.length} colonne</option>`).join('')}</select></label>` : ''}
      ${src.notes.length ? `<p class="note">${src.notes.map(esc).join(' · ')}</p>` : ''}
      ${st.table.skippedRows ? `<p class="note">Saltate ${st.table.skippedRows} righe iniziali prima dell'intestazione.</p>` : ''}
      <div class="grid two" style="margin-top:10px">
        <div>
          <h3 style="margin-bottom:8px">Opzioni</h3>
          <label class="field">Piattaforma degli annunci<select id="wz-platform">
            <option value="">Automatica (da colonna "Piattaforma" o dai link)</option>
            <option value="ebay"${st.platform === 'ebay' ? ' selected' : ''}>eBay</option>
            <option value="vinted"${st.platform === 'vinted' ? ' selected' : ''}>Vinted</option></select></label>
          <label class="check" style="margin-top:10px"><input type="checkbox" id="wz-analyze" ${st.analyze ? 'checked' : ''}> Analizza subito le foto (consigliato con foto locali)</label>
          ${report ? `<label class="check" style="margin-top:10px"><input type="checkbox" id="wz-whole" ${st.whole && !report.problem ? 'checked' : ''} ${report.problem ? 'disabled' : ''}> È l'elenco completo dei miei annunci eBay: aggiorna anche quelli che non ci sono più</label>
          ${report.problem ? `<p class="small muted" style="margin:4px 0 0">${esc(report.problem)} Importo gli annunci senza toccare gli altri.</p>` : ''}` : ''}
          <div style="margin-top:12px">
            <b class="small">Foto</b>
            <p class="small muted" style="margin:2px 0 6px">${fmtNum(photoRefs.length)} riferimenti a foto${localRefs.length ? ` · ${fmtNum(found)}/${fmtNum(localRefs.length)} file locali trovati` : ''}</p>
            ${localRefs.length && found < localRefs.length ? `<label class="btn sm">${ICONS.folder}Scegli la cartella delle foto<input type="file" webkitdirectory multiple hidden id="wz-dir"></label>
              <label class="btn sm">${ICONS.image}Scegli file foto<input type="file" accept="image/*" multiple hidden id="wz-files"></label>` : ''}
          </div>
          <h3 style="margin:16px 0 8px">Riepilogo</h3>
          <dl class="kv">
            <dt>Righe</dt><dd class="num">${fmtNum(st.table.records.length)}</dd>
            <dt>Annunci validi</dt><dd class="num">${fmtNum(built.items.length)} ${Object.entries(platforms).map(([p, n]) => `${platformBadge(p)} ${n}`).join(' ')}</dd>
            <dt>Già presenti</dt><dd class="num">${fmtNum(existing)} (verranno aggiornati)</dd>
            <dt>Doppi nel file</dt><dd class="num">${fmtNum(built.dupInFile)}</dd>
            <dt>Righe scartate</dt><dd class="num">${built.errors.length ? `<span style="color:var(--critical-text)">${fmtNum(built.errors.length)}</span> — ${esc(built.errors[0].message)}` : '0'}</dd>
            <dt>Avvisi</dt><dd class="num">${fmtNum(built.warnings)}</dd>
          </dl>
        </div>
        <div>
          <h3 style="margin-bottom:8px">Associazione colonne ${st.remembered ? '<span class="badge">ricordata</span>' : ''}</h3>
          <div class="map-grid">${FIELDS.map((f) => `<label for="map-${f.key}">${f.label}${f.required ? ' <span class="req">*</span>' : ''}</label>
            <select id="map-${f.key}" data-field="${f.key}"><option value="">— non importare —</option>${st.table.headers.map((h) => `<option value="${esc(h)}"${st.mapping[f.key] === h ? ' selected' : ''}>${esc(h)}${sample(h) ? ` — es. ${esc(sample(h))}` : ''}</option>`).join('')}</select>`).join('')}</div>
        </div>
      </div>
      <h3 style="margin:16px 0 8px">Anteprima</h3>
      <div class="table-wrap preview"><table class="data"><thead><tr><th>Piattaforma</th><th>ID</th><th>Titolo</th><th class="r">Prezzo</th><th>Data</th><th class="r">Foto</th><th>Avvisi</th></tr></thead>
        <tbody>${built.items.slice(0, 8).map((x) => `<tr><td>${platformBadge(x.record.platform)}</td><td class="num small">${esc(x.record.externalId || '–')}</td><td class="t-title">${esc(x.record.title || '(da completare)')}</td>
          <td class="r num">${formatCents(x.record.price, x.record.currency)}</td><td class="small">${x.record.publishedAt ? x.record.publishedAt.slice(0, 10) : '–'}</td><td class="r num">${x.record.photos.length}</td><td class="small muted">${esc(x.warnings.join('; '))}</td></tr>`).join('')}</tbody></table></div>`;
    m.querySelector('#wz-sum').textContent = `${built.items.length} annunci pronti`;
    m.querySelector('#wz-go').disabled = !built.items.length;
    m.querySelector('#wz-go').textContent = `Importa ${built.items.length} annunci`;
    m.querySelector('#wz-table')?.addEventListener('change', async (e) => { await setTable(src.tables[Number(e.target.value)]); draw(); });
    m.querySelector('#wz-platform').addEventListener('change', (e) => { st.platform = e.target.value || null; draw(); });
    m.querySelector('#wz-analyze').addEventListener('change', (e) => { st.analyze = e.target.checked; });
    m.querySelector('#wz-whole')?.addEventListener('change', (e) => { st.whole = e.target.checked; });
    m.querySelectorAll('[data-field]').forEach((s) => s.addEventListener('change', () => { st.mapping[s.dataset.field] = s.value || null; draw(); }));
    const addFiles = (e) => { indexImageFiles([...e.target.files], images); draw(); };
    m.querySelector('#wz-dir')?.addEventListener('change', addFiles);
    m.querySelector('#wz-files')?.addEventListener('change', addFiles);
  };
  draw();

  m.querySelector('#wz-go').addEventListener('click', async () => {
    const mapping = { ...st.mapping };
    if (!mapping.title && !mapping.url && !mapping.externalId) { toast('Associa almeno la colonna del titolo (o del link/ID)', 'err'); return; }
    closeModal();
    await guard(async () => {
      await repo.setSetting(`mapping:${headerSignature(st.table.headers)}`, mapping);
      const report = ebayReport(st, buildRecords(st.table.records, st.mapping, { platform: st.platform, source: fileSource }), file);
      const before = state.listings;
      const summary = await ctx.withProgress(`Importazione di ${file.name}`, (progress) => importRecords({
        records: st.table.records, mapping, platform: st.platform, source: fileSource, fileName: file.name,
        files: images, extension: state.extension, analyzePhotos: st.analyze, onProgress: progress,
      }));
      if (report && !report.problem && st.whole) summary.report = await applyEbayReport({ ids: report.ids, listings: before, settings: state.settings });
      await ctx.refresh();
      showSummary(summary, ctx);
    });
  });
}

// Rapporto delle inserzioni attive di eBay: gli annunci che contiene e, se non può valere come elenco completo, perché.
function ebayReport(st, built, file) {
  if (!isActiveReport(st.table.headers) || !built.items.length || built.items.some((x) => x.record.platform !== 'ebay' || !x.record.externalId)) return null;
  const ids = built.items.map((x) => x.record.id);
  const problem = built.errors.length ? 'Alcune righe del file non sono leggibili.' : reportProblem({ ids, listings: state.listings, settings: state.settings, fileAt: file.lastModified });
  return { ids, problem };
}

const filterValid = (mapping, headers) => Object.fromEntries(Object.entries(mapping).filter(([, h]) => h === null || headers.includes(h)));

function showSummary(s, ctx) {
  const c = s.counts;
  const auto = state.settings.autoAnalysis !== false;
  const m = openModal(`${modalHead('Importazione completata', esc(s.fileName))}
    <div class="modal-body"><dl class="kv">
      <dt>Nuovi annunci</dt><dd class="num">${fmtNum(c.added)}</dd>
      <dt>Aggiornati</dt><dd class="num">${fmtNum(c.updated)}</dd>
      <dt>Invariati</dt><dd class="num">${fmtNum(c.unchanged)}</dd>
      ${s.report ? `<dt>In vendita su eBay</dt><dd class="num">${fmtNum(s.report.active)}</dd><dt>Non ci sono più</dt><dd class="num">${fmtNum(s.report.missing)}</dd>` : ''}
      <dt>Righe scartate</dt><dd class="num">${fmtNum(c.errors)}</dd>
      <dt>Doppi nel file</dt><dd class="num">${fmtNum(c.duplicatesInFile)}</dd>
      <dt>Foto analizzate</dt><dd class="num">${c.photos ? `${fmtNum(c.photosOk)} su ${fmtNum(c.photos)}${c.photosFailed ? ` (${fmtNum(c.photosFailed)} non riuscite)` : ''}` : 'nessuna per ora'}</dd>
    </dl>
    ${s.errors.length ? `<details style="margin-top:12px"><summary class="small">Dettaglio errori (${s.errors.length})</summary><ul class="small">${s.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></details>` : ''}
    ${auto ? '<p class="muted small" style="margin-top:12px">Cerco i doppi da solo: trovi i risultati in Home.</p>' : ''}</div>
    <div class="modal-foot">${auto ? '<button class="btn primary" data-close>OK</button>' : `<button class="btn" data-close>Chiudi</button><button class="btn primary" id="s-an">${ICONS.play}Cerca i doppi</button>`}</div>`);
  m.querySelector('#s-an')?.addEventListener('click', () => { closeModal(); ctx.analyze(); });
  if (auto) ctx.autoAnalyze?.();
}

// ---------------------------------------------------------------- Inserimento manuale

function manualForm(ctx) {
  const m = openModal(`${modalHead('Aggiungi annuncio')}
    <form class="modal-body" id="mf" style="display:grid;gap:12px">
      <div class="grid two" style="gap:12px">
        <label class="field">Piattaforma<select name="platform" required><option value="ebay">eBay</option><option value="vinted">Vinted</option></select></label>
        <label class="field">Prezzo (€)<input type="text" name="price" inputmode="decimal" placeholder="38,00"></label>
      </div>
      <label class="field">Titolo *<input type="text" name="title" required maxlength="300"></label>
      <label class="field">Link all'annuncio<input type="url" name="url" placeholder="https://…"></label>
      <div class="grid three" style="gap:12px">
        <label class="field">Marca<input type="text" name="brand"></label>
        <label class="field">Taglia<input type="text" name="size"></label>
        <label class="field">Colore<input type="text" name="color"></label>
      </div>
      <label class="field">Descrizione<textarea name="description" rows="4"></textarea></label>
      <label class="field">Foto (dal computer)<input type="file" name="photos" accept="image/*" multiple></label>
    </form>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="mf-save">Salva</button></div>`);
  m.querySelector('#mf-save').addEventListener('click', () => guard(async () => {
    const f = m.querySelector('#mf');
    if (!f.reportValidity()) return;
    const v = Object.fromEntries(new FormData(f));
    const files = [...f.photos.files];
    const parsed = v.url ? parseListingUrl(v.url) : null;
    const externalId = parsed && parsed.platform === v.platform ? parsed.externalId : null;
    const price = v.price ? parsePrice(v.price) : null;
    if (v.price && price === null) throw new Error('Prezzo non valido');
    const id = externalId ? `${v.platform}:${externalId}` : `${v.platform}:m:${fingerprint(`${v.title}|${Date.now()}`)}`;
    const photos = files.map((x, i) => ({ name: `${id.replace(/[^a-z0-9]/gi, '_')}_${i}_${x.name}` }));
    const fileMap = new Map(files.map((x, i) => [photos[i].name.toLowerCase(), x]));
    const rec = { id, platform: v.platform, externalId, url: v.url || null, title: v.title.trim(), description: v.description || null, price, currency: 'EUR',
      brand: v.brand || null, size: v.size || null, color: v.color || null, photos, source: 'manual' };
    const importId = await repo.addImport({ source: 'manuale', platform: v.platform, fileName: v.title.slice(0, 60), status: 'completata', counts: { rows: 1 } });
    const res = await repo.upsertListings([rec], { importId, source: 'manual' });
    await repo.updateImport({ id: importId, date: new Date().toISOString(), source: 'manuale', platform: v.platform, fileName: v.title.slice(0, 60), status: 'completata', counts: { rows: 1, added: res.added, updated: res.updated, unchanged: res.unchanged, errors: 0 } });
    closeModal();
    if (files.length) {
      const l = await repo.getListing(id);
      await ctx.withProgress('Analisi foto', (p) => hashListings([l], { files: fileMap, settings: state.settings, onProgress: (s) => p({ label: `Foto ${s.done}/${s.total}`, done: s.done, total: s.total }) }));
    }
    toast('Annuncio salvato', 'ok');
    await ctx.refresh();
  }));
}
