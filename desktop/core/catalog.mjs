// Katalog: Geschaeftsarten, Haendler-Stamm und Produktstamm.
//
// Grundsaetze:
// - Reine Funktionen: Daten rein, neue Daten raus. Die Eingabe wird nie
//   veraendert; bearbeitet wird eine Kopie des Bereichs `catalog`.
// - Fehlt `data.catalog`, gilt der leere Katalog. Die Funktionen rufen nicht
//   normalizeDesktopData auf, sondern geben `{ ...data, catalog: neu }` zurueck.
// - Geschaeftsarten: feste Startliste (STORE_TYPES, Text-IDs) plus eigene Arten
//   (UUID-IDs) in catalog.storeTypes.
// - categoryId, merchantId und storeTypeId der Vorgaben und Produkte sind
//   Provenienz: sie werden nicht auf Existenz geprueft (Muster receipts), nur
//   die Form (nicht leerer Text).
// - Haendler werden ueber den normalisierten Namen oder Alias gefunden
//   (normalizeAlias), Produkte ueber den normalisierten Originaltext vom Bon
//   beim selben Haendler.

export const MAX_STORE_TYPE_NAME = 60;
export const MAX_MERCHANT_NAME = 120;
export const MAX_PRODUCT_NAME = 120;
export const MAX_ALIAS = 120;
export const MAX_ORIGINAL_NAME = 200;
export const MAX_ALIASES = 50;
export const MAX_PLACE_IDS = 50;
export const MAX_MERCHANTS = 2000;
export const MAX_PRODUCTS = 20000;

// `osm` ist nur eine Zuordnung fuer spaeter (keine Abfrage bei OpenStreetMap).
// Leerer String = keine eindeutige OSM-Entsprechung (Sammelbegriffe oder Arten,
// die OSM nicht als Ort fuehrt: Onlinehandel, Verkehr/Tickets, Dienstleistung,
// Sonstiges). Imbiss/Fast Food und Bar/Kneipe haben je einen eigenen OSM-Wert.
export const STORE_TYPES = Object.freeze([
  ['supermarket', 'Supermarkt', 'shop=supermarket'], ['discounter', 'Discounter', 'shop=supermarket'],
  ['bakery', 'Bäckerei', 'shop=bakery'], ['butcher', 'Metzgerei', 'shop=butcher'],
  ['market', 'Markt/Wochenmarkt', 'amenity=marketplace'], ['drugstore', 'Drogerie', 'shop=chemist'],
  ['pharmacy', 'Apotheke', 'amenity=pharmacy'], ['restaurant', 'Restaurant', 'amenity=restaurant'],
  ['cafe', 'Café', 'amenity=cafe'], ['fastfood', 'Imbiss/Fast Food', 'amenity=fast_food'],
  ['bar', 'Bar/Kneipe', 'amenity=bar'], ['gasstation', 'Tankstelle', 'amenity=fuel'],
  ['kiosk', 'Kiosk', 'shop=kiosk'], ['clothing', 'Bekleidung', 'shop=clothes'],
  ['electronics', 'Elektronik', 'shop=electronics'], ['hardware', 'Baumarkt', 'shop=doityourself'],
  ['furniture', 'Möbel/Einrichtung', 'shop=furniture'], ['books', 'Bücher/Schreibwaren', 'shop=books'],
  ['online', 'Onlinehandel', ''], ['transport', 'Verkehr/Tickets', ''],
  ['health', 'Arzt/Gesundheit', 'amenity=doctors'],
  ['services', 'Dienstleistung', ''], ['other', 'Sonstiges', ''],
].map(([id, name, osm]) => Object.freeze({ id, name, osm })));

const fail = message => { throw new Error(message); };

const newId = () => {
  const source = globalThis.crypto;
  if (source && typeof source.randomUUID === 'function') return source.randomUUID();
  return 'catalog-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
};

