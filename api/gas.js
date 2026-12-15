// Website -> Vercel -> Google Apps Script. Keeps the script URL and secret hidden from the browser.
const { callGas } = require('./_gas');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  try {
    let body = req.body;
    if (typeof body === 'string') body = JSON.parse(body);
    if (!body || !body.action) return res.status(400).json({ ok: false, error: 'Missing action' });
    delete body.secret;
    const out = await callGas(body);
    return res.status(200).json(out);
  } catch (e) {
    return res.status(200).json({ ok: false, error: 'Server error: ' + (e.message || e) });
  }
};
