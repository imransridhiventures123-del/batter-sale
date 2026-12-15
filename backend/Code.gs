/**
 * BATTER ROUTE MONITOR - BACKEND (Google Sheet + Apps Script JSON API)
 * Paste into Extensions > Apps Script > Code.gs, run "setup" once, then Deploy as Web app.
 * The website (hosted on Vercel) talks to this API. Kilometres are calculated HERE (server side),
 * so they keep counting even when the phone is locked (using a background tracker app).
 */

const SCHEMA = {
  Drivers:   ['Name', 'PIN', 'Vehicle', 'Role', 'Active', 'TrackerID'],
  Settings:  ['Key', 'Value'],
  Trips:     ['TripID', 'Date', 'Driver', 'Vehicle', 'StartTime', 'EndTime', 'Status',
              'LoadedPkts', 'SoldPkts', 'SalesAmount', 'ReturnFresh', 'ReturnDamaged', 'Missing',
              'TotalKm', 'LastLat', 'LastLng', 'StartMs', 'LastPingMs', 'Notes',
              'AnchorLat', 'AnchorLng', 'AnchorMs', 'Glitch', 'LastLogMs'],
  Locations: ['TripID', 'Time', 'Driver', 'Lat', 'Lng', 'AccuracyM', 'SpeedKmh', 'SegmentKm', 'TotalKm', 'Source'],
  Sales:     ['SaleID', 'TripID', 'Time', 'Driver', 'Customer', 'Packets', 'Rate', 'Amount', 'Payment', 'Lat', 'Lng']
};
const TEXT_COLS = {
  Drivers: ['Name', 'PIN', 'Vehicle', 'TrackerID'],
  Trips: ['TripID', 'Date', 'StartTime', 'EndTime'],
  Locations: ['TripID', 'Time'],
  Sales: ['SaleID', 'TripID', 'Time']
};

// distance rules (tune here)
const ACC_MAX = 50;     // ignore GPS fixes less accurate than 50 m
const MIN_MOVE_M = 12;  // ignore jitter smaller than 12 m (parked vehicle drift)
const MAX_KMH = 140;    // ignore impossible jumps
const LOG_EVERY_MS = 60000; // when parked, store 1 point per minute

/* ============ ONE-TIME SETUP (safe to run again: it also upgrades old sheets) ============ */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SCHEMA).forEach(name => {
    const h = SCHEMA[name];
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold').setBackground('#e6f4ea');
    sh.setFrozenRows(1);
    (TEXT_COLS[name] || []).forEach(c => {
      sh.getRange(2, h.indexOf(c) + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
    });
  });
  const drivers = ss.getSheetByName('Drivers');
  if (drivers.getLastRow() === 1) {
    drivers.getRange(2, 1, 2, 6).setValues([
      ['Admin', '9999', '', 'admin', 'YES', ''],
      ['Ravi', '1111', 'TN-01-AB-1234', 'driver', 'YES', 'ravi-' + Utilities.getUuid().slice(0, 6)]
    ]);
  }
  const settings = ss.getSheetByName('Settings');
  const have = {};
  settings.getDataRange().getValues().forEach(r => have[r[0]] = true);
  if (!have['Company']) settings.appendRow(['Company', 'My Batter Company']);
  if (!have['DefaultRate']) settings.appendRow(['DefaultRate', 40]);
  if (!have['ApiSecret']) settings.appendRow(['ApiSecret', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8)]);
  const s1 = ss.getSheetByName('Sheet1');
  if (s1 && s1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s1);
  Logger.log('Setup done. Copy the ApiSecret value from the Settings sheet into Vercel as API_SECRET.');
}

/* ============ API ENTRY ============ */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function doGet() { return json_({ ok: true, data: 'Batter API is running' }); }

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);
    const secret = String(setting_('ApiSecret', ''));
    if (!secret || b.secret !== secret) throw new Error('Unauthorized');
    const fn = ROUTES[b.action];
    if (!fn) throw new Error('Unknown action');
    return json_({ ok: true, data: fn(b) });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

