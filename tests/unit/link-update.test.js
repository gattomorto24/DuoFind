// Collegamento con l'armadio di CronoBridge e controllo degli aggiornamenti
// su GitHub. Solo dati sintetici.
import { describe, assert } from '../lib/harness.js';
import { sorterItemId, sorterRecordFromListing, mergeWardrobe, listingRowFromSorter, publishedLinks, firstVintedProfile } from '../../app/js/services/wardrobe-link.js';
import { normalizeRepo, compareVersions, releaseInfo } from '../../app/js/services/update-check.js';
import { buildRecord } from '../../app/js/import/records.js';

const V = (id, extra = {}) => ({
  id: `vinted:${id}`, platform: 'vinted', externalId: String(id), url: `https://www.vinted.it/items/${id}-oggetto-finto`,
  title: `Oggetto finto ${id}`, description: 'Descrizione inventata', price: 1250, brand: 'MarcaFinta', size: 'M',
  photos: [{ url: `https://images1.vinted.net/t/FAKE${id}/f800/1.jpeg` }, { url: 'https://example.org/non-vinted.jpg' }], ...extra,
});
const NOW = '2026-12-08T10:00:00.000Z';

describe('Armadio di CronoBridge ← annunci Vinted di DuoFind', (it) => {
  it('record dell\'armadio nel formato di CronoBridge', () => {
    const r = sorterRecordFromListing(V(111), null, NOW);
    assert.equal(r.id, 'url:https://www.vinted.it/items/111');
    assert.equal(r.itemId, '111');
    assert.equal(r.itemUrl, 'https://www.vinted.it/items/111');
    assert.equal(r.price, '12,50 €');
    assert.equal(r.priceValue, 12.5);
    assert.equal(r.photoUrls.length, 1, 'solo le foto di Vinted');
    assert.equal(r.imageUrl, 'https://images1.vinted.net/t/FAKE111/f800/1.jpeg');
    assert.equal(r.localStatus, 'active');
    assert.equal(r.vintedMetadata.Marca, 'MarcaFinta');
    assert.equal(r.duofindId, 'vinted:111');
    assert.equal(sorterItemId(r), '111');
    assert.equal(sorterItemId({ id: 'url:https://www.vinted.it/items/222' }), '222');
    assert.equal(sorterItemId({ itemId: 'x' }), '');
  });
  it('le scelte fatte nell\'armadio restano', () => {
    const old = { id: 'id:111', itemId: '111', localStatus: 'priority', categoryPath: ['Donna', 'Borse'], addedAt: '2026-01-01T00:00:00.000Z', note: 'mia' };
    const r = sorterRecordFromListing(V(111, { title: 'Titolo nuovo' }), old, NOW);
    assert.equal(r.id, 'id:111');
    assert.equal(r.localStatus, 'priority');
    assert.equal(r.categoryPath.join('>'), 'Donna>Borse');
    assert.equal(r.addedAt, '2026-01-01T00:00:00.000Z');
    assert.equal(r.note, 'mia');
    assert.equal(r.title, 'Titolo nuovo');
  });
  it('unione: aggiunge, aggiorna, toglie venduti e dimenticati, tiene il resto', () => {
    const sorter = [
      sorterRecordFromListing(V(1), null, '2026-01-01T00:00:00.000Z'), // da aggiornare (titolo cambiato)
      { id: 'url:https://www.vinted.it/items/2', itemId: '2', title: 'Venduto' }, // venduto in DuoFind
      { id: 'url:https://www.vinted.it/items/3', itemId: '3', title: 'Solo nell\'armadio' }, // sconosciuto a DuoFind
      { id: 'url:https://www.vinted.it/items/4', itemId: '4', title: 'Eliminato da DuoFind' },
      { id: 'id:1', itemId: '1', title: 'doppione' },
    ];
    const listings = [V(1, { title: 'Nuovo titolo' }), V(2, { availability: { state: 'sold' } }), V(5), { id: 'ebay:9', platform: 'ebay', externalId: '9' }];
    const m = mergeWardrobe(sorter, listings, NOW, new Set(['4']));
    const ids = m.list.map(sorterItemId);
    assert.equal(ids.join(','), '1,3,5');
    assert.equal(m.added, 1);
    assert.equal(m.updated, 1);
    assert.equal(m.removed, 3, 'venduto, eliminato da DuoFind, doppione');
    assert.equal(m.list[0].title, 'Nuovo titolo');
    assert.ok(m.changed);
    const again = mergeWardrobe(m.list, listings, '2026-12-09T00:00:00.000Z');
    assert.equal(again.changed, false, 'seconda unione: nulla da cambiare');
  });
});

