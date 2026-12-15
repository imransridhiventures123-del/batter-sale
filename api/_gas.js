// Shared helper: forwards a request to the Google Apps Script backend.
// Environment variables (set in Vercel > Project > Settings > Environment Variables):
//   GAS_URL    = your Apps Script web app URL (ends with /exec)
//   API_SECRET = the ApiSecret value from the "Settings" sheet
// ---- PASTE YOUR TWO VALUES HERE (inside the quotes) -------------------------------
const GAS_URL_FALLBACK   = 'https://script.google.com/macros/s/AKfycbzIfa3cnOqBtyxd374pVLsTDmyx0F27CPwc-oeIGO2rBgZnlfQfTq3EBI-76Nec22m4/exec';
const API_SECRET_FALLBACK = '5a09480a95bc415f9c4ff3659747dfb66bd74fc7';
// -------------------------------------------------------------------------------
async function callGas(payload) {
  const url = process.env.GAS_URL || GAS_URL_FALLBACK;
  const secret = process.env.API_SECRET || API_SECRET_FALLBACK;
  if (!url || !secret || url.indexOf('PASTE_') === 0 || secret.indexOf('PASTE_') === 0) return { ok: false, error: 'Server not configured (GAS_URL / API_SECRET missing)' };
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, secret }),
    redirect: 'follow'
  });
  const text = await r.text();
  try { return JSON.parse(text); }
  catch (e) { return { ok: false, error: 'Backend returned an invalid response. Check the Apps Script deployment (access = Anyone).' }; }
}
module.exports = { callGas };