const ROUTES = {
  names:          b => getLoginNames(),
  login:          b => login(b.user),
  startTrip:      b => startTrip(b.user, b.loaded, b.vehicle),
  sync:           b => sync(b.user, b.tripId, b.pts),
  addSale:        b => addSale(b.user, b.tripId, b.sale),
  deleteSale:     b => deleteSale(b.user, b.saleId),
  endTrip:        b => endTrip(b.user, b.tripId, b.fresh, b.damaged, b.notes),
  adminDashboard: b => adminDashboard(b.user, b.from, b.to),
  adminRoute:     b => adminRoute(b.user, b.tripId),
  track:          b => track(b.trackerId, b.pts)      // background tracker app (via Vercel /api/traccar)
};

/* ============ helpers ============ */
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function tz_() { return Session.getScriptTimeZone() || 'Asia/Kolkata'; }
function fmt_(ms, pattern) { return Utilities.formatDate(new Date(ms), tz_(), pattern || 'yyyy-MM-dd HH:mm:ss'); }
function num_(v) { const n = Number(v); return isNaN(n) ? 0 : n; }
function str_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd HH:mm:ss');
  return v === null || v === undefined ? '' : String(v);
}
function lock_(fn) {
  const l = LockService.getScriptLock();
  l.waitLock(25000);
  try { return fn(); } finally { l.releaseLock(); }
}
function read_(name, tail) {
  const sh = ss_().getSheetByName(name);
  const h = SCHEMA[name];
  const last = sh.getLastRow();
  if (last < 2) return { sh: sh, h: h, rows: [] };
  const start = tail ? Math.max(2, last - tail + 1) : 2;
  const vals = sh.getRange(start, 1, last - start + 1, h.length).getValues();
  const rows = vals.map((r, i) => {
    const o = { _row: start + i };
    h.forEach((k, j) => o[k] = r[j]);
    return o;
  });
  return { sh: sh, h: h, rows: rows };
}
function update_(name, row, obj) {
  const sh = ss_().getSheetByName(name);
  const h = SCHEMA[name];
  const rg = sh.getRange(row, 1, 1, h.length);
  const v = rg.getValues()[0];
  Object.keys(obj).forEach(k => { const c = h.indexOf(k); if (c >= 0) v[c] = obj[k]; });
  rg.setValues([v]);
}
function append_(name, rows) {
  if (!rows.length) return;
  const sh = ss_().getSheetByName(name);
  const h = SCHEMA[name];
  const start = sh.getLastRow() + 1;
  (TEXT_COLS[name] || []).forEach(c => sh.getRange(start, h.indexOf(c) + 1, rows.length, 1).setNumberFormat('@'));
  sh.getRange(start, 1, rows.length, h.length).setValues(rows);
}
function setting_(key, def) {
  const r = read_('Settings').rows.filter(x => x.Key === key)[0];
  return r && r.Value !== '' ? r.Value : def;
}
function uid_(prefix) {
  return prefix + fmt_(Date.now(), 'yyMMddHHmmss') + Math.floor(Math.random() * 900 + 100);
}
function hav_(aLat, aLng, bLat, bLng) { // metres
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLa = r(bLat - aLat), dLo = r(bLng - aLng);
  const h = Math.sin(dLa / 2) * Math.sin(dLa / 2) + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(dLo / 2) * Math.sin(dLo / 2);
  return 2 * R * Math.asin(Math.sqrt(h));
}

function auth_(u) {
  if (!u || !u.name) throw new Error('Please login');
  const d = read_('Drivers').rows.filter(r =>
    str_(r.Name).toLowerCase() === String(u.name).toLowerCase() &&
    str_(r.PIN) === String(u.pin) && String(r.Active).toUpperCase() !== 'NO')[0];
  if (!d) throw new Error('Wrong name or PIN');
  return { name: str_(d.Name), vehicle: str_(d.Vehicle), role: String(d.Role || 'driver').toLowerCase(), trackerId: str_(d.TrackerID) };
}
function admin_(u) {
  const d = auth_(u);
  if (d.role !== 'admin') throw new Error('Admin only');
  return d;
}