const isId = value => typeof value === 'string' && value.trim().length > 0;
const clip = (value, max) => (typeof value === 'string' ? value.trim() : '').slice(0, max);
const sameName = (a, b) => a.trim().toLocaleLowerCase('de-DE') === b.trim().toLocaleLowerCase('de-DE');

export const emptyCatalog = () => ({ storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] });

/** Kopie des Katalogbereichs; fehlende Teile werden leer ergaenzt. */
const readCatalog = data => {
  const source = data && typeof data.catalog === 'object' && data.catalog ? data.catalog : {};
  const list = key => (Array.isArray(source[key]) ? source[key] : []);
  return {
    storeTypes: list('storeTypes').map(item => ({ ...item })),
    storeTypeDefaults: list('storeTypeDefaults').map(item => ({ ...item })),
    merchants: list('merchants').map(item => ({ ...item, aliases: Array.isArray(item.aliases) ? [...item.aliases] : [] })),
    products: list('products').map(item => ({
      ...item,
      aliases: Array.isArray(item.aliases) ? item.aliases.map(alias => ({ ...alias })) : [],
    })),
  };
};

const withCatalog = (data, catalog) => ({ ...data, catalog });

/** Normalisiert Namen fuer den Vergleich: klein, getrimmt, ein Leerzeichen, ohne Satzzeichen am Rand. */
export const normalizeAlias = text => {
  if (typeof text !== 'string') return '';
  return text
    .toLocaleLowerCase('de-DE')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
};

export const allStoreTypes = data => [
  ...STORE_TYPES.map(type => ({ id: type.id, name: type.name, builtin: true })),
  ...readCatalog(data).storeTypes.map(type => ({ id: type.id, name: type.name, builtin: false })),
];

export const storeTypeName = (data, id) => allStoreTypes(data).find(type => type.id === id)?.name || '';

export const findMerchant = (data, storeName) => {
  const key = normalizeAlias(storeName);
  if (!key) return null;
  const merchants = readCatalog(data).merchants;
  return merchants.find(m => normalizeAlias(m.name) === key)
    || merchants.find(m => m.aliases.some(alias => normalizeAlias(alias) === key))
    || null;
};

export const upsertMerchant = (data, input = {}, idFactory = newId) => {
  const name = clip(input.name, MAX_MERCHANT_NAME + 1);
  if (!name) fail('Der Händlername fehlt.');
  if (name.length > MAX_MERCHANT_NAME) fail('Der Händlername darf höchstens ' + MAX_MERCHANT_NAME + ' Zeichen lang sein.');
  const catalog = readCatalog(data);
  const hasType = input.storeTypeId !== undefined && input.storeTypeId !== null && input.storeTypeId !== '';
  if (hasType) {
    if (!isId(input.storeTypeId)) fail('Die Geschäftsart ist ungültig.');
    if (!allStoreTypes(data).some(type => type.id === input.storeTypeId)) fail('Diese Geschäftsart gibt es nicht.');
  }
  let aliasKey = '';
  if (input.alias !== undefined && input.alias !== null && input.alias !== '') {
    aliasKey = normalizeAlias(input.alias);
    if (!aliasKey) fail('Der Alias darf nicht leer sein.');
    if (aliasKey.length > MAX_ALIAS) fail('Ein Alias darf höchstens ' + MAX_ALIAS + ' Zeichen lang sein.');
  }

  let merchant = null;
  if (isId(input.merchantId)) {
    merchant = catalog.merchants.find(m => m.id === input.merchantId) || null;
    if (!merchant) fail('Der Händler wurde nicht gefunden.');
  } else {
    merchant = findMerchant(data, name) || (aliasKey ? findMerchant(data, aliasKey) : null);
    if (merchant) merchant = catalog.merchants.find(m => m.id === merchant.id);
  }

  const nameKey = normalizeAlias(name);
  const owner = key => catalog.merchants.find(m => normalizeAlias(m.name) === key
    || m.aliases.some(alias => normalizeAlias(alias) === key));

  if (!merchant) {
    if (catalog.merchants.length >= MAX_MERCHANTS) fail('Es sind höchstens ' + MAX_MERCHANTS + ' Händler möglich.');
    merchant = { id: idFactory(), name, aliases: [] };
    if (hasType) merchant.storeTypeId = input.storeTypeId;
    catalog.merchants.push(merchant);
  } else {
    if (isId(input.merchantId) && nameKey !== normalizeAlias(merchant.name)) {
      const other = owner(nameKey);
      if (other && other.id !== merchant.id) fail('Ein anderer Händler heißt bereits so.');
      merchant.name = name;
    }
    if (hasType) merchant.storeTypeId = input.storeTypeId;
  }

  if (aliasKey && aliasKey !== normalizeAlias(merchant.name)
    && !merchant.aliases.some(alias => normalizeAlias(alias) === aliasKey)) {
    const other = owner(aliasKey);
    if (other && other.id !== merchant.id) fail('Dieser Alias gehört bereits zu einem anderen Händler.');
    if (merchant.aliases.length >= MAX_ALIASES) fail('Ein Händler kann höchstens ' + MAX_ALIASES + ' Aliase haben.');
    merchant.aliases.push(aliasKey);
  }
  return { data: withCatalog(data, catalog), merchant: { ...merchant, aliases: [...merchant.aliases] } };
};

