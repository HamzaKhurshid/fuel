importScripts('reader.js');
onmessage = e => {
  let result = null;
  try { result = FuelReader[e.data.kind === 'pump' ? 'readPump' : 'readTrip'](e.data.img); } catch (err) { /* fall back to typing */ }
  postMessage({ id: e.data.id, result });
};