describe('DuoFind ← armadio di CronoBridge', (it) => {
  it('riga importabile da un record dell\'armadio', () => {
    const rec = {
      id: 'url:https://www.vinted.it/items/333', itemId: '333', itemUrl: 'https://www.vinted.it/items/333', title: 'Giacca finta',
      description: 'Testo', price: '15,00 €', priceValue: 15, vintedPhotoUrls: ['https://images1.vinted.net/t/X/1.jpeg', 'https://evil.example/x.jpg'],
      vintedMetadata: { Marca: 'MarcaFinta', Taglia: 'L', Condizioni: 'Ottime' }, categoryPath: ['Uomo', 'Giacche'],
    };
    const row = listingRowFromSorter(rec);
    assert.equal(row.externalId, '333');
    assert.equal(row.brand, 'MarcaFinta');
    assert.equal(row.size, 'L');
    assert.equal(row.images, 'https://images1.vinted.net/t/X/1.jpeg');
    const FIELDS = ['platform', 'externalId', 'url', 'title', 'description', 'price', 'currency', 'brand', 'size', 'color', 'condition', 'category', 'sku', 'images'];
    const built = buildRecord(row, Object.fromEntries(FIELDS.map((k) => [k, k])), { platform: 'vinted', source: 'cronobridge' });
    assert.ok(!built.error, built.error);
    assert.equal(built.record.id, 'vinted:333');
    assert.equal(built.record.price, 1500);
    assert.equal(built.record.photos.length, 1);
    assert.equal(listingRowFromSorter({ itemId: '1' }), null, 'senza titolo non si importa');
  });
  it('coppie eBay ↔ Vinted dagli annunci pubblicati con CronoBridge', () => {
    const links = publishedLinks([
      { metadata: { key: 'duofind:ebay:123456789' }, listing_url: 'https://www.vinted.it/items/777-giacca' },
      { metadata: { key: 'duofind:ebay:2' }, listing_url: 'https://www.vinted.it/items/new' },
      { metadata: { key: 'altro' }, listing_url: 'https://www.vinted.it/items/5' },
    ]);
    assert.equal(links.length, 1);
    assert.equal(links[0].ebayId, 'ebay:123456789');
    assert.equal(links[0].vintedId, 'vinted:777');
  });
  it('profilo Vinted dalle impostazioni', () => {
    assert.equal(firstVintedProfile('https://www.vinted.it/member/12345-finto\nhttps://www.vinted.it/member/9'), 'https://www.vinted.it/member/12345-finto');
    assert.equal(firstVintedProfile('niente'), '');
  });
});

describe('Aggiornamenti da GitHub', (it) => {
  it('repository e versioni', () => {
    assert.equal(normalizeRepo('mario/duofind'), 'mario/duofind');
    assert.equal(normalizeRepo('https://github.com/mario/duofind.git'), 'mario/duofind');
    assert.equal(normalizeRepo('github.com/mario/duofind/releases'), 'mario/duofind');
    assert.equal(normalizeRepo('non valido'), '');
    assert.equal(compareVersions('1.4.0', '1.3.0'), 1);
    assert.equal(compareVersions('v1.3.10', '1.3.9'), 1);
    assert.equal(compareVersions('1.3', '1.3.0'), 0);
    assert.equal(compareVersions('1.2.9', '1.3.0'), -1);
  });
  it('lettura della release', () => {
    const json = {
      tag_name: 'v1.5.0', name: 'DuoFind 1.5.0', body: 'Novità', html_url: 'https://github.com/mario/duofind/releases/tag/v1.5.0',
      assets: [{ name: 'altro.zip', browser_download_url: 'https://github.com/x' }, { name: 'DuoFind-estensione-1.5.0.zip', browser_download_url: 'https://github.com/mario/duofind/releases/download/v1.5.0/DuoFind-estensione-1.5.0.zip' }],
    };
    const r = releaseInfo(json, '1.4.0');
    assert.equal(r.version, '1.5.0');
    assert.ok(r.newer);
    assert.equal(r.assetName, 'DuoFind-estensione-1.5.0.zip');
    assert.equal(releaseInfo(json, '1.5.0').newer, false);
    assert.equal(releaseInfo({ ...json, prerelease: true }, '1.0.0'), null, 'le pre-release non contano');
    assert.equal(releaseInfo({ tag_name: 'ultima' }, '1.0.0'), null);
    assert.equal(releaseInfo({ ...json, html_url: 'https://evil.example/x' }, '1.0.0').pageUrl, '', 'solo indirizzi di github.com');
  });
});