function tripOut_(o) {
  return {
    id: str_(o.TripID), date: str_(o.Date), driver: str_(o.Driver), vehicle: str_(o.Vehicle),
    start: str_(o.StartTime), end: str_(o.EndTime), status: str_(o.Status),
    loaded: num_(o.LoadedPkts), sold: num_(o.SoldPkts), amount: num_(o.SalesAmount),
    fresh: num_(o.ReturnFresh), damaged: num_(o.ReturnDamaged), missing: num_(o.Missing),
    km: num_(o.TotalKm),
    lat: o.LastLat === '' ? null : num_(o.LastLat), lng: o.LastLng === '' ? null : num_(o.LastLng),
    startMs: num_(o.StartMs), pingMs: num_(o.LastPingMs), notes: str_(o.Notes)
  };
}
function findTrip_(tripId) {
  const t = read_('Trips').rows.filter(r => str_(r.TripID) === tripId)[0];
  if (!t) throw new Error('Trip not found');
  return t;
}
function salesOut_(r) {
  return { id: str_(r.SaleID), tripId: str_(r.TripID), time: str_(r.Time).slice(11, 16), customer: str_(r.Customer),
           packets: num_(r.Packets), rate: num_(r.Rate), amount: num_(r.Amount), payment: str_(r.Payment),
           lat: r.Lat === '' ? null : num_(r.Lat), lng: r.Lng === '' ? null : num_(r.Lng) };
}
function tripSales_(tripId) {
  return read_('Sales', 4000).rows.filter(r => str_(r.TripID) === tripId).map(salesOut_);
}
function recalcTrip_(tripId) {
  const list = tripSales_(tripId);
  update_('Trips', findTrip_(tripId)._row, {
    SoldPkts: list.reduce((a, s) => a + s.packets, 0),
    SalesAmount: list.reduce((a, s) => a + s.amount, 0)
  });
}
function ownTrip_(d, tripId) {
  const t = findTrip_(tripId);
  if (str_(t.Driver) !== d.name) throw new Error('Not your trip');
  return t;
}

/* ============ DISTANCE ENGINE (server side) ============
 * pts: [{ms, lat, lng, acc}] from the web page OR the background tracker.
 * Distance is measured from an "anchor" point: small wobbles are ignored, impossible jumps are ignored,
 * old/duplicate points are ignored. Works the same for every source.                                  */
function ingest_(t, pts, source) {
  let km = num_(t.TotalKm);
  let aLat = t.AnchorLat === '' ? null : num_(t.AnchorLat);
  let aLng = t.AnchorLng === '' ? null : num_(t.AnchorLng);
  let aMs = num_(t.AnchorMs), glitch = num_(t.Glitch), lastLog = num_(t.LastLogMs);
  let lastLat = t.LastLat === '' ? null : num_(t.LastLat), lastLng = t.LastLng === '' ? null : num_(t.LastLng);
  const now = Date.now(), logs = [];
  let got = false;

  (pts || []).slice(0, 300).map(p => ({ ms: num_(p.ms), lat: Number(p.lat), lng: Number(p.lng), acc: num_(p.acc) }))
    .filter(p => isFinite(p.lat) && isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0))
    .sort((a, b) => a.ms - b.ms)
    .forEach(p => {
      if (p.ms > now + 120000 || p.ms <= 0) p.ms = now;       // fix wrong phone clock
      const acc = p.acc > 0 ? p.acc : 15;
      if (acc > ACC_MAX) return;                               // weak signal
      let seg = 0, spd = 0, write = false;
      if (aLat === null) {
        aLat = p.lat; aLng = p.lng; aMs = p.ms; write = true;
      } else {
        if (p.ms <= aMs) return;                               // duplicate / old point
        const d = hav_(aLat, aLng, p.lat, p.lng);
        const dt = (p.ms - aMs) / 1000;
        if (d >= Math.max(MIN_MOVE_M, acc * 0.6)) {
          const v = d / dt * 3.6;
          if (v <= MAX_KMH) { seg = d / 1000; km += seg; spd = v; glitch = 0; aLat = p.lat; aLng = p.lng; aMs = p.ms; write = true; }
          else if (++glitch >= 3) { aLat = p.lat; aLng = p.lng; aMs = p.ms; glitch = 0; }
          else return;                                         // single bad jump: do not show it as location
        }
      }
      got = true; lastLat = p.lat; lastLng = p.lng;
      if (write || p.ms - lastLog >= LOG_EVERY_MS) {
        logs.push([str_(t.TripID), fmt_(p.ms), str_(t.Driver), p.lat, p.lng, Math.round(acc),
                   Math.round(spd * 10) / 10, Math.round(seg * 10000) / 10000, Math.round(km * 1000) / 1000, source]);
        lastLog = p.ms;
      }
    });

  if (logs.length) append_('Locations', logs);
  const upd = { TotalKm: Math.round(km * 1000) / 1000, AnchorLat: aLat === null ? '' : aLat, AnchorLng: aLng === null ? '' : aLng,
                AnchorMs: aMs, Glitch: glitch, LastLogMs: lastLog };
  if (got) { upd.LastLat = lastLat; upd.LastLng = lastLng; upd.LastPingMs = now; }
  update_('Trips', t._row, upd);
  return findTrip_(str_(t.TripID));
}

