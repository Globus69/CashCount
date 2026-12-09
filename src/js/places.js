// Ortslernen ausschließlich aus gespeicherten Ausgaben; keine Karten-API.
const Places = (() => {
  const RADIUS_METERS = 50;
  const MAX_ACCURACY_METERS = 75;
  function validPosition(position) {
    const c = position && (position.coords || position);
    return !!c && Number.isFinite(c.latitude) && Math.abs(c.latitude) <= 90 &&
      Number.isFinite(c.longitude) && Math.abs(c.longitude) <= 180 &&
      Number.isFinite(c.accuracy ?? c.accuracyMeters) && (c.accuracy ?? c.accuracyMeters) >= 0;
  }
  function distanceMeters(a,b) {
    const rad = value => value * Math.PI / 180;
    const lat = rad(b.latitude-a.latitude), lon = rad(b.longitude-a.longitude);
    const h = Math.sin(lat/2)**2 + Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(lon/2)**2;
    return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1,h)));
  }
  function nearby(position, transactions, { radiusMeters = RADIUS_METERS } = {}) {
    if (!validPosition(position)) return { matches:[], precise:false, ambiguous:false };
    const coords = position.coords || position;
    const accuracy = coords.accuracy ?? coords.accuracyMeters;
    if (accuracy > MAX_ACCURACY_METERS) return { matches:[], precise:false, ambiguous:false };
    const latest = new Map();
    transactions.forEach((tx,index) => {
      if (tx.type !== 'expense' || !validPosition(tx.place) || tx.place.accuracyMeters > MAX_ACCURACY_METERS || !tx.place.id || !tx.place.name) return;
      const old = latest.get(tx.place.id);
      const order = tx.createdAt || tx.date || '';
      if (!old || order > old.order || (order === old.order && index > old.index)) latest.set(tx.place.id,{tx,order,index});
    });
    const matches = [...latest.values()].map(({tx})=>({transaction:tx,place:tx.place,distanceMeters:distanceMeters(coords,tx.place)}))
      .filter(match=>match.distanceMeters<=radiusMeters).sort((a,b)=>a.distanceMeters-b.distanceMeters);
    const ambiguous = matches.length > 1 && matches[1].distanceMeters-matches[0].distanceMeters < Math.max(10,accuracy);
    return { matches, precise:true, ambiguous };
  }
  function presetFor(match, categories, accounts, today) {
    const tx = match && match.transaction;
    if (!tx || tx.type !== 'expense') return null;
    if (!Number.isSafeInteger(tx.amountCents) || tx.amountCents <= 0) return null;
    const category = categories.find(c=>c.id===tx.categoryId && !c.archived && (c.type==='expense'||c.type==='both'));
    if (!category || categories.some(c=>c.parentId===category.id && !c.archived)) return null;
    if (!accounts.some(a=>a.id===tx.accountId && !a.archived)) return null;
    return { type:'expense', categoryId:tx.categoryId, accountId:tx.accountId,
      date:today, note:typeof tx.note==='string'?tx.note:'', placeId:tx.place.id, placeName:tx.place.name };
  }
  function placeFor(position, name, match, newId) {
    const clean = typeof name==='string' ? name.trim().slice(0,120) : '';
    if (!validPosition(position)) return clean ? {id:newId,name:clean} : null;
    const coords = position.coords || position;
    const reuse = match && (!clean || clean===match.place.name);
    return {id:reuse?match.place.id:newId,name:clean||(reuse?match.place.name:'Gespeicherter Standort'),
      latitude:coords.latitude,longitude:coords.longitude,accuracyMeters:coords.accuracy??coords.accuracyMeters};
  }
  function requestPosition(geolocation) {
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') return Promise.reject(new Error('Standort ist auf diesem Gerät nicht verfügbar.'));
    return new Promise((resolve,reject)=>geolocation.getCurrentPosition(position=>validPosition(position)?resolve(position):reject(new Error('Kein gültiger Standort empfangen.')),
      error=>reject(new Error(error?.code===1?'Standortfreigabe abgelehnt. Ort kann manuell eingetragen werden.':'Standort nicht verfügbar. Ort kann manuell eingetragen werden.')),
      {enableHighAccuracy:true,timeout:8000,maximumAge:30000}));
  }
  return { RADIUS_METERS, MAX_ACCURACY_METERS, validPosition, distanceMeters, nearby, presetFor, placeFor, requestPosition };
})();
if (typeof module !== 'undefined') module.exports = Places;
