import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STORE_TYPES, addStoreType, allStoreTypes, defaultCategoryFor, emptyCatalog, findMerchant,
  findProduct, learnProducts, normalizeAlias, removeStoreType, renameStoreType,
  setStoreTypeDefault, storeTypeName, upsertMerchant, linkPlaceToMerchant, merchantForTransaction,
} from '../core/catalog.mjs';

const counter = () => { let n = 0; return () => 'id-' + (++n); };
const base = () => ({ catalog: emptyCatalog() });

test('STORE_TYPES ist eingefroren und vollstaendig', () => {
  assert.equal(STORE_TYPES.length, 23);
  assert.ok(Object.isFrozen(STORE_TYPES));
  assert.deepEqual(emptyCatalog(), { storeTypes: [], storeTypeDefaults: [], merchants: [], products: [] });
  assert.equal(storeTypeName({}, 'bakery'), 'Bäckerei');
  assert.equal(storeTypeName({}, 'gibtsnicht'), '');
});

test('normalizeAlias', () => {
  assert.equal(normalizeAlias('  LIDL  Hellas. '), 'lidl hellas');
  assert.equal(normalizeAlias('"Edeka"!'), 'edeka');
  assert.equal(normalizeAlias('...'), '');
  assert.equal(normalizeAlias(null), '');
});

test('Geschaeftsarten: anlegen, doppelt, umbenennen, entfernen', () => {
  const start = base();
  const { data, storeType } = addStoreType(start, ' Hofladen ', counter());
  assert.equal(storeType.name, 'Hofladen');
  assert.deepEqual(start.catalog.storeTypes, []);
  assert.equal(allStoreTypes(data).length, STORE_TYPES.length + 1);
  assert.equal(allStoreTypes(data).at(-1).builtin, false);
  assert.throws(() => addStoreType(data, 'hofladen'), /schon/);
  assert.throws(() => addStoreType(data, 'SUPERMARKT'), /schon/);
  assert.throws(() => addStoreType(data, '  '), /fehlt/);
  assert.throws(() => addStoreType(data, 'x'.repeat(61)), /höchstens/);
  const renamed = renameStoreType(data, storeType.id, 'Bauernladen');
  assert.equal(storeTypeName(renamed, storeType.id), 'Bauernladen');
  assert.doesNotThrow(() => renameStoreType(data, storeType.id, 'HOFLADEN'));
  assert.throws(() => renameStoreType(data, storeType.id, 'Bäckerei'), /schon/);
  assert.throws(() => renameStoreType(data, 'bakery', 'Neu'), /eingebaute/);
  assert.throws(() => renameStoreType(data, 'nix', 'Neu'), /nicht gefunden/);
  assert.equal(removeStoreType(data, storeType.id).catalog.storeTypes.length, 0);
  assert.throws(() => removeStoreType(data, 'bakery'), /eingebaute/);
});

test('Entfernen einer genutzten Art schlaegt fehl; Vorgabe wird mitentfernt', () => {
  let { data, storeType } = addStoreType(base(), 'Hofladen', counter());
  data = upsertMerchant(data, { name: 'Hof Meier', storeTypeId: storeType.id }, counter()).data;
  assert.throws(() => removeStoreType(data, storeType.id), /genutzt/);
  const free = addStoreType(base(), 'Frei', counter());
  const withDefault = setStoreTypeDefault(free.data, free.storeType.id, 'cat-1');
  assert.equal(defaultCategoryFor(withDefault, free.storeType.id), 'cat-1');
  assert.deepEqual(removeStoreType(withDefault, free.storeType.id).catalog.storeTypeDefaults, []);
});

test('Vorgabe-Kategorie setzen, ersetzen, loeschen', () => {
  let data = base();
  assert.equal(defaultCategoryFor(data, 'bakery'), null);
  data = setStoreTypeDefault(data, 'bakery', 'a');
  data = setStoreTypeDefault(data, 'bakery', 'b');
  assert.equal(defaultCategoryFor(data, 'bakery'), 'b');
  assert.equal(data.catalog.storeTypeDefaults.length, 1);
  data = setStoreTypeDefault(data, 'bakery', null);
  assert.equal(defaultCategoryFor(data, 'bakery'), null);
  assert.throws(() => setStoreTypeDefault(data, 'nix', 'a'), /gibt es nicht/);
});

