import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require=createRequire(import.meta.url);
const Tags=require('../../src/js/tags.js');
globalThis.Money=require('../../src/js/money.js');
const Exporter=require('../../src/js/exporter.js');

test('normalize trennt, trimmt, entfernt Leere und Dubletten (erste Schreibweise gewinnt)',()=>{
  assert.deepEqual(Tags.normalize(' Boot, boot ,Urlaub 2026,,'),['Boot','Urlaub 2026']);
  assert.deepEqual(Tags.normalize(['Boot',' boot','Äpfel','äpfel']),['Boot','Äpfel']);
  assert.deepEqual(Tags.normalize(''),[]);
  assert.deepEqual(Tags.normalize(null),[]);
});

test('normalize begrenzt auf 12 Einträge und 40 Zeichen',()=>{
  assert.equal(Tags.normalize(Array.from({length:15},(_,i)=>'t'+i).join(',')).length,12);
  assert.deepEqual(Tags.normalize('x'.repeat(41)+',ok'),['ok']);
  assert.equal(Tags.normalize('x'.repeat(40)).length,1);
});

test('recent: häufigste zuerst, höchstens 8',()=>{
  const tx=[{tags:['a','b']},{tags:['B']},{tags:['c']},{},...Array.from({length:10},(_,i)=>({tags:['z'+i]}))];
  const r=Tags.recent(tx);
  assert.equal(r.length,8);assert.equal(r[0],'b');
});

test('CSV hat Spalte Schlagworte, Einträge durch ", " getrennt',()=>{
  const csv=Exporter.toCSV([{date:'2026-03-01',type:'expense',categoryId:'c',accountId:'a',amountCents:500,note:'n',tags:['Boot','Urlaub 2026']},
    {date:'2026-03-02',type:'expense',categoryId:'c',accountId:'a',amountCents:100}],[{id:'c',name:'Kat'}],[{id:'a',name:'Konto'}],'a');
  const lines=csv.replace('﻿','').split('\r\n');
  assert.equal(lines[0],'Datum;Typ;Kategorie;Konto;Betrag;Notiz;Schlagworte');
  assert.ok(lines[1].endsWith(';n;Boot, Urlaub 2026'));
  assert.ok(lines[2].endsWith(';;'));
});

test('tags.js ist im Service-Worker-Cache und in index.html vor app.js',()=>{
  assert.match(readFileSync(new URL('../../src/service-worker.js',import.meta.url),'utf8'),/'\.\/js\/tags\.js'/);
  const html=readFileSync(new URL('../../src/index.html',import.meta.url),'utf8');
  assert.ok(html.indexOf('js/tags.js')>0&&html.indexOf('js/tags.js')<html.indexOf('js/app.js'));
});
