// Isolated browser globals and transactional IndexedDB mock; no profile/network.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

export const plain = value => JSON.parse(JSON.stringify(value));
export function mobileRuntime(fetchImpl = async () => { throw new Error('Unexpected network'); }) {
  const stores = new Map(); const local = new Map(); let failWrite = null;
  const db = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore(name) { stores.set(name,new Map()); return { createIndex() {} }; },
    close() {},
    transaction(names, mode) {
      const selected = typeof names === 'string' ? [names] : names;
      const before = new Map(selected.map(name=>[name,structuredClone(stores.get(name))]));
      let aborted=false;
      const tx = {error:null, abort(){if(aborted)return;aborted=true;for(const [name,value] of before)stores.set(name,value);queueMicrotask(()=>tx.onabort?.());},
        objectStore(name){return {
          get:key=>request(()=>stores.get(name).get(key)),
          getAll:()=>request(()=>[...stores.get(name).values()]),
          clear:()=>request(()=>stores.get(name).clear()),
          delete:key=>request(()=>stores.get(name).delete(key)),
          put:(value,key)=>request(()=>{
            if(failWrite?.(name,value)){failWrite=null;throw new Error('Synthetic IndexedDB failure');}
            const id=key??value.id;if(id==null)throw new Error('Missing key');stores.get(name).set(id,structuredClone(value));return id;
          }),
        };}};
      function request(action){const req={};queueMicrotask(()=>{if(aborted)return;try{req.result=structuredClone(action());req.onsuccess?.();}catch(error){req.error=tx.error=error;req.onerror?.();tx.abort();}});return req;}
      setImmediate(()=>{if(!aborted)tx.oncomplete?.();});
      return tx;
    },
  };
  const storage={getItem:key=>local.get(key)??null,setItem:(key,value)=>local.set(key,String(value)),removeItem:key=>local.delete(key)};
  let confirms=[]; const statuses=[];
  const context=vm.createContext({module:{exports:{}},crypto:webcrypto,Date,TextEncoder,TextDecoder,Uint8Array,btoa,atob,structuredClone,
    indexedDB:{open(){const req={};queueMicrotask(()=>{req.result=db;if(!stores.size)req.onupgradeneeded?.();req.onsuccess?.();});return req;}},
    localStorage:storage,window:{confirm:()=>confirms.shift()??false},fetch:(...args)=>fetchImpl(...args),console:{warn(){}},
    setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
  vm.runInContext(readFileSync(new URL('../../../src/js/db.js',import.meta.url),'utf8'),context);
  const DB=context.module.exports;
  context.DB=DB;context.module={exports:{}};
  vm.runInContext(readFileSync(new URL('../../../src/js/sync.js',import.meta.url),'utf8'),context);
  const Sync=context.module.exports;
  return {DB,Sync,storage,statuses,stores,failNextWrite:fn=>{failWrite=fn;},confirm:choices=>{confirms=[...choices];}};
}

export const seedConfig={app:{currency:'EUR',locale:'de-DE'},accounts:{list:[{name:'Default Testkonto',startEuro:0}],default:'Default Testkonto'},
  categoryTree:[{column:'Vorlage',items:[{name:'Vorlagenkategorie',children:[{name:'Unterkategorie'}]}]}],incomeCategories:[{name:'Vorlagengehalt'}]};

export function sharedGitHub() {
  const files=new Map();const writes=[];let serial=0;let duringPut=null;
  const sha=()=>String(++serial).padStart(40,'0');
  const api={files,writes,onPut:fn=>{duringPut=fn;},
    async readFile(file){return structuredClone(files.get(file)??{missing:true});},
    async writeFile(file,content,expectedSha){
      if((files.get(file)?.sha??null)!==expectedSha)throw Object.assign(new Error('CAS conflict'),{code:'GITHUB_CONFLICT'});
      const result={sha:sha(),content};files.set(file,result);writes.push(file);return {sha:result.sha};
    },
    async fetch(url,options={}){
      const file=decodeURIComponent(String(url).split('/contents/')[1]);
      if(options.method==='PUT'){
        const body=JSON.parse(options.body);const content=Buffer.from(body.content,'base64').toString('utf8');
        const result=await api.writeFile(file,content,body.sha??null);
        if(duringPut){const cb=duringPut;duringPut=null;await cb();}
        return {ok:true,status:200,json:async()=>({content:{sha:result.sha}})};
      }
      const value=files.get(file);
      return value?{ok:true,status:200,json:async()=>({sha:value.sha,content:Buffer.from(value.content).toString('base64')})}:{ok:false,status:404};
    },
  };return api;
}