/* ============ PUBLIC FUNCTIONS ============ */
function getLoginNames() {
  return read_('Drivers').rows.filter(r => String(r.Active).toUpperCase() !== 'NO').map(r => str_(r.Name));
}

function login(u) {
  const d = auth_(u);
  const active = read_('Trips').rows.filter(r => str_(r.Driver) === d.name && str_(r.Status) === 'ACTIVE')[0];
  const seen = {}, customers = [];
  read_('Sales', 1500).rows.reverse().forEach(r => {
    const c = str_(r.Customer);
    if (c && !seen[c.toLowerCase()] && customers.length < 300) { seen[c.toLowerCase()] = 1; customers.push(c); }
  });
  const trip = active ? tripOut_(active) : null;
  return {
    name: d.name, role: d.role, vehicle: d.vehicle, trackerId: d.trackerId,
    company: String(setting_('Company', 'Batter Route Monitor')),
    rate: num_(setting_('DefaultRate', 0)),
    customers: customers, trip: trip, sales: trip ? tripSales_(trip.id) : []
  };
}

function startTrip(u, loaded, vehicle) {
  const d = auth_(u);
  loaded = Math.round(num_(loaded));
  if (loaded <= 0) throw new Error('Enter batter loaded (packets)');
  return lock_(() => {
    const existing = read_('Trips').rows.filter(r => str_(r.Driver) === d.name && str_(r.Status) === 'ACTIVE')[0];
    if (existing) return tripOut_(existing);
    const now = Date.now(), id = uid_('T');
    append_('Trips', [[id, fmt_(now, 'yyyy-MM-dd'), d.name, String(vehicle || d.vehicle || ''), fmt_(now), '', 'ACTIVE',
      loaded, 0, 0, '', '', '', 0, '', '', now, now, '', '', '', 0, 0, 0]]);
    return tripOut_(findTrip_(id));
  });
}

// called every few seconds by the open web page (also returns fresh km from background tracker)
function sync(u, tripId, pts) {
  const d = auth_(u);
  return lock_(() => {
    const t = ownTrip_(d, tripId);
    if (str_(t.Status) !== 'ACTIVE') return { trip: tripOut_(t), closed: true };
    return { trip: tripOut_(ingest_(t, pts, 'page')) };
  });
}

