// Schutz der Kette "Swift-Host -> Web-Oberflaeche" fuer native Ereignisse (Belege).
//
// Hintergrund (docs/receipts/UEBERGABE-2026-12-12.md): Belege kamen nie in der
// Oberflaeche an, obwohl alle Tests gruen waren. Zwei Ursachen:
//  1. Der Swift-Host uebergab callAsyncJavaScript den nackten Ausdruck
//     "window.cashCountNativeEvents.emit". WebKit fuehrt den Text als Funktions-
//     RUMPF aus; ein Member-Ausdruck ruft nichts auf.
//  2. Die Mac-Oberflaeche haengte den Hoerer an document statt an window. Ein auf
//     window ausgeloestes Ereignis erreicht document nie.
// Dieser Test bildet die echte Kette nach: Swift-Quelltext -> Rumpf -> Bootstrap-JS
// im vm-Kontext -> window-Ereignis -> native-events.mjs. Er prueft den Quelltext
// der Swift-Dateien, weil kein Swift-Build in diesem Testlauf laeuft.
// Ohne jsdom, ohne neue Abhaengigkeiten.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindNativeEvents, onNativeEvent, takeNativeEvents } from '../ui/native-events.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, '..');
const repo = path.resolve(desktop, '..');
const read = file => fs.readFileSync(file, 'utf8');

const HOST = path.join(desktop, 'native/Host.swift');
const IOS = path.join(repo, 'ios/Sources/CashCountiOS/WebHostViewController.swift');
const BOOTSTRAP = path.join(desktop, 'native/BridgeBootstrap.swift');
const MAIN = path.join(desktop, 'ui/main.mjs');

// Alle Rumpf-Zeichenketten aus callAsyncJavaScript("...", ...)
function bodies(source) {
  const result = [];
  // Erstes Argument: entweder ein String-Literal oder eine Konstante
  // (Self.name / Typ.name), die als `static let name = "..."` in derselben
  // Datei steht. Eine nicht aufloesbare Konstante laesst den Test scheitern.
  const re = /callAsyncJavaScript\(\s*(?:"((?:[^"\\]|\\.)*)"|(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*,)/g;
  let m;
  while ((m = re.exec(source))) {
    if (m[1] !== undefined) { result.push(m[1]); continue; }
    const constant = source.match(new RegExp(`static\\s+let\\s+${m[2]}\\s*(?::\\s*String\\s*)?=\\s*"((?:[^"\\\\]|\\\\.)*)"`));
    assert.ok(constant, `Rumpf-Konstante ${m[2]} nicht als static let gefunden`);
    result.push(constant[1]);
  }
  return result;
}

// Swift-Rumpf der Emit-Aufrufe (nur die, die cashCountNativeEvents ansprechen)
function emitBodies(source) {
  return bodies(source).filter(b => b.includes('cashCountNativeEvents'));
}

// JS-Text zwischen den """ der Bootstrap-Datei. Die Nonce-Interpolation wird ersetzt.
function bootstrapSource() {
  const text = read(BOOTSTRAP);
  const m = text.match(/"""\n([\s\S]*?)\n\s*"""/);
  assert.ok(m, 'Bootstrap-JS zwischen """ nicht gefunden');
  return m[1].replace(/\\\(nonce\)/g, 'test-nonce');
}

// Ein Browser-Kontext: window und document sind GETRENNTE EventTargets.
function makeBrowser() {
  const window = new EventTarget();
  const document = new EventTarget();
  window.document = document;
  window.window = window;
  window.webkit = { messageHandlers: { cashCountBridge: { postMessage() {} } } };
  const context = vm.createContext({
    window, document, EventTarget, CustomEvent, Event, Promise, Map, Object, Error,
    crypto: { randomUUID: () => 'uuid-1' },
  });
  vm.runInContext(bootstrapSource(), context);
  return { window, document, context };
}

// Wie WebKit: Rumpf als Koerper einer async-Funktion, Schluessel der arguments als Parameter.
function callAsyncJavaScript(context, body, args) {
  const names = Object.keys(args);
  const fn = vm.runInContext(`(async function(${names.join(', ')}){${body}\n})`, context);
  return fn(...names.map(n => args[n]));
}

function listen(target, type) {
  const seen = [];
  target.addEventListener(type, e => seen.push(e));
  return seen;
}

test('Host.swift und iOS: jeder callAsyncJavaScript-Rumpf ist ein Aufruf-Ausdruck', () => {
  for (const file of [HOST, IOS]) {
    const found = bodies(read(file));
    assert.ok(found.length > 0, `${file}: kein callAsyncJavaScript gefunden`);
    for (const body of found) {
      const b = body.trim();
      assert.ok(b.includes('(') && b.endsWith(')'),
        `${path.basename(file)}: Rumpf "${b}" ist kein Aufruf (nackter Member-Ausdruck laeuft nicht)`);
    }
  }
});

