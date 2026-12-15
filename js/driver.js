/* Driver page: trip, live GPS (while page is open), sales, returns.
   Kilometres are calculated on the SERVER; this page only sends GPS points and shows the result. */
const $ = id => document.getElementById(id);
const ACC_MAX = 50, MIN_MOVE = 12, MAX_KMH = 140;

let ME = null, TRIP = null, SALES = [];
const G = { watch: null, cur: null, last: null, pend: 0, buf: [], lastKeep: 0, lastFix: 0, acc: null, spd: 0,
            sending: false, denied: false, wake: null, ok: true, timers: [] };

/* ---------- start ---------- */
(async function init() {
  const u = BM.getUser();
  if (!u) return (location.href = 'index.html');
  try {
    const d = await BM.api('login', { user: u });
    if (d.role === 'admin') return (location.href = 'admin.html');
    ME = Object.assign({}, u, d);
  } catch (e) { BM.toast(e.message, 'danger'); return setTimeout(() => BM.logout(), 1500); }
  $('dName').textContent = ME.name; $('dCo').textContent = ME.company; $('avatar').textContent = ME.name.charAt(0).toUpperCase();
  $('slRate').value = ME.rate || '';
  $('bgId').textContent = ME.trackerId || '(ask admin to add your TrackerID)';
  $('bgUrl').textContent = location.origin + '/api/traccar';
  fillCust();
  TRIP = ME.trip; SALES = ME.sales || [];
  view();
})();

function view() {
  ['startView', 'tripView', 'doneView'].forEach(x => $(x).classList.add('d-none'));
  $('bottomNav').classList.add('d-none');
  if (TRIP) {
    $('tripView').classList.remove('d-none'); $('bottomNav').classList.remove('d-none');
    beginTracking(); renderTrip(); renderSales(); checkReturn();
  } else {
    $('startView').classList.remove('d-none'); $('stVeh').value = ME.vehicle || '';
  }
}
function fillCust() { $('custList').innerHTML = (ME.customers || []).map(c => `<option value="${BM.esc(c)}">`).join(''); }

$('logoutBtn').onclick = () => { stopTracking(); BM.logout(); };
$('startBtn').onclick = async () => {
  const load = Number($('stLoad').value);
  if (!(load > 0)) return BM.toast('Enter packets loaded', 'warning');
  BM.busy($('startBtn'), true, 'Starting');
  try {
    TRIP = await BM.api('startTrip', { user: cred(), loaded: load, vehicle: $('stVeh').value });
    SALES = []; localStorage.removeItem('bm_trk'); view();
  } catch (e) { BM.toast(e.message, 'danger'); }
  BM.busy($('startBtn'), false);
};
function cred() { return { name: ME.name, pin: ME.pin }; }

/* ---------- render ---------- */
function renderTrip() {
  if (!TRIP) return;
  $('sLoad').textContent = TRIP.loaded; $('sSold').textContent = TRIP.sold;
  $('sLeft').textContent = TRIP.loaded - TRIP.sold; $('sAmt').textContent = BM.rs(TRIP.amount);
  $('startedAt').textContent = TRIP.start.slice(11, 16);
  renderKm();
}
function renderKm() {
  const km = (TRIP ? TRIP.km : 0) + G.pend;
  $('kmBig').textContent = km.toFixed(2);
  $('kmM').textContent = Math.round(km * 1000).toLocaleString('en-IN') + ' metres travelled';
}
function renderSales() {
  $('saleCount').textContent = SALES.length ? SALES.length + ' sales' : '';
  $('saleList').innerHTML = SALES.length ? SALES.slice().reverse().map(s =>
    `<div class="sale-row"><div><div class="fw-semibold">${BM.esc(s.customer)}</div>
     <div class="small text-secondary">${BM.esc(s.time)} · ${s.packets} × ₹${s.rate} · ${BM.esc(s.payment)}</div></div>
     <div class="text-end"><div class="fw-bold">${BM.rs(s.amount)}</div>
     <button class="btn btn-sm btn-link text-danger p-0" data-del="${BM.esc(s.id)}"><i class="bi bi-trash"></i></button></div></div>`).join('')
    : '<div class="text-secondary small text-center py-3">No sales yet</div>';
}
$('saleList').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-del]'); if (!b) return;
  if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.innerHTML = 'Sure? <i class="bi bi-trash"></i>'; setTimeout(() => { b.dataset.arm = ''; b.innerHTML = '<i class="bi bi-trash"></i>'; }, 3000); return; }
  try { const r = await BM.api('deleteSale', { user: cred(), saleId: b.dataset.del }); TRIP = r.trip; SALES = r.sales; renderTrip(); renderSales(); checkReturn(); BM.toast('Sale deleted'); }
  catch (e) { BM.toast(e.message, 'danger'); }
});