test('Haendler: anlegen, finden ueber Name und Alias, aktualisieren', () => {
  const ids = counter();
  const start = base();
  let { data, merchant } = upsertMerchant(start, { name: 'Lidl Hellas', storeTypeId: 'discounter', alias: 'LIDL  Hellas.' }, ids);
  assert.deepEqual(start.catalog.merchants, []);
  assert.equal(merchant.id, 'id-1');
  assert.deepEqual(merchant.aliases, []);
  assert.equal(findMerchant(data, 'LIDL  Hellas.').id, 'id-1');
  assert.equal(findMerchant(data, 'lidl hellas').id, 'id-1');
  assert.equal(findMerchant(data, 'Aldi'), null);
  assert.equal(findMerchant({}, 'Aldi'), null);
  ({ data, merchant } = upsertMerchant(data, { name: 'Lidl', alias: 'LIDL SAGT DANKE', merchantId: 'id-1' }, ids));
  assert.equal(merchant.name, 'Lidl');
  assert.deepEqual(merchant.aliases, ['lidl sagt danke']);
  assert.equal(merchant.storeTypeId, 'discounter');
  assert.equal(findMerchant(data, 'lidl sagt danke!').id, 'id-1');
  const again = upsertMerchant(data, { name: 'LIDL.' }, ids);
  assert.equal(again.merchant.id, 'id-1');
  assert.equal(again.data.catalog.merchants.length, 1);
  const viaAlias = upsertMerchant(data, { name: 'Neuer Name', alias: 'lidl sagt danke' }, ids);
  assert.equal(viaAlias.merchant.id, 'id-1');
});

test('Haendler: Fehlerfaelle', () => {
  const ids = counter();
  let { data } = upsertMerchant(base(), { name: 'A', alias: 'alpha' }, ids);
  data = upsertMerchant(data, { name: 'B' }, ids).data;
  assert.throws(() => upsertMerchant(data, { name: '  ' }), /fehlt/);
  assert.throws(() => upsertMerchant(data, { name: 'x'.repeat(121) }), /höchstens/);
  assert.throws(() => upsertMerchant(data, { name: 'C', storeTypeId: 'nix' }), /gibt es nicht/);
  assert.throws(() => upsertMerchant(data, { merchantId: 'zzz', name: 'C' }), /nicht gefunden/);
  assert.throws(() => upsertMerchant(data, { merchantId: 'id-2', name: 'Alpha' }), /anderer Händler/);
  assert.throws(() => upsertMerchant(data, { merchantId: 'id-2', name: 'B', alias: 'alpha' }), /anderen Händler/);
});

test('Haendler: Alias-Grenze 50', () => {
  const ids = counter();
  let { data } = upsertMerchant(base(), { name: 'M' }, ids);
  for (let i = 0; i < 50; i += 1) data = upsertMerchant(data, { merchantId: 'id-1', name: 'M', alias: 'alias ' + i }, ids).data;
  assert.equal(data.catalog.merchants[0].aliases.length, 50);
  assert.throws(() => upsertMerchant(data, { merchantId: 'id-1', name: 'M', alias: 'alias 51' }, ids), /50/);
  assert.doesNotThrow(() => upsertMerchant(data, { merchantId: 'id-1', name: 'M', alias: 'ALIAS 3' }, ids));
  assert.throws(() => upsertMerchant(data, { merchantId: 'id-1', name: 'M', alias: 'x'.repeat(121) }, ids), /höchstens/);
});

test('Produkte: findProduct nur beim selben Haendler', () => {
  const ids = counter();
  const data = learnProducts(base(), 'm1', [{ originalName: 'BIO MILCH 1L', product: 'Milch', categoryId: 'food' }], ids);
  assert.equal(findProduct(data, 'm1', 'bio  milch 1l.').name, 'Milch');
  assert.equal(findProduct(data, 'm2', 'BIO MILCH 1L'), null);
  assert.equal(findProduct(data, 'm1', ''), null);
});

