/* Shared helpers for all pages */
const BM = {
  async api(action, data) {
    if (location.protocol === 'file:') throw new Error('Open the Vercel website link (https://...vercel.app). This page does not work when opened as a file.');
    let r;
    try {
      r = await fetch('/api/gas', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: action }, data || {}))
      });
    } catch (e) { throw new Error('No internet connection'); }
    let j;
    try { j = await r.json(); } catch (e) { throw new Error('Server not reachable (' + r.status + ')'); }
    if (!j.ok) throw new Error(j.error || 'Something went wrong');
    return j.data;
  },
  getUser() { try { return JSON.parse(localStorage.getItem('bm_user') || 'null'); } catch (e) { return null; } },
  setUser(u) { localStorage.setItem('bm_user', JSON.stringify(u)); },
  logout() { localStorage.removeItem('bm_user'); localStorage.removeItem('bm_trk'); location.href = 'index.html'; },
  esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  rs(n) { return '₹' + Math.round(n || 0).toLocaleString('en-IN'); },
  today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); },
  ago(ms) {
    if (!ms) return '—';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    return m < 60 ? m + ' min ago' : Math.floor(m / 60) + ' h ' + (m % 60) + ' m ago';
  },
  toast(msg, type) {
    let box = document.getElementById('toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.className = 'toast-container position-fixed top-0 start-50 translate-middle-x p-3'; document.body.appendChild(box); }
    const el = document.createElement('div');
    el.className = 'toast align-items-center text-bg-' + (type || 'dark') + ' border-0';
    el.innerHTML = '<div class="d-flex"><div class="toast-body">' + BM.esc(msg) + '</div><button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>';
    box.appendChild(el);
    const t = new bootstrap.Toast(el, { delay: 3200 }); t.show();
    el.addEventListener('hidden.bs.toast', () => el.remove());
  },
  busy(btn, on, text) {
    if (!btn) return;
    if (on) { btn.dataset.html = btn.innerHTML; btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>' + (text || 'Please wait'); }
    else { btn.disabled = false; if (btn.dataset.html) btn.innerHTML = btn.dataset.html; }
  }
};
if ('serviceWorker' in navigator) { /* reserved for future offline support */ }