import { assert, describe } from '../lib/harness.js';
import { sellerSearchUrl, storeCategoriesFromHtml } from '../../app/js/import/ebay-seller.js';
import { SHOP_CATALOG, discoverStore, migrationIndex, refreshMigrationCategory, crossPlatformSales, setVintedExcluded } from '../../app/js/services/migration.js';
import { packageCandidates } from '../../app/js/services/vinted-package.js';
import { excludedKeys } from '../../app/js/ui/autopilot-ui.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { ebaySellerPage } from '../lib/listing-pages.js';

const BOOKS = '27761146014';
const CHILD = '31760697014';
const settings = { profiles: { ebay: 'venditore-finto', vinted: 'https://www.vinted.it/member/7000001' } };
const storeMarkup = `<a href="/sch/i.html?_ssn=venditore-finto&store_name=negozio">Tutti</a>
  <ul><li><a href="/str/negozio/libri/_i.html?store_cat=${BOOKS}">Libri</a>
    <ul><li><a href="/str/negozio/gialli/_i.html?store_cat=${CHILD}">Gialli</a></li></ul></li>
  <li><a href="/str/negozio/ceramiche/_i.html?store_cat=22662266226">Ceramiche</a></li></ul>
  <a href="https://www.ebay.it/str/negozio/gialli/_i.html?store_cat=${CHILD}">Gialli</a>
  <a href="/str/altronegozio/gialli/_i.html?store_cat=9">Estraneo</a>`;

describe('Migrazione per categorie del negozio', (it) => {
  it('legge categorie e sottocategorie e usa store_cat nella ricerca', () => {
    const categories = storeCategoriesFromHtml(storeMarkup, 'negozio', 'ebay.it');
    assert.deepEqual(categories.map(({ id, label, parentId }) => [id, label, parentId]),
      [[BOOKS, 'Libri', ''], [CHILD, 'Gialli', BOOKS], ['22662266226', 'Ceramiche', '']]);
    const url = new URL(sellerSearchUrl('venditore-finto', 'ebay.it', 2, '', { store: 'negozio', id: BOOKS }));
    assert.equal(url.searchParams.get('store_cat'), BOOKS);
    assert.equal(url.searchParams.get('store_name'), 'negozio');
    assert.equal(url.searchParams.get('_pgn'), '2');
    assert.equal(url.searchParams.has('_sacat'), false);
  });

  it('aggiorna eBay e Vinted senza cambiare categoria e conserva l’elenco se eBay lo perde', async () => {
    const database = 'duofind-test-migration';
    await deleteDatabase(database);
    useDatabase(database);
    let badRedirect = false;
    const searched = [];
    const request = async (type, options) => {
      if (type === 'vintedProfilePage') return { status: 200, json: {
        items: [{ id: 7410000, title: 'Libro già visibile', price: { amount: '5' } }],
        pagination: { current_page: 1, total_pages: 1, total_entries: 1 },
      } };
      if (options.store) return { status: 200, html: storeMarkup };
      if (!options.storeCategory) return { status: 200, html: '<h1><a href="/str/negozio">Negozio</a></h1>' };
      searched.push(options);
      return {
        status: 200, finalUrl: `https://www.ebay.it/sch/i.html?${badRedirect ? '_ssn=venditore-finto' : 'store_cat=' + BOOKS}`,
        html: ebaySellerPage([{ id: '300000000099', title: 'Libro già visibile' }, { id: '300000000100', title: 'Libro ancora da fare' }], { total: 2, seller: 'venditore-finto' }),
      };
    };
    const shop = await discoverStore(settings, '', request);
    const options = { settings, request, sleep: async () => {}, match: async () => ({ matches: [] }) };
    await refreshMigrationCategory(shop, shop.categories[0], options);
    const snapshot = (await repo.getMeta(SHOP_CATALOG)).snapshots[BOOKS];
    assert.deepEqual(snapshot.ids, ['ebay:300000000099', 'ebay:300000000100']);
    assert.ok(snapshot.comparedAt);
    assert.deepEqual(searched[0].storeCategory, { store: 'negozio', id: BOOKS });
    const listings = await repo.getAllListings();
    const classify = migrationIndex(listings, {});
    assert.equal(classify(listings.find(l => l.id === snapshot.ids[0])), 'review');
    assert.equal(classify(listings.find(l => l.id === snapshot.ids[1])), 'todo');
    badRedirect = true;
    await assert.rejects(refreshMigrationCategory(shop, shop.categories[0], options), /senza il filtro/i);
    assert.deepEqual((await repo.getMeta(SHOP_CATALOG)).snapshots[BOOKS], snapshot);
  });

  it('tiene gli esclusi fuori da Vinted anche dopo un nuovo aggiornamento da eBay', async () => {
    const database = 'duofind-test-excluded';
    await deleteDatabase(database);
    useDatabase(database);
    const record = { id: 'ebay:1', platform: 'ebay', externalId: '1', title: 'Armadio grande', price: 100 };
    await repo.upsertListings([record]);
    const listing = await repo.getListing(record.id);
    await setVintedExcluded(listing, true);
    await repo.upsertListings([{ ...record, price: 200 }]);
    const after = await repo.getListing(record.id);
    assert.ok(after.vintedExcluded);
    assert.equal(migrationIndex([after], {})(after), 'excluded');
    assert.equal(packageCandidates([after], {}).length, 0);
    assert.deepEqual(excludedKeys({ 'duofind:ebay:1': 'pending' }, new Map([[after.id, after]]), {}), ['duofind:ebay:1']);
    await setVintedExcluded(after, false);
    assert.equal(packageCandidates([await repo.getListing(record.id)], {}).length, 1);
  });

  it('esclude pubblicati, pendenti e incerti dal lavoro nuovo e controlla i venduti solo fra coppie', () => {
    const E = i => ({ platform: 'ebay', id: 'ebay:' + i, title: 'Titolo ' + i, availability: { state: 'active' } });
    const items = [1, 2, 3, 4].map(E);
    const queue = { history: ['ebay:1'], keys: { 'duofind:ebay:2': 'pending', 'duofind:ebay:3': 'pending' }, failedKeys: ['duofind:ebay:3'] };
    assert.deepEqual(items.map(migrationIndex(items, {}, queue)), ['done', 'queued', 'review', 'todo']);
    const sold = { id: 'vinted:1', platform: 'vinted', availability: { state: 'sold' } };
    const missing = { id: 'vinted:2', platform: 'vinted', availability: { state: 'missing' } };
    const byId = new Map([...items, sold, missing].map(l => [l.id, l]));
    const rows = crossPlatformSales(byId, [{ aId: 'ebay:1', bId: sold.id, status: 'confirmed' }, { aId: 'ebay:2', bId: missing.id, status: 'probable' }]);
    assert.deepEqual(rows.map(row => [row.other.id, row.confirmed, row.pairConfirmed]), [['ebay:1', true, true], ['ebay:2', false, false]]);
  });
});