// background tracker app (Traccar Client) -> Vercel /api/traccar -> here
function track(trackerId, pts) {
  const id = String(trackerId || '').trim().toLowerCase();
  if (!id) throw new Error('No tracker id');
  const drv = read_('Drivers').rows.filter(r => str_(r.TrackerID).toLowerCase() === id && String(r.Active).toUpperCase() !== 'NO')[0];
  if (!drv) throw new Error('Unknown tracker id');
  return lock_(() => {
    const t = read_('Trips').rows.filter(r => str_(r.Driver) === str_(drv.Name) && str_(r.Status) === 'ACTIVE')[0];
    if (!t) return { ignored: 'no active trip' };
    return { km: ingest_(t, pts, 'bg').TotalKm };
  });
}

function addSale(u, tripId, s) {
  const d = auth_(u);
  const packets = Math.round(num_(s.packets)), rate = num_(s.rate);
  const customer = String(s.customer || '').trim().slice(0, 80);
  if (!customer) throw new Error('Enter customer name');
  if (packets <= 0) throw new Error('Enter packets');
  if (rate < 0) throw new Error('Wrong rate');
  return lock_(() => {
    const t = ownTrip_(d, tripId);
    if (str_(t.Status) !== 'ACTIVE') throw new Error('Trip already ended');
    append_('Sales', [[uid_('S'), tripId, fmt_(Date.now()), d.name, customer, packets, rate,
      Math.round(packets * rate * 100) / 100, String(s.payment || 'Cash'),
      s.lat == null ? '' : num_(s.lat), s.lng == null ? '' : num_(s.lng)]]);
    recalcTrip_(tripId);
    return { trip: tripOut_(findTrip_(tripId)), sales: tripSales_(tripId) };
  });
}

function deleteSale(u, saleId) {
  const d = auth_(u);
  return lock_(() => {
    const r = read_('Sales', 4000).rows.filter(x => str_(x.SaleID) === saleId)[0];
    if (!r) throw new Error('Sale not found');
    if (str_(r.Driver) !== d.name) throw new Error('Not your sale');
    const tripId = str_(r.TripID);
    if (str_(findTrip_(tripId).Status) !== 'ACTIVE') throw new Error('Trip already ended');
    ss_().getSheetByName('Sales').deleteRow(r._row);
    recalcTrip_(tripId);
    return { trip: tripOut_(findTrip_(tripId)), sales: tripSales_(tripId) };
  });
}

function endTrip(u, tripId, fresh, damaged, notes) {
  const d = auth_(u);
  fresh = Math.round(num_(fresh)); damaged = Math.round(num_(damaged));
  if (fresh < 0 || damaged < 0) throw new Error('Returns cannot be negative');
  return lock_(() => {
    const t = ownTrip_(d, tripId);
    if (str_(t.Status) !== 'ACTIVE') throw new Error('Trip already ended');
    recalcTrip_(tripId);
    const t2 = findTrip_(tripId);
    const missing = num_(t2.LoadedPkts) - num_(t2.SoldPkts) - fresh - damaged; // + missing, - extra
    update_('Trips', t2._row, { EndTime: fmt_(Date.now()), Status: 'COMPLETED', ReturnFresh: fresh,
      ReturnDamaged: damaged, Missing: missing, Notes: String(notes || '').slice(0, 300) });
    return tripOut_(findTrip_(tripId));
  });
}

/* ============ ADMIN ============ */
function adminDashboard(u, from, to) {
  admin_(u);
  const today = fmt_(Date.now(), 'yyyy-MM-dd');
  from = from || today; to = to || from;
  const trips = read_('Trips').rows
    .filter(r => (str_(r.Date) >= from && str_(r.Date) <= to) || str_(r.Status) === 'ACTIVE')
    .map(tripOut_)
    .sort((a, b) => b.startMs - a.startMs);
  return { from: from, to: to, now: Date.now(), trips: trips };
}

function adminRoute(u, tripId) {
  admin_(u);
  const pts = read_('Locations', 40000).rows
    .filter(r => str_(r.TripID) === tripId)
    .map(r => [num_(r.Lat), num_(r.Lng), str_(r.Time).slice(11, 16)]);
  return { pts: pts, sales: tripSales_(tripId), trip: tripOut_(findTrip_(tripId)) };
}
