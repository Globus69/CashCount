import test from 'node:test';
import assert from 'node:assert/strict';
import { mount } from '../ui/entries-ui.mjs';
import { NEW_CATEGORY } from '../ui/category-picker.mjs';
import { mount as mountSettings } from '../ui/settings-ui.mjs';
import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { accountBalanceAt } from '../core/accounts.mjs';
import { TestNode, button, field, find, makeDocument, settle } from './acceptance/test-dom.mjs';

function fixture() {
  const root=createEmptyDesktopData();
  root.ledger.accounts=[{id:'bank',name:'Test Bank',startBalanceCents:10000},{id:'cash',name:'Test Bar',startBalanceCents:0}];
  root.ledger.categories=[{id:'expense',name:'Test Ausgabe',type:'expense'},{id:'income',name:'Test Einnahme',type:'income'}];
  let state=normalizeDesktopData(root); let fail=false; let writes=0;
  const listeners=new Set(); const notices=[];
  const previous=globalThis.document; globalThis.document=makeDocument().document;
  const container=new TestNode();
  const ctx={getData:()=>structuredClone(state),today:()=>'2026-03-10',notify:(...args)=>notices.push(args),
    updateData:async next=>{writes++;if(fail)throw new Error('Test: Speichern fehlgeschlagen');state=normalizeDesktopData(next);for(const cb of listeners)cb();return structuredClone(state);},
    subscribe:cb=>{listeners.add(cb);return()=>listeners.delete(cb);},nativeRequest:async()=>({additionalAccounts:[]})};
  return {container,ctx,notices,get state(){return state;},get writes(){return writes;},set fail(value){fail=value;},
    external:change=>{change(state);for(const cb of listeners)cb();},close:()=>{globalThis.document=previous;}};
}
async function set(root,label,value,event='input'){const node=field(root,label);assert.ok(node,label);node.value=value;await node.fire(event);}

test('capture saves an expense with metadata in one write and clears amount only after success',async()=>{
  const f=fixture();try{
    const cleanup=mount(f.container,f.ctx);
    assert.match(f.container.textContent,/Buchung erfassen/);assert.equal(f.writes,0);
    await set(f.container,'Betrag in Euro','12,34');await set(f.container,'Kategorie','expense','change');
    await set(f.container,'Geschäft (optional)','Testmarkt');await set(f.container,'Tags (kommagetrennt)','"Obst, Gemüse"');
    await find(f.container,'form',()=>true).fire('submit');
    assert.equal(f.writes,1);assert.equal(f.state.ledger.transactions[0].amountCents,1234);
    assert.equal(f.state.annotations[0].merchant,'Testmarkt');assert.deepEqual(f.state.annotations[0].tags,['Obst, Gemüse']);
    assert.equal(field(f.container,'Betrag in Euro').value,'');assert.match(f.container.textContent,/87,66 €/);
    cleanup();
  }finally{f.close();}
});

test('capture retains correctable draft through save failure and external updates',async()=>{
  const f=fixture();try{
    const cleanup=mount(f.container,f.ctx);
    await set(f.container,'Betrag in Euro','20,50');await set(f.container,'Kategorie','expense','change');
    await set(f.container,'Notiz (optional)','Entwurf');
    f.external(state=>{state.ledger.accounts[1].startBalanceCents=100;});
    assert.equal(field(f.container,'Betrag in Euro').value,'20,50');
    f.fail=true;await find(f.container,'form',()=>true).fire('submit');
    assert.equal(f.state.ledger.transactions.length,0);assert.equal(field(f.container,'Notiz (optional)').value,'Entwurf');
    assert.match(f.container.textContent,/Speichern fehlgeschlagen/);
    f.fail=false;await find(f.container,'form',()=>true).fire('submit');assert.equal(f.state.ledger.transactions.length,1);
    cleanup();
  }finally{f.close();}
});

test('capture supports income, transfers and explicit category creation',async()=>{
  const f=fixture();try{
    const cleanup=mount(f.container,f.ctx);
    await set(f.container,'Buchungsart','income','change');
    const categorySelect=field(f.container,'Kategorie');
    categorySelect.value=NEW_CATEGORY;await categorySelect.fire('change');
    await set(f.container,'Name der neuen Kategorie','Test Bonus');await button(f.container,'Kategorie anlegen').fire('click');
    assert.equal(field(f.container,'Kategorie').value,f.state.ledger.categories.at(-1).id);
    await set(f.container,'Betrag in Euro','50');await find(f.container,'form',()=>true).fire('submit');
    assert.equal(f.state.ledger.transactions[0].type,'income');
    await set(f.container,'Buchungsart','transfer','change');await set(f.container,'Betrag in Euro','10');await set(f.container,'Auf Konto','cash','change');
    await find(f.container,'form',()=>true).fire('submit');
    assert.equal(f.state.ledger.transfers.length,1);assert.equal(f.state.ledger.transactions.length,1);
    assert.equal(accountBalanceAt(f.state,'bank','2026-03-10'),14000);assert.equal(accountBalanceAt(f.state,'cash','2026-03-10'),1000);
    cleanup();
  }finally{f.close();}
});

test('calibration has a review step, preserves bookings, survives failed saves and applies only on confirmation',async()=>{
  const f=fixture();try{
    f.external(state=>{state.ledger.transactions.push({id:'earlier',date:'2026-03-01',type:'expense',amountCents:1000,accountId:'bank',categoryId:'expense'});});
    const original=structuredClone(f.state.ledger.transactions);
    const cleanup=mountSettings(f.container,f.ctx);await settle();
    await set(f.container,'Kontostand am Startdatum in Euro','250');
    await button(f.container,'Kalibrierung prüfen').fire('click');
    assert.equal(f.writes,0);assert.match(f.container.textContent,/Bisher zu Tagesbeginn: 90,00 €/);
    f.fail=true;await button(f.container,'Kalibrierung speichern').fire('click');
    assert.equal(f.state.budget.calibrations,undefined);assert.equal(field(f.container,'Kontostand am Startdatum in Euro').value,'250');
    f.fail=false;await button(f.container,'Kalibrierung speichern').fire('click');
    assert.equal(accountBalanceAt(f.state,'bank','2026-03-10',{beginning:true}),25000);
    assert.deepEqual(f.state.ledger.transactions,original);assert.equal(f.state.budget.calibrations[0].date,'2026-03-10');
    cleanup();
  }finally{f.close();}
});

test('calibration rejects a stale preview and invalid dates, and cancellation never writes',async()=>{
  const f=fixture();try{
    const cleanup=mountSettings(f.container,f.ctx);await settle();
    await set(f.container,'Kontostand am Startdatum in Euro','0');await button(f.container,'Kalibrierung prüfen').fire('click');
    await button(f.container,'Kalibrierung abbrechen').fire('click');assert.equal(f.writes,0);
    await button(f.container,'Kalibrierung prüfen').fire('click');f.external(state=>{state.ledger.accounts[0].startBalanceCents++;});
    await button(f.container,'Kalibrierung speichern').fire('click');assert.equal(f.writes,0);assert.match(f.container.textContent,/erneut prüfen/);
    await set(f.container,'Startdatum / Stichtag','2026-03-11');await button(f.container,'Kalibrierung prüfen').fire('click');
    assert.equal(button(f.container,'Kalibrierung speichern'),undefined);assert.equal(f.writes,0);
    cleanup();
  }finally{f.close();}
});
