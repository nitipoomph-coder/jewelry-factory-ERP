/**
 * Route:        GET /api/photos/fitting/:code
 * Page/Menu:    Material Readiness drawer (photo of a finding / part)
 * Description:  Serves the photo of one part (finding) as an image.
 * Data boundary: 100% READ-ONLY. One parameterized SELECT of CostDB.dbo.Fitting_Code.FitImage (the old system keeps
 *               part photos as binary there; there is no photo folder for parts). One row per request, kept in a
 *               small in-memory cache and sent with browser cache headers, so the database is hit once per part.
 *               Like the other Photo Bridge routes it needs no token (<img> cannot send one).
 * Exception:    CLAUDE.md says photos come from the network share. Product photos still do. Part photos exist only
 *               in CostDB, and the user asked for them on 2026-12-07 (docs/modules/material-forecast.md §9.0).
 */

const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { getPool, sql } = require('../db');
const { queryWithDeadlockRetry, isDeadlockError, DB_BUSY_MESSAGE } = require('../utils/deadlockRetry');

// FD part codes look like FS-EA009-003 or FB-CM003-003 (a few have a double hyphen)
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/;

const MAX_CACHED = 400;              // about 15 MB at 37 KB a photo
const MISSING_TTL_MS = 5 * 60 * 1000; // re-check a missing photo every 5 minutes
const BROWSER_MAX_AGE_S = 24 * 60 * 60;

const cache = new Map();   // code -> { buf, type, etag }   (insertion order = LRU order)
const missing = new Map(); // code -> expiry timestamp

function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.length > 7 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.length > 1 && buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  return null;
}

function remember(code, entry) {
  cache.delete(code);
  cache.set(code, entry);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
}

function send(req, res, entry) {
  res.setHeader('Content-Type', entry.type);
  res.setHeader('Cache-Control', `public, max-age=${BROWSER_MAX_AGE_S}`);
  res.setHeader('ETag', entry.etag);
  res.setHeader('X-Source-Origin', 'CostDB-FittingCode');
  if (req.headers['if-none-match'] === entry.etag) return res.status(304).end();
  return res.end(entry.buf);
}

router.get('/:code', async (req, res) => {
  const code = String(req.params.code || '').trim().toUpperCase();
  if (!CODE_RE.test(code)) return res.status(400).send('Invalid part code');

  const hit = cache.get(code);
  if (hit) {
    remember(code, hit); // refresh its LRU position
    return send(req, res, hit);
  }
  const gone = missing.get(code);
  if (gone && gone > Date.now()) return res.status(404).send('Part photo not found');

  try {
    const pool = await getPool();
    const result = await queryWithDeadlockRetry(
      () => pool.request().input('code', sql.NVarChar(40), code),
      `SELECT TOP 1 CAST(FitImage AS VARBINARY(MAX)) AS Img
       FROM CostDB.dbo.Fitting_Code WITH (NOLOCK)
       WHERE UPPER(RTRIM(FitNum)) = @code AND DATALENGTH(FitImage) > 0`,
      'fitting photo',
    );
    const buf = result.recordset[0] && result.recordset[0].Img;
    const type = buf && imageType(buf);
    if (!buf || !type) {
      missing.set(code, Date.now() + MISSING_TTL_MS);
      return res.status(404).send('Part photo not found');
    }
    const entry = { buf, type, etag: `"${crypto.createHash('md5').update(buf).digest('hex')}"` };
    remember(code, entry);
    console.log(`[PhotoBridge FIT] Loaded part photo ${code} (${Math.round(buf.length / 1024)} KB)`);
    return send(req, res, entry);
  } catch (err) {
    if (isDeadlockError(err)) return res.status(503).send(DB_BUSY_MESSAGE);
    console.error('❌ [PhotoBridge FIT]', err.message);
    return res.status(500).send('Part photo failed');
  }
});

module.exports = router;