/* ---------- sale form ---------- */
function calcAmt() { $('slAmt').textContent = BM.rs((Number($('slPk').value) || 0) * (Number($('slRate').value) || 0)); }
$('slPk').oninput = $('slRate').oninput = calcAmt;
$('minus').onclick = () => { $('slPk').value = Math.max(1, (Number($('slPk').value) || 1) - 1); calcAmt(); };
$('plus').onclick = () => { $('slPk').value = (Number($('slPk').value) || 0) + 1; calcAmt(); };
$('saleBtn').onclick = async () => {
  const s = { customer: $('slCust').value.trim(), packets: Number($('slPk').value), rate: Number($('slRate').value),
              payment: document.querySelector('input[name=pay]:checked').value,
              lat: G.cur ? G.cur.lat : (TRIP.lat), lng: G.cur ? G.cur.lng : (TRIP.lng) };
  if (!s.customer) return BM.toast('Enter customer name', 'warning');
  if (!(s.packets > 0)) return BM.toast('Enter packets', 'warning');
  if ($('slRate').value === '' || !(s.rate >= 0)) return BM.toast('Enter rate', 'warning');
  const left = TRIP.loaded - TRIP.sold;
  if (s.packets > left) return BM.toast('Only ' + left + ' packets left in the van', 'warning');
  BM.busy($('saleBtn'), true, 'Saving');
  try {
    const r = await BM.api('addSale', { user: cred(), tripId: TRIP.id, sale: s });
    TRIP = Object.assign(TRIP, r.trip, { km: Math.max(TRIP.km, r.trip.km) }); SALES = r.sales;
    if (!ME.customers.includes(s.customer)) { ME.customers.unshift(s.customer); fillCust(); }
    $('slCust').value = ''; $('slPk').value = 1; calcAmt();
    renderTrip(); renderSales(); checkReturn(); BM.toast('Sale saved', 'success');
  } catch (e) { BM.toast(e.message, 'danger'); }
  BM.busy($('saleBtn'), false);
};

/* ---------- end trip ---------- */
function checkReturn() {
  if (!TRIP) return;
  const exp = TRIP.loaded - TRIP.sold, f = Number($('rtFresh').value) || 0, d = Number($('rtDmg').value) || 0, diff = exp - f - d, m = $('rtMsg');
  m.className = 'alert py-2 small ' + (diff === 0 ? 'alert-success' : 'alert-danger');
  m.innerHTML = `Should come back: <b>${exp}</b> · You entered: <b>${f + d}</b> (fresh ${f} + damaged ${d})<br>` +
    (diff === 0 ? '<i class="bi bi-check-circle"></i> Stock matches' : diff > 0 ? `<i class="bi bi-exclamation-triangle"></i> ${diff} packets MISSING` : `<i class="bi bi-exclamation-triangle"></i> ${-diff} packets EXTRA`);
}
$('rtFresh').oninput = $('rtDmg').oninput = checkReturn;
$('endBtn').onclick = () => {
  const exp = TRIP.loaded - TRIP.sold, f = Number($('rtFresh').value) || 0, d = Number($('rtDmg').value) || 0, diff = exp - f - d;
  $('endMsg').innerHTML = `Returned fresh <b>${f}</b>, damaged <b>${d}</b>.` + (diff !== 0 ? `<br><span class="text-danger fw-semibold">${diff > 0 ? diff + ' packets missing' : (-diff) + ' extra packets'}</span>` : '<br>Stock matches.');
  new bootstrap.Modal($('endModal')).show();
};
$('endConfirm').onclick = async () => {
  BM.busy($('endConfirm'), true, 'Submitting');
  try {
    await syncNow();
    const t = await BM.api('endTrip', { user: cred(), tripId: TRIP.id, fresh: Number($('rtFresh').value) || 0, damaged: Number($('rtDmg').value) || 0, notes: $('rtNote').value });
    bootstrap.Modal.getInstance($('endModal')).hide();
    stopTracking(); localStorage.removeItem('bm_trk');
    $('doneBody').innerHTML = `<div class="display-6 fw-bold text-primary">${t.km.toFixed(2)} km</div>
      <div class="text-secondary">Loaded ${t.loaded} · Sold ${t.sold} (${BM.rs(t.amount)})<br>Returned fresh ${t.fresh} · damaged ${t.damaged}</div>
      <div class="mt-2 fw-semibold ${t.missing === 0 ? 'text-success' : 'text-danger'}">${t.missing === 0 ? 'Stock matches' : (t.missing > 0 ? t.missing + ' packets missing' : (-t.missing) + ' extra packets')}</div>`;
    TRIP = null; SALES = [];
    ['startView', 'tripView'].forEach(x => $(x).classList.add('d-none')); $('bottomNav').classList.add('d-none'); $('doneView').classList.remove('d-none');
  } catch (e) { BM.toast(e.message, 'danger'); bootstrap.Modal.getInstance($('endModal')).hide(); }
  BM.busy($('endConfirm'), false);
};
$('doneBtn').onclick = () => { $('doneView').classList.add('d-none'); $('startView').classList.remove('d-none'); $('stLoad').value = ''; $('rtFresh').value = 0; $('rtDmg').value = 0; $('rtNote').value = ''; };

