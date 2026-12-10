// Product kinds for the "in stock near me" search: the server half.
//
// A shop types its own category ("Alimento balanceado", "Juguetes", "Food") and product names, so the search cannot rely
// on an exact category value. Each kind instead lists lower-case, accent-free FRAGMENTS (EN + ES) that are matched
// against the product's category and name (see /api/shop/products/search). The mobile parser
// (anything/apps/mobile/src/utils/productQuery.js) maps what people say to the same keys; productKinds.test.js fails if
// the two key lists drift apart.
//
// Fragments are substrings, so keep them specific: "medic" not "med" (comedero), no "pill" (pillow), no "tick" (stick).

export const PRODUCT_KINDS = Object.freeze({
  food: ['food', 'kibble', 'alimento', 'comida', 'croqueta', 'pienso', 'balanceado', 'pate', 'wet food', 'dry food'],
  treats: ['treat', 'snack', 'premio', 'golosina', 'hueso', 'chew', 'bone'],
  toys: ['toy', 'juguete', 'pelota', 'ball', 'peluche', 'mordedor'],
  health: [
    'medic', 'antiparasit', 'antipulga', 'pipeta', 'flea', 'pulga', 'garrapata', 'vitamin', 'suplement', 'supplement',
    'desparasit', 'vermifug', 'pastilla', 'farmacia', 'pharmacy',
  ],
  hygiene: ['shampoo', 'champu', 'hygiene', 'higiene', 'cepillo', 'brush', 'toallita', 'wipe', 'colonia', 'perfume'],
  litter: ['litter', 'arena', 'sanitari'],
  accessories: [
    'collar', 'leash', 'correa', 'harness', 'arnes', 'pechera', 'bowl', 'comedero', 'bebedero', 'carrier',
    'transportadora', 'accesorio', 'accessor',
  ],
  beds: ['bed', 'cama', 'cucha', 'colchon', 'manta', 'blanket', 'cushion', 'almohad'],
  clothing: ['coat', 'abrigo', 'ropa', 'sweater', 'buzo', 'jacket', 'campera', 'impermeable', 'raincoat'],
});

export const PRODUCT_KIND_KEYS = Object.freeze(Object.keys(PRODUCT_KINDS));

/** LIKE patterns ('%fragment%') for one kind key, or null for an unknown / empty key. */
export function kindPatterns(kind) {
  const fragments = PRODUCT_KINDS[kind];
  return fragments ? fragments.map((f) => `%${f}%`) : null;
}

/** lower-case, accents stripped (ñ kept), anything else but letters/digits → one space. */
export function foldText(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?!̃)[̀-ͯ]/g, '')
    .normalize('NFC')
    .replace(/[^a-z0-9ñ]+/g, ' ')
    .trim();
}

// Words that carry no product meaning in a spoken / typed ask. Dropped before free-text matching so "where can I buy"
// or "quiero comprar" never turn a good search into zero results.
const STOPWORDS = new Set([
  'a', 'an', 'the', 'for', 'of', 'my', 'me', 'i', 'to', 'in', 'on', 'at', 'with', 'and', 'or', 'some', 'any', 'is',
  'are', 'where', 'can', 'buy', 'get', 'find', 'need', 'want', 'looking', 'shop', 'shops', 'store', 'stores', 'stock',
  'available', 'now', 'today', 'near', 'nearby', 'close', 'around', 'here', 'please', 'who', 'has', 'have', 'sells',
  'sell', 'selling',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'para', 'por', 'con', 'en', 'y', 'o', 'mi', 'mis',
  'que', 'donde', 'quiero', 'necesito', 'busco', 'buscar', 'comprar', 'compro', 'hay', 'tienda', 'tiendas', 'venden',
  'vende', 'tiene', 'tienen', 'disponible', 'disponibles', 'ahora', 'hoy', 'cerca', 'cercana', 'cercano', 'mio', 'mia',
  'favor', 'algo', 'alguna', 'alguno', 'puedo', 'podes', 'puede', 'consigo', 'conseguir', 'could', 'would', 'like',
]);

/** Free-text terms → at most 5 folded words of 2+ chars that are not stopwords. */
export function searchWords(text) {
  const out = [];
  for (const w of foldText(text).split(' ')) {
    if (w.length < 2 || STOPWORDS.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length === 5) break;
  }
  return out;
}
