/**
 * Mail Service
 * Used by: Auto Jobs (jobs/sendJobMail.js and oldPendingJob.js: silver rate, approve date, sales target, old pending) and scripts/test-silver-mail.js
 * Description: sends email through the company SMTP server.
 * Config (.env): SMTP_HOST, SMTP_PORT, MAIL_FROM, and for login mode SMTP_USER + SMTP_PASS
 *   Company server: mail.clljewelry.com, port 25 with STARTTLS.
 *   SMTP_AUTH=false  send without SMTP login (the company server accepts mail from the office network,
 *                    same as Outlook, whose "SMTP requires authentication" box is unticked).
 *                    Default: login is used when SMTP_PASS is set.
 * Temporary workarounds for the company mail server (remove once IT fixes it):
 *   SMTP_LEGACY_TLS=true        allow TLS 1.0 (the server speaks nothing newer)
 *   SMTP_PINNED_CERT_SHA256=... the server certificate is self-issued, so trust ONLY the certificate
 *                               with this SHA-256 fingerprint. It is checked on the live connection
 *                               BEFORE the password is sent; any other certificate aborts the send.
 * Data boundary: no database access. SMTP_PASS is never logged.
 */
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const SMTPConnection = require('nodemailer/lib/smtp-connection');
const MailComposer = require('nodemailer/lib/mail-composer');

let transporter = null;

const TIMEOUTS = { connectionTimeout: 20000, greetingTimeout: 20000, socketTimeout: 60000 };

function normalizeFingerprint(value) {
  return String(value || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
}

function readConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 25);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = (process.env.MAIL_FROM || user).trim();
  const authEnv = String(process.env.SMTP_AUTH || '').trim().toLowerCase();
  const useAuth = authEnv ? authEnv !== 'false' : Boolean(pass);

  const missing = [];
  if (!host) missing.push('SMTP_HOST');
  if (!from) missing.push('MAIL_FROM');
  if (useAuth && !user) missing.push('SMTP_USER');
  if (useAuth && !pass) missing.push('SMTP_PASS');
  if (missing.length) {
    throw new Error(`Mail settings missing in backend/.env: ${missing.join(', ')}`);
  }
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`SMTP_PORT is not a valid port: "${process.env.SMTP_PORT}"`);
  }

  const legacyTls = String(process.env.SMTP_LEGACY_TLS || '').trim().toLowerCase() === 'true';
  const pinnedCert = normalizeFingerprint(process.env.SMTP_PINNED_CERT_SHA256);
  if (process.env.SMTP_PINNED_CERT_SHA256 && pinnedCert.length !== 64) {
    throw new Error('SMTP_PINNED_CERT_SHA256 must be a SHA-256 fingerprint (64 hex characters)');
  }
  return { host, port, user, pass, from, useAuth, legacyTls, pinnedCert };
}

// TLS 1.0 is refused by Node/OpenSSL 3 unless these are set. Certificate checking is NOT changed here.
function legacyTlsOptions() {
  return {
    minVersion: 'TLSv1',
    ciphers: 'DEFAULT@SECLEVEL=0',
    secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
  };
}

// Normal path: nodemailer with full certificate checking (used when no pin is configured).
function getTransporter() {
  if (transporter) return transporter;
  const cfg = readConfig();
  const implicitTls = cfg.port === 465;
  const options = {
    host: cfg.host,
    port: cfg.port,
    secure: implicitTls,       // 465 = TLS from the start
    requireTLS: !implicitTls,  // 25 / 587 = must upgrade with STARTTLS, never send in plain text
    ...(cfg.useAuth ? { auth: { user: cfg.user, pass: cfg.pass } } : {}),
    ...TIMEOUTS,
  };
  if (cfg.legacyTls) {
    options.tls = legacyTlsOptions();
    console.warn('⚠️ [MAIL] Legacy TLS 1.0 is ON (temporary, ask IT to enable TLS 1.2)');
  }
  transporter = nodemailer.createTransport(options);
  return transporter;
}

// ---- Pinned-certificate path -------------------------------------------------------------
// The server certificate cannot be verified normally (self-issued, name does not match the host).
// So the chain/name checks are replaced by ONE stricter check: the certificate must be exactly the
// pinned one. The check runs after STARTTLS and before login, so the password never reaches a
// server that fails it. If anything is unclear, it fails closed.

function connectPinned(cfg) {
  return new Promise((resolve, reject) => {
    const conn = new SMTPConnection({
      host: cfg.host,
      port: cfg.port,
      secure: false,
      requireTLS: true, // never continue in plain text
      tls: { ...(cfg.legacyTls ? legacyTlsOptions() : {}), rejectUnauthorized: false, servername: cfg.host },
      ...TIMEOUTS,
    });

    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { conn.close(); } catch { /* already closed */ }
      reject(err);
    };
    conn.on('error', fail);

    conn.connect(() => {
      if (settled) return;
      const socket = conn._socket;
      const cert = socket && typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate() : null;
      const seen = cert ? normalizeFingerprint(cert.fingerprint256) : '';
      if (!conn.secure || !seen) {
        return fail(new Error('Mail connection is not encrypted or the server sent no certificate; nothing was sent'));
      }
      if (seen !== cfg.pinnedCert) {
        return fail(new Error(`Mail server certificate does not match the pinned one (got ${seen.slice(0, 16)}...); nothing was sent`));
      }
      settled = true;
      resolve(conn);
    });
  });
}

