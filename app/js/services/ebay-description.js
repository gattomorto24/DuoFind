// Le regole sul testo della descrizione eBay: via «eBay», i titoli «Descrizione»,
// spedizione, pagamenti, contatti e note. La lettura della pagina sta in
// ../import/ebay-page.js, che applica queste regole.

const tidy = (lines) => lines.map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** Testo dell'intera pagina di eBay (salvato dalle versioni precedenti): non è una descrizione. */
export function isEbayPageText(value) {
  const text = String(value || '').toLowerCase();
  return /informazioni sull['’ ]+(?:questo )?oggetto|numero oggetto ebay|specifiche dell['’ ]+oggetto|il venditore si assume|aggiungi a oggetti che osservi|item specifics|seller assumes all responsibility/.test(text)
    || /(?:le )?migliori offerte per [\s\S]{0,160}\bebay\b|confronta prezzi e caratteristiche di prodotti|the best deals for [\s\S]{0,160}\bebay\b/.test(text);
}

const EBAY_LINK = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)*ebay\.[a-z]{2,}(?:\.[a-z]{2,})?(?:\/[^\s<>()]*)?/gi;
const EBAY_WORD = /\b(?:(?:su|sul|sulla|da|di|in|tramite|via|on)\s+)?e-?bay\b/gi;
const HEADING = /^(?:descrizione(?: dell['’ ]*oggetto(?: fatta dal venditore)?)?|item description|description)\s*(?:[:=\-–]\s*|$)/i;
// Righe di intestazione («📚 DESCRIZIONE GENERALE DEL LIBRO», «DESCRIZIONE ARTICOLO»).
const TITLE_LINE = /^[^a-zà-ÿ0-9]*descrizione(?: generale(?: del libro)?| articolo| del libro| dell['’ ]*articolo| dell['’ ]*oggetto(?: fatta dal venditore)?)?\s*:?\s*$/i;
// «Descrizione Splendido volume…»: il titolo è sulla stessa riga del testo.
const INLINE_TITLE = /^[^a-zà-ÿ0-9]*(?:[Dd]escrizione|DESCRIZIONE)(?=\s+[A-ZÀ-Ý])\s*/;
// Spedizione, pagamenti e condizioni di vendita: da lì in poi non è più la
// descrizione dell'oggetto.
const TERMS = /^[^a-zà-ÿ0-9]*(?:(?:spedizion[ei](?: e (?:pagament[oi]|res[oi]))?|pagament[oi]|res[oi]|restituzion[ei])\s*[:.!]*$|l['’]oggetto in foto [eè]['’]? ci[oò]['’]? che ricever|spedizione come da annuncio|la spedizione in prioritaria|condizioni di vendita e (?:di )?spedizion|pagamento sicuro|posta (?:prioritaria|raccomandata)\b|se volete essere pi[uù]['’]? sicuri|regolamento\s*[:.!]*$|nota sulla spedizione|sono disponibile (?:ad|a) ogni tipo di spedizione|e['’]? bene sapere|questa [eè]['’]? una vendita (?:fra|tra) privati)/i;
// Frasi su spedizioni, pagamenti e contatti anche in mezzo al testo. Le parole
// da sole non bastano: un libro può parlare di una spedizione o del Corriere
// dei Piccoli.
const LOGISTICS = new RegExp([
  String.raw`spese di spedizione`,
  String.raw`(?:cost[oi]|tempi|tipo|modalit[aà]) (?:di|della|per la) spedizione`,
  String.raw`spedizion\w*\b.{0,80}(?:posta\b|poste italiane|corriere (?!dei|della)|€|\beuro\b|gratis|gratuit|compratore|acquirente|tracciabil|raccomandat|combinat)`,
  String.raw`(?:posta\b|poste italiane|€|\beuro\b|compratore|acquirente|raccomandat).{0,80}spedizion`,
  String.raw`ver(?:r[aà]|ranno) spedit`,
  String.raw`\bspediamo\b|\bspedisco\b`,
  String.raw`effettu\w+ (?:di solito )?(?:le )?spedizion`,
  String.raw`piego (?:di )?libr`,
  String.raw`posta ?(?:prioritaria|raccomandata|1\b)`,
  String.raw`(?:con|altro|tramite) corriere(?! d)`,
  String.raw`corriere (?:espresso|tracciat)`,
  String.raw`paypal|\bbonifico\b|contrassegno|whatsapp`,
  String.raw`pagament\w* (?:sicuro|tramite|accettat)`,
  String.raw`(?:ricezione dei|effettuate il|procedere al|altri) pagament`,
  String.raw`\bfee?d(?:ba|a)?c?k\b`,
  String.raw`contattatemi|contattaci|contattarmi|contattarci|numero di telefono`,
  String.raw`\b3\d{2}[ /.-]?\d{6,7}\b`,
  String.raw`ritiro (?:in zona|si effettua)`,
  String.raw`vendita (?:fra|tra) privati`,
  String.raw`(?:mie|nostre) inserzioni!`,
  String.raw`chiedere informazioni (?:o altre foto )?prima`,
  String.raw`\bcontattami\b|prima dell'acquisto contattare`,
  String.raw`(?:una (?:sola|unica) spedizione|spedizione (?:unica|combinata))`,
  String.raw`(?:eseguire|effettuare) il pagamento`,
  String.raw`rintracciare la spedizione|per la spedizione uso\b|spedizione con\s*$`,
].join('|'), 'i');
// Frase rimasta da un testo copiato e incollato: non fa parte dell'annuncio.
const PASTED = /^ecco (?:l['’]annuncio|la descrizione|il testo)\b.*(?:copiat|incollat)/i;
// «? IMPORTANTE?» rimasto da solo sopra le condizioni.
const SHOUT = /^[^a-zà-ÿ0-9]*importante[^a-zà-ÿ0-9]*$/i;

/** Toglie dalla riga le sole frasi su spedizione, pagamenti e contatti. */
function withoutLogistics(line) {
  if (!LOGISTICS.test(line)) return line;
  return line.split(/(?<=[.!?])\s+/).filter((sentence) => !LOGISTICS.test(sentence)).join(' ');
}
// «ℹ️ NOTE» da sola su una riga: da lì in poi non è più la descrizione.
const NOTES = /^[^a-zà-ÿ0-9]*note(?: del venditore| importanti| finali)?\s*[:.!]*$/i;

/** Toglie «eBay», il titolo «Descrizione», spedizione, pagamenti, «Note» e le righe vuote di contenuto. */
export function cleanSellerText(value) {
  const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n').map((line) => line
    .replace(/^[\s\-–—_=]*(?:ebay\b\s*)?(?:div|p)\s*>+[\s\-–—:_=]*/i, '')
    .replace(EBAY_LINK, '')
    .replace(EBAY_WORD, '')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/^\s*descrizione\s*:\s*/i, '')
    .trim())
    // Righe fatte solo di punteggiatura («.», «---», un punto elenco vuoto).
    .map((line) => (/^[\s.,;:!?*_=+|#/\\•·\-–—>]*$/.test(line) ? '' : line));
  for (let i = 0; i < lines.length; i++) if (TITLE_LINE.test(lines[i]) || PASTED.test(lines[i])) lines[i] = '';
  const first = lines.findIndex(Boolean);
  if (first >= 0) lines[first] = lines[first].replace(HEADING, '').replace(INLINE_TITLE, '');
  const terms = lines.findIndex((line) => TERMS.test(line));
  if (terms >= 0) lines.length = terms;
  for (let i = 0; i < lines.length; i++) lines[i] = SHOUT.test(lines[i]) ? '' : withoutLogistics(lines[i]);
  const notes = lines.findIndex((line) => NOTES.test(line));
  if (notes >= 0 && lines.slice(0, notes).some(Boolean)) lines.length = notes;
  return tidy(lines);
}

/** Solo la parola «eBay» e i suoi indirizzi: per i testi scritti su altri siti. */
export const withoutEbay = (value) => String(value || '').replace(EBAY_LINK, '').replace(EBAY_WORD, '').replace(/[ \t]+([,.!?;:])/g, '$1').replace(/[ \t]{2,}/g, ' ');

/** Descrizione già salvata, ripulita; "" se è testo di eBay e va riletta. */
export function sellerDescription(value) {
  const text = String(value || '');
  return isEbayPageText(text) ? '' : cleanSellerText(text);
}
