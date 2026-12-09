import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { enrichTransactions, collectAnnotationSuggestions } from '../core/expenses.mjs';
import { summarizeAnnotationBreakdowns } from '../core/analytics.mjs';
const Places=createRequire(import.meta.url)('../../src/js/places.js');
const categories=[{id:'food',name:'Lebensmittel',type:'expense'},{id:'coffee',name:'Kaffee',type:'expense'}];
const accounts=[{id:'bank',name:'Testkonto',startBalanceCents:10000}];
const position={coords:{latitude:0,longitude:0,accuracy:5}};
const purchase=(id,categoryId,createdAt,place={id:'bakery',name:'Test Bäckerei',latitude:0,longitude:0,accuracyMeters:5})=>
  ({id,date:'2026-03-10',type:'expense',amountCents:500,accountId:'bank',categoryId,createdAt,note:'Letzte Notiz prüfen',place});

test('same place uses the last purchase, fills note/category/account and today, and never presets an amount',()=>{
  const records=[purchase('first','food','2026-03-10T09:00:00Z'),purchase('last','coffee','2026-03-10T10:00:00Z')];
  const result=Places.nearby(position,records);assert.equal(result.matches.length,1);assert.equal(result.ambiguous,false);
  const preset=Places.presetFor(result.matches[0],categories,accounts,'2026-03-11');
  assert.deepEqual(preset,{type:'expense',categoryId:'coffee',accountId:'bank',date:'2026-03-11',note:'Letzte Notiz prüfen',placeId:'bakery',placeName:'Test Bäckerei'});
  assert.equal('amountCents' in preset,false);assert.equal('amount' in preset,false);
});

test('nearby shops stay separate; ambiguous or inaccurate positions do not silently select one',()=>{
  const records=[purchase('a','food','2026-03-10T09:00:00Z'),purchase('b','coffee','2026-03-10T10:00:00Z',{id:'cafe',name:'Test Café',latitude:0,longitude:0.00005,accuracyMeters:5})];
  const ambiguous=Places.nearby(position,records);assert.equal(ambiguous.matches.length,2);assert.equal(ambiguous.ambiguous,true);
  assert.equal(Places.nearby({coords:{...position.coords,accuracy:200}},records).precise,false);
  assert.deepEqual(Places.nearby({coords:{latitude:1,longitude:1,accuracy:5}},records).matches,[]);
  assert.ok(Places.distanceMeters({latitude:0,longitude:0},{latitude:0,longitude:0.001})>100);
  assert.equal(Places.distanceMeters(position.coords,position.coords),0);
});

test('archived/missing categories and accounts cannot be applied as a remembered preset',()=>{
  const match=Places.nearby(position,[purchase('a','food','2026-03-10')]).matches[0];
  assert.equal(Places.presetFor(match,[{...categories[0],archived:true}],accounts,'2026-03-11'),null);
  assert.equal(Places.presetFor(match,categories,[{...accounts[0],archived:true}],'2026-03-11'),null);
  assert.equal(Places.presetFor(match,[...categories,{id:'child',name:'Kind',type:'expense',parentId:'food'}],accounts,'2026-03-11'),null);
});

test('place saving reuses the known identity, supports manual names, and never requires GPS for a booking',()=>{
  const match=Places.nearby(position,[purchase('a','food','2026-03-10')]).matches[0];
  assert.equal(Places.placeFor(position,'Test Bäckerei',match,'new').id,'bakery');
  assert.equal(Places.placeFor(position,'Anderer Laden',match,'new').id,'new');
  assert.deepEqual(Places.placeFor(null,'Manueller Ort',null,'manual'),{id:'manual',name:'Manueller Ort'});
  assert.equal(Places.placeFor(null,'',null,'new'),null);
});

test('geolocation requests are one-shot and denial/unavailability are recoverable without coordinates',async()=>{
  await assert.rejects(Places.requestPosition(null),/nicht verfügbar/);
  await assert.rejects(Places.requestPosition({getCurrentPosition:(ok,fail)=>fail({code:1})}),/abgelehnt/);
  let options;const result=await Places.requestPosition({getCurrentPosition:(ok,fail,value)=>{options=value;ok(position);}});
  assert.deepEqual(result,position);assert.equal(options.enableHighAccuracy,true);assert.equal(options.timeout,8000);
});

test('iOS place metadata survives desktop normalization and appears in expense filters, suggestions and analytics',()=>{
  const root=createEmptyDesktopData();root.ledger.accounts=accounts;root.ledger.categories=categories;root.ledger.transactions=[purchase('a','food','2026-03-10')];
  const normalized=normalizeDesktopData(root);assert.deepEqual(normalized.ledger.transactions[0].place,root.ledger.transactions[0].place);
  const item=enrichTransactions(normalized)[0];assert.equal(item.annotation.location,'Test Bäckerei');assert.equal(item.isUnclassified,false);
  assert.deepEqual(collectAnnotationSuggestions(normalized).locations,['Test Bäckerei']);
  assert.equal(summarizeAnnotationBreakdowns(normalized,{month:'2026-03'}).topLocations[0].label,'Test Bäckerei');
  normalized.annotations=[{transactionId:'a',merchant:'Manuell geändert',location:'Eigener Ort',tags:[]}];
  assert.equal(enrichTransactions(normalized)[0].annotation.location,'Eigener Ort');
});
