// Lessico usato dal motore testuale: parole vuote, colori, marche, sinonimi.
// Tutto in minuscolo e senza accenti (la normalizzazione avviene in text.js).

// Parole poco significative (italiano, inglese) e "riempitivi" tipici degli annunci.
export const STOPWORDS = new Set(`
a ad al alla alle allo ai agli all che chi ci con col coi da dal dalla dalle dai dagli dallo de del della delle dei degli dello di e ed
en es et gli i il in l la le lo ma mi ne nei nel nella nelle negli nello o od per piu poco poca pochi poche se si sia sono su sul sulla
sulle sui sugli sullo tra fra un una uno uo non no ok come anche molto molta molti molte tutto tutti tutta tutte questo questa questi
queste quello quella mio mia miei mie tuo tua suo sua vostro nostro the and or of for with to in on at by from an as is it this that
new nuovo nuova nuovi nuove usato usata usati usate used vendo vendesi svendo regalo affare occasione originale originali original
perfetto perfetta perfetti perfette ottimo ottima ottimi ottime buono buona buoni buone condizioni condizione stato state mai indossato
indossata indossati indossate worn spedizione spedisco spedito gratis gratuita veloce prezzo trattabile trattabili prezzi euro eur
bellissimo bellissima bellissimi bellissime stupendo stupenda super top vedi foto foto pic pics photo photos colore color colour
x pz pezzo pezzi paio paia pair set lotto disponibile disponibili subito vari varie tipo stile style modello model art cod codice
etichetta etichette cartellino tag tags scatola box confezione con senza circa uomo donna unisex bambino bambina ragazzo ragazza men women
man woman kids boy girl
`.split(/\s+/).filter(Boolean));

// Indicatori di taglia: le parole che precedono un valore di taglia.
export const SIZE_MARKERS = ['taglia', 'tg', 'tgl', 'numero', 'num', 'nr', 'n', 'size', 'sz', 'misura', 'eu', 'eur', 'it', 'us', 'uk', 'fr'];

// Colori: variante -> forma canonica (italiano maschile singolare).
const COLOR_GROUPS = {
  nero: ['nero', 'nera', 'neri', 'nere', 'black', 'noir', 'schwarz', 'negro'],
  bianco: ['bianco', 'bianca', 'bianchi', 'bianche', 'white', 'blanc', 'weiss', 'panna', 'avorio', 'ivory', 'offwhite'],
  rosso: ['rosso', 'rossa', 'rossi', 'rosse', 'red', 'rouge', 'bordeaux', 'bordo', 'burgundy', 'amaranto'],
  blu: ['blu', 'blue', 'navy', 'bleu', 'marine', 'indaco', 'cobalto'],
  azzurro: ['azzurro', 'azzurra', 'azzurri', 'azzurre', 'celeste', 'celesti', 'turchese', 'turquoise', 'sky'],
  verde: ['verde', 'verdi', 'green', 'vert', 'oliva', 'olive', 'militare', 'kaki', 'khaki', 'menta', 'mint', 'smeraldo'],
  giallo: ['giallo', 'gialla', 'gialli', 'gialle', 'yellow', 'jaune', 'senape', 'mustard', 'ocra'],
  arancione: ['arancione', 'arancioni', 'arancio', 'orange', 'corallo', 'coral'],
  rosa: ['rosa', 'pink', 'fucsia', 'fuchsia', 'cipria', 'salmone'],
  viola: ['viola', 'purple', 'lilla', 'lilac', 'lavanda', 'lavender', 'prugna', 'violet'],
  grigio: ['grigio', 'grigia', 'grigi', 'grigie', 'grey', 'gray', 'gris', 'antracite', 'antracite', 'fumo', 'perla'],
  marrone: ['marrone', 'marroni', 'brown', 'cammello', 'camel', 'cioccolato', 'cuoio', 'tabacco', 'cognac', 'moka', 'testa'],
  beige: ['beige', 'crema', 'cream', 'sabbia', 'sand', 'nude', 'tortora', 'ecru'],
  oro: ['oro', 'gold', 'dorato', 'dorata', 'dorati', 'dorate', 'golden'],
  argento: ['argento', 'silver', 'argentato', 'argentata', 'argentati', 'argentate'],
  multicolore: ['multicolore', 'multicolor', 'multicolour', 'fantasia', 'stampato', 'stampata'],
};
export const COLORS = new Map();
for (const [canon, list] of Object.entries(COLOR_GROUPS)) for (const v of list) COLORS.set(v, canon);