test('learnProducts: neu, aktualisieren, Pfand und Leere ueberspringen', () => {
  const ids = counter();
  const start = base();
  let data = learnProducts(start, 'm1', [
    { originalName: 'MILCH 1L', product: 'Milch', categoryId: 'food' },
    { originalName: 'PFAND 0,25', product: 'Pfand', isDeposit: true },
    { product: 'ohne Original' },
    { originalName: '   ' },
  ], ids);
  assert.deepEqual(start.catalog.products, []);
  assert.equal(data.catalog.products.length, 1);
  assert.deepEqual(data.catalog.products[0].aliases, [{ merchantId: 'm1', originalName: 'MILCH 1L' }]);
  data = learnProducts(data, 'm1', [{ originalName: 'milch 1l', product: 'Vollmilch', categoryId: 'dairy' }], ids);
  assert.equal(data.catalog.products.length, 1);
  assert.equal(data.catalog.products[0].name, 'Vollmilch');
  assert.equal(data.catalog.products[0].categoryId, 'dairy');
  data = learnProducts(data, 'm2', [{ originalName: 'MILCH 1L', product: 'Milch' }], ids);
  assert.equal(data.catalog.products.length, 2);
  assert.throws(() => learnProducts(data, '', []), /Händler/);
  assert.equal(learnProducts(data, 'm1', undefined).catalog.products.length, 2);
});

test('STORE_TYPES tragen ein osm-Feld (Text, ggf. leer)', () => {
  assert.ok(STORE_TYPES.every(type => typeof type.osm === 'string'));
  assert.equal(STORE_TYPES.find(type => type.id === 'bakery').osm, 'shop=bakery');
  assert.equal(STORE_TYPES.find(type => type.id === 'gasstation').osm, 'amenity=fuel');
});

test('linkPlaceToMerchant verschiebt einen Ort vom alten zum neuen Haendler', () => {
  const ids = counter();
  let { data } = upsertMerchant(base(), { name: 'Bäcker A' }, ids);
  const b = upsertMerchant(data, { name: 'Bäcker B' }, ids);
  data = b.data;
  const [a, bm] = data.catalog.merchants;
  const first = linkPlaceToMerchant(data, a.id, 'p1');
  assert.deepEqual(first.catalog.merchants[0].placeIds, ['p1']);
  assert.equal(data.catalog.merchants[0].placeIds, undefined);
  assert.deepEqual(linkPlaceToMerchant(first, a.id, 'p1'), first);
  const moved = linkPlaceToMerchant(first, bm.id, 'p1');
  assert.equal(moved.catalog.merchants[0].placeIds, undefined);
  assert.deepEqual(moved.catalog.merchants[1].placeIds, ['p1']);
  assert.throws(() => linkPlaceToMerchant(moved, 'fehlt', 'p1'));
  assert.throws(() => linkPlaceToMerchant(moved, a.id, ''));
});

test('merchantForTransaction findet ueber placeId vor Name', () => {
  const ids = counter();
  let { data } = upsertMerchant(base(), { name: 'Bäcker A' }, ids);
  data = upsertMerchant(data, { name: 'Bäcker B' }, ids).data;
  const [a, b] = data.catalog.merchants;
  data = linkPlaceToMerchant(data, b.id, 'p1');
  assert.equal(merchantForTransaction(data, { place: { id: 'p1', name: 'Bäcker A' } }).id, b.id);
  assert.equal(merchantForTransaction(data, { place: { id: 'p9', name: 'bäcker a' } }).id, a.id);
  assert.equal(merchantForTransaction(data, { place: { id: 'p9', name: 'Unbekannt' } }), null);
  assert.equal(merchantForTransaction(data, {}), null);
});

test('Modell nimmt placeIds am Haendler an und behaelt sie; 51 werden abgewiesen', async () => {
  const { createEmptyDesktopData, normalizeDesktopData } = await import('../core/model.mjs');
  const d = createEmptyDesktopData();
  d.catalog = { storeTypes: [], storeTypeDefaults: [], products: [], merchants: [{ id: 'm1', name: 'Lidl', aliases: [], placeIds: ['p1', 'p2'] }] };
  assert.deepEqual(normalizeDesktopData(d).catalog.merchants[0].placeIds, ['p1', 'p2']);
  d.catalog.merchants[0].placeIds = Array.from({ length: 51 }, (_, i) => 'p' + i);
  assert.throws(() => normalizeDesktopData(d));
  d.catalog.merchants[0].placeIds = [''];
  assert.throws(() => normalizeDesktopData(d));
});
