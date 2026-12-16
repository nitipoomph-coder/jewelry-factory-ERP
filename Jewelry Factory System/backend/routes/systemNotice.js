/**
 * Route:        GET /api/system-notice
 * Page/Menu:    Banner at the top of every page (AppLayout) for every signed-in user except admin
 * Description:  Tells the app whether to show the "data testing in progress" banner. Controlled by .env:
 *                 SYSTEM_TEST_NOTICE=true            turn the banner on (restart the backend after changing it)
 *                 SYSTEM_TEST_NOTICE_TEXT=...        optional message
 *               Admin never sees the banner (the answer for admin is always inactive).
 * Data boundary: no database access.
 */
const express = require('express');
const router = express.Router();

const DEFAULT_MESSAGE = 'The data is being tested right now, so some figures may be incomplete or change.';

router.get('/', (req, res) => {
  try {
    const enabled = String(process.env.SYSTEM_TEST_NOTICE || '').toLowerCase() === 'true';
    const isAdmin = Boolean(req.user && req.user.role === 'admin');
    const message = (process.env.SYSTEM_TEST_NOTICE_TEXT || '').trim() || DEFAULT_MESSAGE;
    res.json({ ok: true, data: { active: enabled && !isAdmin, message } });
  } catch (err) {
    console.error('❌ [SYSTEM NOTICE]', err.message);
    res.status(500).json({ ok: false, error: 'Failed to read the system notice' });
  }
});

module.exports = router;
