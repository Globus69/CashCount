import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { COICOP_DIVISIONS, isCoicopCode, coicopName, purposeOf } from '../core/coicop.mjs';
const Coicop=createRequire(import.meta.url)('../../src/js/coicop.js');
const cats=[{id:'p',coicop:'01'},{id:'k',parentId:'p'}];

test('DIVISIONS hat 13 Einträge, Codes "01".."13" in Reihenfolge',()=>{
  assert.equal(Coicop.DIVISIONS.length,13);
  assert.deepEqual(Coicop.DIVISIONS.map(d=>d.code),Array.from({length:13},(_,i)=>String(i+1).padStart(2,'0')));
  assert.equal(Coicop.nameOf('13'),'Körperpflege & Sonstiges');assert.equal(Coicop.nameOf('99'),null);
});
test('isCode akzeptiert nur zweistellige Codes 01-13',()=>{
  assert.equal(Coicop.isCode('09'),true);
  for(const v of ['9','14','00',9,null,undefined])assert.equal(Coicop.isCode(v),false);
});
test('purposeOf erbt vom Elternteil',()=>assert.equal(Coicop.purposeOf('k',cats),'01'));
test('purposeOf: eigene Angabe schlägt Elternteil',()=>{
  const c=[{id:'p',coicop:'01'},{id:'k',parentId:'p',coicop:'03'}];
  assert.equal(Coicop.purposeOf('k',c),'03');
});
test('purposeOf ohne Angabe und unbekannte ID gibt null',()=>{
  assert.equal(Coicop.purposeOf('x',cats),null);
  assert.equal(Coicop.purposeOf('k',[{id:'p'},{id:'k',parentId:'p'}]),null);
  assert.equal(Coicop.purposeOf('a',[{id:'a',parentId:'b'},{id:'b',parentId:'a'}]),null);
});
test('Mac-Kopie gleich iPhone-Tabelle',()=>{
  assert.deepEqual(COICOP_DIVISIONS,Coicop.DIVISIONS);
  assert.equal(isCoicopCode('09'),Coicop.isCode('09'));assert.equal(isCoicopCode('9'),Coicop.isCode('9'));
  assert.equal(coicopName('07'),Coicop.nameOf('07'));
  const cases=[[ 'k',cats],['x',cats],['k',[{id:'p',coicop:'01'},{id:'k',parentId:'p',coicop:'03'}]],['k',[{id:'p'},{id:'k',parentId:'p'}]]];
  for(const [id,c] of cases)assert.equal(purposeOf(id,c),Coicop.purposeOf(id,c));
});
