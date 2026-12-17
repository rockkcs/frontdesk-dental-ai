// POST /api/reset { region } -> clears all tickets and chats for one clinic version (demo use).
// Set DEMO_RESET=0 in Vercel to switch this off for a real clinic.
const store = require('../lib/store');
const { body, send } = require('../lib/http');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST' });
  if (process.env.DEMO_RESET === '0') return send(res, 403, { error: 'Reset is switched off' });
  const region = store.regionOf(body(req).region);
  try {
    await store.resetRegion(region);
    send(res, 200, { ok: true, region });
  } catch (e) {
    console.error('reset failed:', e.message);
    send(res, 500, { error: e.message });
  }
};