/* ---------- GPS (works while this page is open and screen is on) ---------- */
function hav(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180, dLa = r(b.lat - a.lat), dLo = r(b.lng - a.lng);
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function beginTracking() {
  if (G.watch !== null) return;
  const saved = JSON.parse(localStorage.getItem('bm_trk') || 'null');
  G.buf = (saved && saved.tripId === TRIP.id) ? (saved.buf || []) : [];
  G.pend = 0; G.last = null;
  if (!navigator.geolocation) return setGps('bad', 'GPS not supported');
  G.watch = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  G.timers.push(setInterval(tick, 1000), setInterval(() => syncNow(), 12000));
  keepAwake();
  document.addEventListener('visibilitychange', onVis);
}
function stopTracking() {
  if (G.watch !== null) navigator.geolocation.clearWatch(G.watch);
  G.watch = null; G.timers.forEach(clearInterval); G.timers = [];
  document.removeEventListener('visibilitychange', onVis);
  if (G.wake) { try { G.wake.release(); } catch (e) {} G.wake = null; }
}
async function keepAwake() { try { if ('wakeLock' in navigator) G.wake = await navigator.wakeLock.request('screen'); } catch (e) {} }
function onVis() { if (document.visibilityState === 'visible') { keepAwake(); syncNow(); } }
function onErr(e) {
  if (e.code === 1) { G.denied = true; setGps('bad', 'Location blocked - allow it in browser settings'); }
  else setGps('warn', e.code === 2 ? 'GPS signal not available' : 'GPS timeout, retrying');
}
function onPos(p) {
  const c = p.coords, now = Date.now();
  G.lastFix = now; G.acc = c.accuracy; G.denied = false; G.cur = { lat: c.latitude, lng: c.longitude };
  G.spd = (c.speed != null && c.speed >= 0) ? c.speed * 3.6 : G.spd;
  if (c.accuracy > ACC_MAX) return setGps('warn', 'Weak GPS ±' + Math.round(c.accuracy) + ' m');
  setGps('ok', 'GPS ±' + Math.round(c.accuracy) + ' m');
  // live estimate shown on screen (the server recalculates the official value)
  const here = { lat: c.latitude, lng: c.longitude, ms: now };
  if (!G.last) G.last = here;
  else {
    const d = hav(G.last, here), dt = Math.max((now - G.last.ms) / 1000, 1);
    if (d >= Math.max(MIN_MOVE, c.accuracy * 0.6) && d / dt * 3.6 <= MAX_KMH) { G.pend += d / 1000; G.last = here; }
  }
  if (now - G.lastKeep >= 4000) {                      // send one point every ~4 s
    G.lastKeep = now;
    G.buf.push({ ms: c.timestamp || p.timestamp || now, lat: +c.latitude.toFixed(6), lng: +c.longitude.toFixed(6), acc: Math.round(c.accuracy) });
    if (G.buf.length > 400) G.buf.splice(0, G.buf.length - 400);
    persist();
  }
  renderKm();
}
function persist() { try { localStorage.setItem('bm_trk', JSON.stringify({ tripId: TRIP.id, buf: G.buf })); } catch (e) {} }

async function syncNow() {
  if (!TRIP || G.sending) return;
  const batch = G.buf.slice(0, 100), pendSnap = G.pend;
  G.sending = true;
  try {
    const r = await BM.api('sync', { user: cred(), tripId: TRIP.id, pts: batch });
    G.buf.splice(0, batch.length);
    if (batch.length) G.pend = Math.max(0, G.pend - pendSnap);   // those points are now inside the server km
    TRIP = Object.assign(TRIP, r.trip);
    G.ok = true; persist(); renderTrip();
    if (r.closed) { BM.toast('Trip was closed', 'warning'); stopTracking(); }
  } catch (e) { G.ok = false; }
  G.sending = false; syncPill();
}
function syncPill() {
  const el = $('syncPill'), t = $('syncTxt');
  el.className = 'pill' + (G.ok ? '' : ' warn');
  el.querySelector('i').className = 'bi ' + (G.ok ? 'bi-cloud-check' : 'bi-cloud-slash');
  t.textContent = G.ok ? 'synced' : 'offline (' + G.buf.length + ' waiting)';
}
function setGps(cls, txt) {
  const el = $('gpsPill'); el.className = 'pill' + (cls === 'warn' ? ' warn' : cls === 'bad' ? ' bad' : '');
  el.innerHTML = (cls === 'ok' ? '<span class="pulse"></span>' : '<i class="bi bi-exclamation-triangle"></i>') + ' ' + BM.esc(txt);
}
function tick() {
  if (!TRIP) return;
  const s = Math.max(0, Math.floor((Date.now() - TRIP.startMs) / 1000));
  $('elapsed').textContent = [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map(x => String(x).padStart(2, '0')).join(':');
  $('spd').textContent = Math.round(G.spd || 0);
  $('lastPing').textContent = BM.ago(TRIP.pingMs);
  if (!G.denied && G.lastFix && Date.now() - G.lastFix > 45000) setGps('warn', 'No GPS from this page. Keep screen on, or use background tracker');
  if (!G.denied && !G.lastFix && Date.now() - TRIP.startMs > 20000) setGps('warn', 'Waiting for GPS…');
}