test('Host.swift und iOS rufen emit(name, detail) mit Argumenten name/detail', () => {
  for (const file of [HOST, IOS]) {
    const source = read(file);
    const found = emitBodies(source);
    assert.ok(found.length > 0, `${path.basename(file)}: kein Emit-Aufruf`);
    for (const body of found) {
      assert.equal(body.trim(), 'window.cashCountNativeEvents.emit(name, detail)');
    }
    assert.match(source, /arguments:\s*\["name":/);
    assert.match(source, /"detail":/);
  }
});

test('Mac: Rumpf aus Host.swift loest cashcount:receipt auf window aus, nicht auf document', async () => {
  const { window, document, context } = makeBrowser();
  const onWindow = listen(window, 'cashcount:receipt');
  const onDocument = listen(document, 'cashcount:receipt');
  const detail = { store: 'Lidl', imageRef: 'x.jpg' };
  for (const body of emitBodies(read(HOST)).filter(b => true)) {
    onWindow.length = 0;
    // Nur den Beleg-Rumpf pruefen: der Rumpf ist fuer alle Namen identisch.
    await callAsyncJavaScript(context, body, { name: 'receipt', detail });
    assert.equal(onWindow.length, 1, `Rumpf "${body}" hat window nicht erreicht`);
    assert.equal(onWindow[0].type, 'cashcount:receipt');
    assert.deepEqual({ ...onWindow[0].detail }, detail);
  }
  // Ausbreitungsregel: ein auf window ausgeloestes Ereignis erreicht document nicht.
  assert.equal(onDocument.length, 0);
});

test('Mac: bindNativeEvents(window) reicht den Beleg an onNativeEvent', async () => {
  const { window, context } = makeBrowser();
  const unbind = bindNativeEvents(window);
  const received = [];
  const off = onNativeEvent('receipt', d => received.push(d));
  try {
    await callAsyncJavaScript(context, emitBodies(read(HOST))[0], {
      name: 'receipt', detail: { store: 'Lidl', imageRef: 'x.jpg' },
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].store, 'Lidl');
    assert.equal(received[0].imageRef, 'x.jpg');
  } finally {
    off();
    unbind();
    takeNativeEvents('receipt');
  }
});

test('bindNativeEvents() ohne Argument bindet an globalThis (= window im Browser)', async () => {
  const { window, context } = makeBrowser();
  // Im Browser ist globalThis === window. Hier wird globalThis voruebergehend darauf geleitet.
  const saved = ['addEventListener', 'removeEventListener', 'dispatchEvent']
    .map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) {
    Object.defineProperty(globalThis, k, {
      configurable: true, writable: true, value: window[k].bind(window),
    });
  }
  const received = [];
  let unbind = () => {};
  const off = onNativeEvent('receipt', d => received.push(d));
  try {
    unbind = bindNativeEvents();
    await callAsyncJavaScript(context, emitBodies(read(HOST))[0], {
      name: 'receipt', detail: { store: 'Rewe' },
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].store, 'Rewe');
  } finally {
    off();
    unbind();
    takeNativeEvents('receipt');
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k];
    }
  }
});

test('Mac: bindNativeEvents(document) wuerde den Beleg verfehlen (Dokumentation der Regel)', async () => {
  const { document, context } = makeBrowser();
  const unbind = bindNativeEvents(document);
  const received = [];
  const off = onNativeEvent('receipt', d => received.push(d));
  try {
    await callAsyncJavaScript(context, emitBodies(read(HOST))[0], { name: 'receipt', detail: { a: 1 } });
    assert.equal(received.length, 0);
  } finally {
    off();
    unbind();
    takeNativeEvents('receipt');
  }
});

test('main.mjs ruft bindNativeEvents() ohne Argument', () => {
  const source = read(MAIN);
  assert.match(source, /bindNativeEvents\(\)/);
  assert.doesNotMatch(source, /bindNativeEvents\(\s*root\s*\)/);
  assert.doesNotMatch(source, /bindNativeEvents\(\s*document\s*\)/);
});

test('iOS: Rumpf aus WebHostViewController.swift loest cashcount:receiptPending auf window aus', async () => {
  const { window, document, context } = makeBrowser();
  const onWindow = listen(window, 'cashcount:receiptPending');
  const onDocument = listen(document, 'cashcount:receiptPending');
  const bodiesIos = emitBodies(read(IOS));
  assert.ok(bodiesIos.length > 0);
  const detail = { pending: 2 };
  await callAsyncJavaScript(context, bodiesIos[0], { name: 'receiptPending', detail });
  assert.equal(onWindow.length, 1);
  assert.equal(onWindow[0].type, 'cashcount:receiptPending');
  assert.deepEqual({ ...onWindow[0].detail }, detail);
  assert.equal(onDocument.length, 0);
});

test('PWA und iOS-Bridge: gleiche emit-Definition, PWA hoert an window', () => {
  // Die iOS-Huelle benutzt dasselbe BridgeBootstrap.swift (ios/project.yml, IOSBridge.swift).
  assert.match(read(path.join(repo, 'ios/Sources/CashCountiOS/IOSBridge.swift')), /BridgeBootstrap\.script/);
  assert.match(read(path.join(repo, 'src/js/app.js')),
    /window\.addEventListener\(\s*'cashcount:receiptPending'/);
});
