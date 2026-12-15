// Background tracking endpoint for the free "Traccar Client" phone app.
// In the Traccar Client app set:  Server URL = https://YOUR-SITE.vercel.app/api/traccar
//                                 Device identifier = the driver's TrackerID from the Drivers sheet
// It accepts the OsmAnd-style query/form parameters AND the JSON format used by newer app versions.
const { callGas } = require('./_gas');

function parseTs(v) {
  if (v === undefined || v === null || v === '') return Date.now();
  if (/^\d+(\.\d+)?$/.test(String(v))) { const n = Number(v); return n < 1e12 ? Math.round(n * 1000) : n; }
  const d = Date.parse(v);
  return isNaN(d) ? Date.now() : d;
}

function extract(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try { b = JSON.parse(b); } catch (e) { b = Object.fromEntries(new URLSearchParams(b)); }
  }
  b = b || {};
  const q = req.query || {};
  const out = [];
  let id;

  const one = loc => {
    if (!loc) return;
    const c = loc.coords || loc;
    const lat = Number(c.latitude !== undefined ? c.latitude : c.lat);
    const lng = Number(c.longitude !== undefined ? c.longitude : (c.lon !== undefined ? c.lon : c.lng));
    if (!isFinite(lat) || !isFinite(lng)) return;
    out.push({ ms: parseTs(loc.timestamp !== undefined ? loc.timestamp : c.timestamp), lat: lat, lng: lng, acc: Number(c.accuracy) || 0 });
  };

  if (b.location) {                       // JSON format: {device_id, location:{timestamp, coords:{...}}}
    id = b.device_id || b.id;
    (Array.isArray(b.location) ? b.location : [b.location]).forEach(one);
  } else {                                // OsmAnd format: ?id=..&lat=..&lon=..&timestamp=..&accuracy=..
    const s = Object.assign({}, q, b);
    id = s.id || s.deviceid || s.device_id;
    one({ timestamp: s.timestamp, lat: s.lat, lon: s.lon, accuracy: s.accuracy });
  }
  return { id: id, pts: out };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { id, pts } = extract(req);
    if (!id || !pts.length) return res.status(400).send('missing id or position');
    const out = await callGas({ action: 'track', trackerId: String(id), pts: pts });
    if (!out.ok) return res.status(out.error === 'Unknown tracker id' ? 404 : 500).send(out.error || 'error');
    return res.status(200).send('OK');       // 200 = the phone app marks the point as delivered
  } catch (e) {
    return res.status(500).send('error');
  }
};