// Sinonimi di prodotto (IT/EN): portano a una forma comune, così
// "sneakers" e "scarpe" contano come la stessa parola.
const SYNONYM_GROUPS = {
  scarpa: ['scarpa', 'scarpe', 'sneaker', 'sneakers', 'shoe', 'shoes', 'trainers', 'trainer', 'calzature', 'scarpette'],
  giacca: ['giacca', 'giacche', 'giubbotto', 'giubbotti', 'giubbino', 'giubbino', 'jacket', 'jackets', 'piumino', 'piumini', 'parka', 'bomber', 'cappotto', 'coat'],
  felpa: ['felpa', 'felpe', 'hoodie', 'hoodies', 'sweatshirt', 'sweater', 'crewneck'],
  maglia: ['maglia', 'maglie', 'maglione', 'maglioni', 'pullover', 'cardigan', 'knit'],
  maglietta: ['maglietta', 'magliette', 'tshirt', 'tee', 't-shirt', 'shirt', 'shirts'],
  camicia: ['camicia', 'camicie', 'blouse', 'blusa', 'camicetta'],
  pantalone: ['pantalone', 'pantaloni', 'pants', 'trousers', 'chino', 'chinos'],
  jeans: ['jeans', 'jean', 'denim'],
  gonna: ['gonna', 'gonne', 'skirt', 'minigonna'],
  vestito: ['vestito', 'vestiti', 'abito', 'abiti', 'dress', 'dresses'],
  borsa: ['borsa', 'borse', 'borsetta', 'bag', 'bags', 'handbag', 'tracolla', 'shopper', 'pochette', 'clutch'],
  zaino: ['zaino', 'zaini', 'backpack', 'zainetto'],
  orologio: ['orologio', 'orologi', 'watch', 'watches', 'smartwatch'],
  stivale: ['stivale', 'stivali', 'boot', 'boots', 'stivaletti', 'anfibi', 'ankle'],
  sandalo: ['sandalo', 'sandali', 'sandal', 'sandals', 'ciabatte', 'slides'],
  cappello: ['cappello', 'cappelli', 'cap', 'hat', 'berretto', 'cappellino', 'beanie'],
  occhiali: ['occhiali', 'sunglasses', 'glasses'],
  console: ['console', 'consolle'],
  gioco: ['gioco', 'giochi', 'game', 'games', 'videogioco', 'videogiochi'],
  telefono: ['telefono', 'cellulare', 'smartphone', 'phone'],
};
export const SYNONYMS = new Map();
for (const [canon, list] of Object.entries(SYNONYM_GROUPS)) for (const v of list) SYNONYMS.set(v, canon);

