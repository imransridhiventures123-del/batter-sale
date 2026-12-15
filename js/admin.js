const $ = id => document.getElementById(id);
const OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
let ME = null, TRIPS = [], ovMap = null, ovLayer = null, dMap = null, dLayer = null, tripModal = null, timer = null;

(async function init() {
  const u = BM.getUser();
  if (!u) return (location.href = 'index.html');
  try {
    const d = await BM.api('login', { user: u });
    if (d.role !== 'admin') return (location.href = 'driver.html');
    ME = Object.assign({}, u, d);
  } catch (e) { BM.toast(e.message, 'danger'); return setTimeout(() => BM.logout(), 1500); }
  $('co').textContent = ME.company;
  tripModal = new bootstrap.Modal($('tripModal'));
  setRange('today');
  load();
})();

$('logoutBtn').onclick = BM.logout;
$('refresh').onclick = load;
$('from').onchange = $('to').onchange = load;
document.querySelectorAll('[data-range]').forEach(b => b.onclick = () => { setRange(b.dataset.range); load(); });

function setRange(r) {
  const d = new Date(), pad = n => String(n).padStart(2, '0'), f = x => x.getFullYear() + '-' + pad(x.getMonth() + 1) + '-' + pad(x.getDate());
  $('to').value = f(d);
  if (r === 'today') $('from').value = f(d);
  if (r === 'week') { const s = new Date(); s.setDate(s.getDate() - 6); $('from').value = f(s); }
  if (r === 'month') { $('from').value = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-01'; }
}

async function load() {
  try {
    const r = await BM.api('adminDashboard', { user: { name: ME.name, pin: ME.pin }, from: $('from').value, to: $('to').value });
    TRIPS = r.trips;
    render();
    $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch (e) { BM.toast(e.message, 'danger'); }
  clearTimeout(timer); timer = setTimeout(load, 30000);
}

function sum(list, f) { return list.reduce((a, t) => a + f(t), 0); }
function stockText(t) {
  if (t.status === 'ACTIVE') return `<span class="text-secondary">${t.loaded - t.sold} in van</span>`;
  return t.missing === 0 ? '<span class="text-success"><i class="bi bi-check-circle"></i> Matches</span>'
    : `<span class="text-danger fw-semibold">${t.missing > 0 ? t.missing + ' missing' : (-t.missing) + ' extra'}</span>`;
}

function render() {
  const done = TRIPS.filter(t => t.status === 'COMPLETED'), live = TRIPS.filter(t => t.status === 'ACTIVE');
  const miss = sum(done, t => Math.max(t.missing, 0)), dmg = sum(TRIPS, t => t.damaged);
  const k = [
    ['bi-truck', 'Trips', TRIPS.length, ''], ['bi-signpost-split', 'Total km', sum(TRIPS, t => t.km).toFixed(1), ''],
    ['bi-box-seam', 'Loaded', sum(TRIPS, t => t.loaded), ''], ['bi-bag-check', 'Sold', sum(TRIPS, t => t.sold), ''],
    ['bi-currency-rupee', 'Sales', BM.rs(sum(TRIPS, t => t.amount)), 'good'], ['bi-check2-circle', 'Returned fresh', sum(TRIPS, t => t.fresh), ''],
    ['bi-x-octagon', 'Returned damaged', dmg, dmg > 0 ? 'bad' : ''], ['bi-exclamation-triangle', 'Missing', miss, miss > 0 ? 'bad' : '']
  ];
  $('kpis').innerHTML = k.map(x => `<div class="col-6 col-md-3 col-xl-3"><div class="stat ${x[3]} d-flex align-items-center gap-2 text-start px-3 py-2">
    <span class="stat-icon"><i class="bi ${x[0]}"></i></span><div><div class="v">${x[2]}</div><div class="l">${x[1]}</div></div></div></div>`).join('');

  $('liveCount').textContent = live.length + ' on route';

  // trips table
  $('tripTable').innerHTML = `<thead><tr><th>Driver</th><th>Date</th><th class="text-end">Km</th><th class="text-end">Sold / Loaded</th><th class="text-end">Sales</th><th class="text-end">Fresh</th><th class="text-end">Damaged</th><th>Stock</th><th></th></tr></thead><tbody>` +
    (TRIPS.length ? TRIPS.map(t => `<tr>
      <td><div class="fw-semibold">${BM.esc(t.driver)}</div><div class="small text-secondary">${BM.esc(t.vehicle)}</div></td>
      <td><div>${BM.esc(t.date)}</div><div class="small text-secondary">${t.start.slice(11, 16)}${t.end ? ' → ' + t.end.slice(11, 16) : ''}</div></td>
      <td class="text-end fw-semibold">${t.km.toFixed(2)}</td>
      <td class="text-end">${t.sold} / ${t.loaded}</td><td class="text-end">${BM.rs(t.amount)}</td>
      <td class="text-end">${t.status === 'ACTIVE' ? '—' : t.fresh}</td>
      <td class="text-end ${t.damaged ? 'text-danger fw-semibold' : ''}">${t.status === 'ACTIVE' ? '—' : t.damaged}</td>
      <td>${stockText(t)}${t.status === 'ACTIVE' ? `<div><span class="badge badge-live">● Live · ${BM.ago(t.pingMs)}</span></div>` : ''}</td>
      <td class="text-end"><button class="btn btn-sm btn-outline-primary" data-open="${BM.esc(t.id)}"><i class="bi bi-map"></i></button></td></tr>`).join('')
      : '<tr><td colspan="9" class="text-center text-secondary py-4">No trips in this period</td></tr>') + '</tbody>';

  // driver summary
  const by = {};
  TRIPS.forEach(t => { const d = by[t.driver] = by[t.driver] || { trips: 0, km: 0, sold: 0, amt: 0, dmg: 0, miss: 0 }; d.trips++; d.km += t.km; d.sold += t.sold; d.amt += t.amount; d.dmg += t.damaged; if (t.status === 'COMPLETED') d.miss += Math.max(t.missing, 0); });
  const names = Object.keys(by).sort();
  $('drvTable').innerHTML = `<thead><tr><th>Driver</th><th class="text-end">Trips</th><th class="text-end">Km</th><th class="text-end">Sold</th><th class="text-end">₹</th><th class="text-end">Dmg</th></tr></thead><tbody>` +
    (names.length ? names.map(n => { const d = by[n]; return `<tr><td class="fw-semibold">${BM.esc(n)}</td><td class="text-end">${d.trips}</td><td class="text-end">${d.km.toFixed(1)}</td><td class="text-end">${d.sold}</td><td class="text-end">${Math.round(d.amt).toLocaleString('en-IN')}</td><td class="text-end ${d.dmg ? 'text-danger' : ''}">${d.dmg}</td></tr>`; }).join('')
      : '<tr><td colspan="6" class="text-center text-secondary">—</td></tr>') + '</tbody>';

  // live map
  if (!ovMap) { ovMap = L.map('ovMap').setView([20.59, 78.96], 5); L.tileLayer(OSM, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(ovMap); }
  if (ovLayer) ovLayer.remove();
  ovLayer = L.layerGroup().addTo(ovMap);
  const pts = [];
  live.filter(t => t.lat != null).forEach(t => {
    L.circleMarker([t.lat, t.lng], { radius: 9, color: '#0a4d2e', fillColor: '#2ecc71', fillOpacity: .95, weight: 2 })
      .bindTooltip(`${t.driver} · ${t.km.toFixed(1)} km`, { permanent: true, direction: 'top', className: 'bm-tip' }).addTo(ovLayer);
    pts.push([t.lat, t.lng]);
  });
  if (pts.length) ovMap.fitBounds(pts, { padding: [40, 40], maxZoom: 15 });
  setTimeout(() => ovMap.invalidateSize(), 100);
}

document.addEventListener('click', ev => { const b = ev.target.closest('[data-open]'); if (b) openTrip(b.dataset.open); });

async function openTrip(id) {
  $('mTitle').textContent = 'Trip details'; $('mBody').innerHTML = '<div class="text-center py-4"><div class="spinner-border text-primary"></div></div>';
  tripModal.show();
  try {
    const r = await BM.api('adminRoute', { user: { name: ME.name, pin: ME.pin }, tripId: id }), t = r.trip;
    $('mTitle').textContent = `${t.driver} · ${t.vehicle} · ${t.km.toFixed(2)} km`;
    if (!dMap) { dMap = L.map('dMap').setView([20.59, 78.96], 5); L.tileLayer(OSM, { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(dMap); }
    if (dLayer) dLayer.remove();
    dLayer = L.layerGroup().addTo(dMap);
    const ll = r.pts.map(p => [p[0], p[1]]), all = ll.slice();
    if (ll.length) {
      L.polyline(ll, { color: '#0f7b4a', weight: 5, opacity: .85 }).addTo(dLayer);
      L.circleMarker(ll[0], { radius: 8, color: '#fff', weight: 2, fillColor: '#1565c0', fillOpacity: 1 }).bindTooltip('Start').addTo(dLayer);
      L.circleMarker(ll[ll.length - 1], { radius: 8, color: '#fff', weight: 2, fillColor: '#c62828', fillOpacity: 1 }).bindTooltip(t.status === 'ACTIVE' ? 'Now' : 'End').addTo(dLayer);
    }
    r.sales.filter(s => s.lat != null).forEach(s => {
      L.circleMarker([s.lat, s.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#ffb300', fillOpacity: 1 })
        .bindPopup(`<b>${BM.esc(s.customer)}</b><br>${s.packets} packets · ${BM.rs(s.amount)}<br>${BM.esc(s.time)} · ${BM.esc(s.payment)}`).addTo(dLayer);
      all.push([s.lat, s.lng]);
    });
    setTimeout(() => { dMap.invalidateSize(); if (all.length) dMap.fitBounds(all, { padding: [30, 30], maxZoom: 17 }); }, 300);
    const m = t.missing;
    $('mBody').innerHTML = `
      <div class="row g-2 mb-3">
        ${[['Km', t.km.toFixed(2)], ['Loaded', t.loaded], ['Sold', t.sold], ['Sales', BM.rs(t.amount)]].map(x => `<div class="col-3"><div class="stat"><div class="v">${x[1]}</div><div class="l">${x[0]}</div></div></div>`).join('')}
      </div>
      ${t.status === 'COMPLETED'
        ? `<div class="alert ${m === 0 ? 'alert-success' : 'alert-danger'} py-2">Returned fresh <b>${t.fresh}</b> · damaged <b>${t.damaged}</b> · ${m === 0 ? 'stock matches' : (m > 0 ? m + ' packets missing' : (-m) + ' extra packets')}</div>`
        : '<div class="alert alert-info py-2">Trip is still running</div>'}
      ${t.notes ? `<div class="alert alert-secondary py-2"><i class="bi bi-sticky"></i> ${BM.esc(t.notes)}</div>` : ''}
      <div class="bm-card p-3"><div class="card-title">Sales (${r.sales.length})</div><div class="table-responsive"><table class="table table-sm mb-0">
        <thead><tr><th>Time</th><th>Customer</th><th class="text-end">Packets</th><th class="text-end">₹</th><th>Payment</th></tr></thead><tbody>
        ${r.sales.map(s => `<tr><td>${BM.esc(s.time)}</td><td>${BM.esc(s.customer)}</td><td class="text-end">${s.packets}</td><td class="text-end">${Math.round(s.amount)}</td><td>${BM.esc(s.payment)}</td></tr>`).join('') || '<tr><td colspan="5" class="text-center text-secondary">No sales</td></tr>'}
        </tbody></table></div></div>`;
  } catch (e) { $('mBody').innerHTML = `<div class="alert alert-danger">${BM.esc(e.message)}</div>`; }
}

/* CSV export of the trips currently shown */
$('csv').onclick = () => {
  const head = ['Date', 'Driver', 'Vehicle', 'Start', 'End', 'Status', 'Km', 'Loaded', 'Sold', 'Sales', 'ReturnedFresh', 'ReturnedDamaged', 'Missing'];
  const rows = TRIPS.map(t => [t.date, t.driver, t.vehicle, t.start, t.end, t.status, t.km, t.loaded, t.sold, t.amount, t.fresh, t.damaged, t.missing]);
  const csv = [head].concat(rows).map(r => r.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'batter-trips-' + $('from').value + '_to_' + $('to').value + '.csv';
  a.click();
};