const checkStoreTypeName = (data, name, exceptId = null) => {
  const text = clip(name, MAX_STORE_TYPE_NAME + 1);
  if (!text) fail('Der Name der Geschäftsart fehlt.');
  if (text.length > MAX_STORE_TYPE_NAME) fail('Der Name der Geschäftsart darf höchstens ' + MAX_STORE_TYPE_NAME + ' Zeichen lang sein.');
  if (allStoreTypes(data).some(type => type.id !== exceptId && sameName(type.name, text))) {
    fail('Eine Geschäftsart mit diesem Namen gibt es schon.');
  }
  return text;
};

export const addStoreType = (data, name, idFactory = newId) => {
  const text = checkStoreTypeName(data, name);
  const catalog = readCatalog(data);
  const storeType = { id: idFactory(), name: text };
  catalog.storeTypes.push(storeType);
  return { data: withCatalog(data, catalog), storeType: { ...storeType } };
};

const ownType = (catalog, id) => {
  if (STORE_TYPES.some(type => type.id === id)) fail('Eine eingebaute Geschäftsart lässt sich nicht ändern.');
  const type = catalog.storeTypes.find(item => item.id === id);
  if (!type) fail('Die Geschäftsart wurde nicht gefunden.');
  return type;
};

export const renameStoreType = (data, id, name) => {
  const catalog = readCatalog(data);
  const type = ownType(catalog, id);
  type.name = checkStoreTypeName(data, name, id);
  return withCatalog(data, catalog);
};

export const removeStoreType = (data, id) => {
  const catalog = readCatalog(data);
  ownType(catalog, id);
  if (catalog.merchants.some(m => m.storeTypeId === id)) {
    fail('Diese Geschäftsart wird noch von einem Händler genutzt.');
  }
  catalog.storeTypes = catalog.storeTypes.filter(type => type.id !== id);
  catalog.storeTypeDefaults = catalog.storeTypeDefaults.filter(item => item.storeTypeId !== id);
  return withCatalog(data, catalog);
};

export const defaultCategoryFor = (data, storeTypeId) => {
  const entry = readCatalog(data).storeTypeDefaults.find(item => item.storeTypeId === storeTypeId);
  return entry && isId(entry.categoryId) ? entry.categoryId : null;
};