// Marche note (forma normalizzata). Le marche composte sono scritte con spazi.
// Le marche nello stesso gruppo sono considerate compatibili (es. Nike/Jordan).
export const BRANDS = [
  'nike', 'jordan', 'adidas', 'puma', 'reebok', 'asics', 'new balance', 'vans', 'converse', 'fila', 'kappa', 'champion', 'ellesse',
  'umbro', 'diadora', 'lotto', 'saucony', 'brooks', 'hoka', 'salomon', 'mizuno', 'under armour', 'the north face', 'north face',
  'patagonia', 'columbia', 'napapijri', 'colmar', 'moncler', 'canada goose', 'woolrich', 'k way', 'ciesse', 'refrigiwear', 'save the duck',
  'carhartt', 'dickies', 'stussy', 'supreme', 'palace', 'off white', 'stone island', 'cp company', 'c p company', 'lacoste', 'fred perry',
  'ralph lauren', 'polo ralph lauren', 'tommy hilfiger', 'calvin klein', 'levis', 'lee', 'wrangler', 'diesel', 'guess', 'pepe jeans',
  'replay', 'jack jones', 'only', 'vero moda', 'zara', 'mango', 'hm', 'bershka', 'stradivarius', 'pull bear', 'massimo dutti', 'uniqlo',
  'primark', 'shein', 'benetton', 'united colors of benetton', 'oviesse', 'ovs', 'terranova', 'calzedonia', 'intimissimi', 'tezenis',
  'liu jo', 'pinko', 'twinset', 'twin set', 'patrizia pepe', 'motivi', 'kiabi', 'desigual', 'gucci', 'prada', 'miu miu', 'fendi',
  'versace', 'armani', 'emporio armani', 'armani exchange', 'giorgio armani', 'dolce gabbana', 'valentino', 'burberry', 'balenciaga',
  'louis vuitton', 'chanel', 'dior', 'hermes', 'saint laurent', 'yves saint laurent', 'bottega veneta', 'celine', 'givenchy', 'loewe',
  'michael kors', 'coach', 'furla', 'coccinelle', 'guess', 'liu jo', 'kate spade', 'longchamp', 'eastpak', 'invicta', 'jansport',
  'kipling', 'seven', 'herschel', 'timberland', 'ugg', 'birkenstock', 'dr martens', 'geox', 'hogan', 'tods', 'superga', 'clarks',
  'camper', 'crocs', 'skechers', 'veja', 'golden goose', 'alexander mcqueen', 'ray ban', 'oakley', 'persol', 'police', 'casio',
  'swatch', 'fossil', 'rolex', 'omega', 'seiko', 'citizen', 'tissot', 'daniel wellington', 'pandora', 'swarovski', 'apple', 'samsung',
  'xiaomi', 'huawei', 'sony', 'playstation', 'nintendo', 'xbox', 'microsoft', 'lego', 'barbie', 'mattel', 'hasbro', 'playmobil',
  'canon', 'nikon', 'fujifilm', 'gopro', 'dyson', 'bose', 'jbl', 'beats', 'kenzo', 'moschino', 'love moschino', 'max mara', 'marella',
  'weekend max mara', 'sisley', 'elisabetta franchi', 'blauer', 'peuterey', 'herno', 'museum', 'paul shark', 'harmont blaine',
  'north sails', 'sundek', 'mc2 saint barth', 'gant', 'hackett', 'boss', 'hugo boss', 'hugo', 'dsquared2', 'dsquared', 'philipp plein',
  'trussardi', 'roberto cavalli', 'just cavalli', 'blumarine', 'msgm', 'gcds', 'vivienne westwood', 'arcteryx', 'mammut', 'quechua',
  'decathlon', 'kalenji', 'yeezy', 'new era', 'hollister', 'abercrombie', 'abercrombie fitch', 'gap', 'american eagle', 'asos',
];

export const BRAND_GROUPS = [['nike', 'jordan'], ['adidas', 'yeezy'], ['armani', 'emporio armani', 'armani exchange', 'giorgio armani'],
  ['ralph lauren', 'polo ralph lauren'], ['the north face', 'north face'], ['boss', 'hugo boss', 'hugo'], ['dsquared2', 'dsquared'],
  ['max mara', 'weekend max mara', 'marella'], ['moschino', 'love moschino'], ['roberto cavalli', 'just cavalli'],
  ['cp company', 'c p company'], ['twinset', 'twin set'], ['benetton', 'united colors of benetton'], ['ovs', 'oviesse'],
  ['abercrombie', 'abercrombie fitch'], ['saint laurent', 'yves saint laurent'], ['playstation', 'sony'], ['xbox', 'microsoft']];

// Per ogni marca: l'identificativo del suo gruppo (marche compatibili).
export const BRAND_GROUP_OF = new Map();
BRAND_GROUPS.forEach((g, i) => g.forEach((b) => BRAND_GROUP_OF.set(b, 'g' + i)));
export const brandKey = (b) => BRAND_GROUP_OF.get(b) || b;

// Indice delle marche per prima parola, per riconoscere le composte.
export const BRAND_INDEX = new Map();
for (const b of new Set(BRANDS)) {
  const parts = b.split(' ');
  if (!BRAND_INDEX.has(parts[0])) BRAND_INDEX.set(parts[0], []);
  BRAND_INDEX.get(parts[0]).push(parts);
}
for (const list of BRAND_INDEX.values()) list.sort((a, b) => b.length - a.length);

// Taglie in lettere.
export const LETTER_SIZES = new Map([
  ['xxxs', 'XXXS'], ['xxs', 'XXS'], ['xs', 'XS'], ['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL'], ['xxl', 'XXL'], ['2xl', 'XXL'],
  ['xxxl', 'XXXL'], ['3xl', 'XXXL'], ['4xl', '4XL'], ['xxxxl', '4XL'], ['small', 'S'], ['medium', 'M'], ['large', 'L'],
]);
// Taglie in lettere riconosciute anche senza la parola "taglia" davanti
// (le singole lettere s/m/l sono troppo ambigue).
export const STANDALONE_LETTER_SIZES = new Set(['xxxs', 'xxs', 'xs', 'xl', 'xxl', '2xl', 'xxxl', '3xl', '4xl', 'xxxxl']);