function loginPinned(conn, cfg) {
  if (!cfg.useAuth) return Promise.resolve(); // no-login mode (SMTP_AUTH=false)
  return new Promise((resolve, reject) => {
    conn.login({ user: cfg.user, pass: cfg.pass }, (err) => (err ? reject(err) : resolve()));
  });
}

function sendOnConnection(conn, envelope, stream) {
  return new Promise((resolve, reject) => {
    conn.send(envelope, stream, (err, info) => (err ? reject(err) : resolve(info)));
  });
}

async function sendPinned(cfg, mail) {
  const compiled = new MailComposer(mail).compile();
  const envelope = compiled.getEnvelope();
  const messageId = compiled.messageId();
  const conn = await connectPinned(cfg);
  try {
    await loginPinned(conn, cfg);
    const info = await sendOnConnection(conn, envelope, compiled.createReadStream());
    return { messageId, accepted: info.accepted || [], rejected: info.rejected || [] };
  } finally {
    try { conn.quit(); } catch { /* connection already gone */ }
  }
}

/**
 * The From header with another display name: the address stays the one in MAIL_FROM, only the name shown changes.
 * An empty or missing name keeps MAIL_FROM as it is. The name is cleaned (no line breaks, quotes or angle brackets).
 * @param {string} from   MAIL_FROM, "Name <a@x.com>" or "a@x.com"
 * @param {string} [name] display name for one job (jobs.<id>.fromName in config/autoJobs.json)
 */
function senderWithName(from, name) {
  const clean = String(name || '').replace(/[\r\n\t<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!clean) return from;
  const match = /<([^>]+)>/.exec(from);
  return { name: clean, address: (match ? match[1] : from).trim() };
}

// Accepts a string ("a@x.com, b@x.com") or an array; returns clean, unique addresses.
function toAddressList(value) {
  const parts = Array.isArray(value) ? value : String(value || '').split(/[;,]/);
  const seen = new Set();
  const list = [];
  for (const part of parts) {
    const addr = String(part || '').trim();
    if (!addr || seen.has(addr.toLowerCase())) continue;
    seen.add(addr.toLowerCase());
    list.push(addr);
  }
  return list;
}

/**
 * Send one email.
 * @param {{ to: string|string[], cc?: string|string[], bcc?: string|string[], subject: string, html?: string, text?: string, fromName?: string,
 *           attachments?: { filename: string, content: Buffer, cid?: string, contentType?: string, contentDisposition?: string }[] }} message
 * attachments: with a cid, the file is an inline image shown through <img src="cid:..."> in the html.
 * bcc: hidden copy; receives the mail but is not shown in the message headers.
 * fromName: display name of the sender for this mail (the address stays MAIL_FROM); without it MAIL_FROM is used as it is.
 * @returns {Promise<{ messageId: string, accepted: string[], rejected: string[] }>}
 */
async function sendMail({ to, cc, bcc, subject, html, text, attachments, fromName }) {
  const toList = toAddressList(to);
  const ccList = toAddressList(cc);
  const bccList = toAddressList(bcc);
  if (!toList.length) throw new Error('sendMail: at least one "to" address is required');
  if (!subject) throw new Error('sendMail: subject is required');

  const cfg = readConfig();
  const mail = {
    from: senderWithName(cfg.from, fromName),
    to: toList,
    cc: ccList.length ? ccList : undefined,
    bcc: bccList.length ? bccList : undefined,
    subject,
    html,
    text,
    attachments: attachments && attachments.length ? attachments : undefined,
  };

  let result;
  if (cfg.pinnedCert) {
    console.warn('⚠️ [MAIL] Pinned-certificate mode is ON (temporary, ask IT for a valid certificate and TLS 1.2)');
    result = await sendPinned(cfg, mail);
  } else {
    const info = await getTransporter().sendMail(mail);
    result = { messageId: info.messageId, accepted: info.accepted || [], rejected: info.rejected || [] };
  }

  console.log(`📧 [MAIL SENT] "${subject}" → to ${toList.length}, cc ${ccList.length}, bcc ${bccList.length} (${result.messageId})`);
  return result;
}

// Checks that the server answers and accepts the login, without sending anything.
async function verifyConnection() {
  const cfg = readConfig();
  if (cfg.pinnedCert) {
    const conn = await connectPinned(cfg);
    try {
      await loginPinned(conn, cfg);
    } finally {
      try { conn.quit(); } catch { /* connection already gone */ }
    }
    return true;
  }
  await getTransporter().verify();
  return true;
}

module.exports = { sendMail, verifyConnection, toAddressList, senderWithName };