export const setStoreTypeDefault = (data, storeTypeId, categoryId) => {
  if (!allStoreTypes(data).some(type => type.id === storeTypeId)) fail('Diese Geschäftsart gibt es nicht.');
  const catalog = readCatalog(data);
  catalog.storeTypeDefaults = catalog.storeTypeDefaults.filter(item => item.storeTypeId !== storeTypeId);
  if (categoryId !== null && categoryId !== undefined) {
    if (!isId(categoryId)) fail('Die Kategorie ist ungültig.');
    catalog.storeTypeDefaults.push({ storeTypeId, categoryId });
  }
  return withCatalog(data, catalog);
};

const matchAlias = (product, merchantId, key) => product.aliases
  .some(alias => alias.merchantId === merchantId && normalizeAlias(alias.originalName) === key);

export const findProduct = (data, merchantId, originalName) => {
  const key = normalizeAlias(originalName);
  if (!key || !isId(merchantId)) return null;
  return readCatalog(data).products.find(product => matchAlias(product, merchantId, key)) || null;
};

export const learnProducts = (data, merchantId, positions, idFactory = newId) => {
  if (!isId(merchantId)) fail('Der Händler für das Lernen der Produkte fehlt.');
  const catalog = readCatalog(data);
  for (const position of Array.isArray(positions) ? positions : []) {
    if (!position || position.isDeposit) continue;
    const original = clip(position.originalName, MAX_ORIGINAL_NAME);
    const key = normalizeAlias(original);
    if (!key) continue;
    const name = clip(position.product, MAX_PRODUCT_NAME) || clip(original, MAX_PRODUCT_NAME);
    const categoryId = isId(position.categoryId) ? position.categoryId : null;
    const existing = catalog.products.find(product => matchAlias(product, merchantId, key));
    if (existing) {
      if (name) existing.name = name;
      if (categoryId) existing.categoryId = categoryId;
    } else {
      if (catalog.products.length >= MAX_PRODUCTS) fail('Es sind höchstens ' + MAX_PRODUCTS + ' Produkte möglich.');
      const product = { id: idFactory(), name, aliases: [{ merchantId, originalName: original }] };
      if (categoryId) product.categoryId = categoryId;
      catalog.products.push(product);
    }
  }
  return withCatalog(data, catalog);
};

const checkPlaceId = placeId => { if (!isId(placeId)) fail('Der Ort ist ungültig.'); };

/**
 * Ordnet einen Ort (place.id vom iPhone) einem Haendler zu. Idempotent; der Ort
 * wird bei jedem anderen Haendler entfernt. Aendert nur `placeIds`.
 */
export const linkPlaceToMerchant = (data, merchantId, placeId) => {
  checkPlaceId(placeId);
  const catalog = readCatalog(data);
  const target = catalog.merchants.find(m => m.id === merchantId);
  if (!target) fail('Der Händler wurde nicht gefunden.');
  const currentIds = m => (Array.isArray(m.placeIds) ? m.placeIds : []);
  for (const merchant of catalog.merchants) {
    if (merchant.id === merchantId || !currentIds(merchant).includes(placeId)) continue;
    const rest = currentIds(merchant).filter(id => id !== placeId);
    if (rest.length) merchant.placeIds = rest; else delete merchant.placeIds;
  }
  const own = currentIds(target);
  if (!own.includes(placeId)) {
    if (own.length >= MAX_PLACE_IDS) fail('Ein Händler kann höchstens ' + MAX_PLACE_IDS + ' Orte haben.');
    target.placeIds = [...own, placeId];
  }
  return withCatalog(data, catalog);
};

/** Haendler einer Buchung: zuerst ueber tx.place.id in placeIds, dann ueber den Ortsnamen. */
export const merchantForTransaction = (data, tx) => {
  const place = tx && typeof tx === 'object' ? tx.place : null;
  if (!place || typeof place !== 'object') return null;
  const merchants = readCatalog(data).merchants;
  if (isId(place.id)) {
    const hit = merchants.find(m => Array.isArray(m.placeIds) && m.placeIds.includes(place.id));
    if (hit) return hit;
  }
  return typeof place.name === 'string' ? findMerchant(data, place.name) : null;
};
