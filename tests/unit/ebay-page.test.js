// Descrizione del venditore e galleria dalle pagine eBay (pagine sintetiche).
import { describe, assert } from '../lib/harness.js';
import { ebayDescriptionPage, ebayItemPage, ebayPhoto } from '../lib/listing-pages.js';
import { descriptionFromPage, galleryPhotos, htmlToText, isEbayBoilerplate, repairStoredDescription } from '../../app/js/import/ebay-page.js';
import { mergeQueue } from '../../app/js/services/vinted-package.js';

describe('Pagina eBay: descrizione e foto', (it) => {
  it('prende solo il testo del venditore, con gli a capo', () => {
    const text = descriptionFromPage(ebayDescriptionPage('<p>Vaso <b>integro</b>.</p><p>Misure:<br>10&nbsp;x&nbsp;20 cm &egrave; pesante &#8364;</p>'));
    assert.equal(text, 'Vaso integro.\n\nMisure:\n10 x 20 cm è pesante €');
  });
  it('senza descrizione resta vuota: mai «eBay» o i dati della pagina', () => {
    assert.equal(descriptionFromPage(ebayDescriptionPage(null)).includes('copia nei dati'), false);
    assert.equal(descriptionFromPage(ebayDescriptionPage(null)), '');
    assert.equal(descriptionFromPage(ebayDescriptionPage('')), '');
    assert.equal(descriptionFromPage(''), '');
    assert.equal(descriptionFromPage(ebayItemPage('123456789012')).includes('Migliori offerte'), false);
  });
  it('div spaiati, stili, script e parti nascoste nel testo del venditore', () => {
    assert.equal(descriptionFromPage(ebayDescriptionPage('<div>Prima</div></div></div><div>Seconda</div>')), 'Prima\nSeconda');
    assert.equal(descriptionFromPage(ebayDescriptionPage('<style>p{color:red}</style><script>var a="<p>no</p>"</script><span style="display:none">parole chiave</span><ul><li>Uno</li><li>Due</li></ul>')), 'Uno\nDue');
    assert.equal(htmlToText('<div style="display:none">mai chiuso <p>Testo vero'), 'mai chiuso\n\nTesto vero');
    assert.equal(htmlToText('prezzo 5 < 10 <b>ok</b>'), 'prezzo 5 < 10 ok');
  });
  it('un testo del venditore che nomina la spedizione resta; la parola «eBay» si toglie', () => {
    const own = 'Visita il Negozio eBay per altre offerte.\n\nSpedizione, restituzioni e pagamenti: leggere bene.';
    assert.equal(descriptionFromPage(ebayDescriptionPage(`<p>${own.split('\n\n').join('</p><p>')}</p>`)), own.replace(' eBay', ''));
  });
  it('descrizioni salvate prima: ripulite o da rileggere', () => {
    assert.equal(repairStoredDescription('eBay div> - Volume completo.'), 'Volume completo.');
    assert.equal(repairStoredDescription('eBay\nVolume completo.'), 'Volume completo.');
    assert.equal(repairStoredDescription('eBay'), '');
    assert.equal(repairStoredDescription('Le migliori offerte per Vaso blu sono su eBay ✓ Confronta prezzi'), '');
    assert.equal(repairStoredDescription('Volume completo.\n\nBuono.'), 'Volume completo.\n\nBuono.');
    assert.ok(!isEbayBoilerplate('Libro usato, foto su eBay'));
  });
  it('tutte le foto della galleria, in ordine, senza quelle di altri oggetti', () => {
    const photos = galleryPhotos(ebayItemPage('123456789012', { gallery: 18 }));
    assert.deepEqual(photos, Array.from({ length: 18 }, (_, i) => ebayPhoto(i + 1)));
    assert.equal(galleryPhotos(ebayItemPage('123456789012', { gallery: 24 })).length, 24);
    assert.deepEqual(galleryPhotos(ebayItemPage('123456789012')), []);
  });
  it('annuncio già in coda: si aggiungono solo le foto mancanti', () => {
    const queue = [{ key: 'duofind:a', status: 'pending', title: 'Titolo mio', imageUrls: ['1'] }, { key: 'duofind:b', status: 'complete', title: 'B', imageUrls: ['1'] }];
    const more = (key) => ({ key, title: '', photosOnly: true, imageUrls: ['1', '2'], status: 'pending' });
    const r = mergeQueue(queue, [more('duofind:a'), more('duofind:b'), more('duofind:c')], 0);
    assert.equal(r.queue.length, 2);
    assert.deepEqual([r.queue[0].title, r.queue[0].imageUrls.length], ['Titolo mio', 2]);
    assert.equal(r.queue[1].imageUrls.length, 1, 'già pubblicato: non si tocca');
  });
});
