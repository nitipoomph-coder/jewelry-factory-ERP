/**
 * Job: Silver rate mail (08:00 Thailand time).
 *
 * Reads the 08:00 (TH) silver price from Kitco and emails it to the recipients in
 * config/autoJobs.json -> jobs.silverRate (to / cc / bcc).
 * Data boundary: Kitco read + email only. No database access yet (the price INSERT is a later step).
 * Weekends (Thai date) are skipped because the market is closed.
 */
const { getSilverAt0800Thai } = require('../services/silverPriceService');
const { sendMail } = require('../services/mailService');
const { resolveRecipients } = require('./jobConfig');

const id = 'silverRate';
const label = 'Silver Rate Mail';
// Steps shown on the Auto Jobs page after the automatic "Scheduled time" step
const steps = [
  { key: 'price', label: 'Read Kitco price' },
  { key: 'send', label: 'Send mail' },
  { key: 'accepted', label: 'Mail server accepted' },
];

function formatInZone(isoUtc, timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  }).format(new Date(isoUtc));
}

function money(value) {
  return value.toFixed(2);
}

function isWeekend(dateThai) {
  const day = new Date(`${dateThai}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function buildEmail(price, { test = false } = {}) {
  const thaiTime = formatInZone(price.stampUtc, 'Asia/Bangkok');
  const nyTime = formatInZone(price.stampUtc, 'America/New_York');
  const subject = `${test ? '[TEST] ' : ''}Silver Rate 08:00 (TH) ${price.dateThai} - ${money(price.open)} USD/Oz`;

  const rows = [
    ['Silver Rate at 08:00 (TH)', `${money(price.open)} USD/Oz`],
    ['Thailand time', thaiTime],
    ['New York time', nyTime],
    ['Hour 08:00-09:00 (TH) High', money(price.high)],
    ['Hour 08:00-09:00 (TH) Low', money(price.low)],
    ['Hour 08:00-09:00 (TH) Close', money(price.close)],
    ['Source', 'Kitco (hourly archive)'],
  ];
  if (price.partial) rows.push(['Note', 'Hour not finished yet; High/Low/Close may still change']);

  const intro = test ? 'This is a TEST email.' : '';
  const cell = 'padding:6px 12px;border:1px solid #cccccc;font-family:Arial,sans-serif;font-size:14px;';
  const html = [
    intro ? `<p style="font-family:Arial,sans-serif;font-size:14px;">${intro}</p>` : '',
    '<table style="border-collapse:collapse;">',
    ...rows.map(([label, value]) =>
      `<tr><td style="${cell}font-weight:bold;">${label}</td><td style="${cell}">${value}</td></tr>`),
    '</table>',
    `<p style="font-family:Arial,sans-serif;font-size:12px;">Check on Kitco: <a href="${price.sourceUrl}">${price.sourceUrl}</a></p>`,
  ].filter(Boolean).join('\n');

  const text = [
    intro,
    intro ? '' : null,
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    `Check on Kitco: ${price.sourceUrl}`,
  ].filter((line) => line !== null).join('\n');

  return { subject, html, text };
}

/**
 * @param {{ jobConfig: object, allowedDomains: string[], dateThai: string, report?: (stepKey: string, state: 'active'|'done'|'failed') => void,
 *           test?: boolean, dryRun?: boolean, overrides?: { to?: any, cc?: any, bcc?: any } }} ctx
 * @returns {Promise<{ status: 'ok'|'skipped'|'dry-run', message: string, price?: object, email?: object,
 *           recipientLists: { to: string[], cc: string[], bcc: string[] }, recipientResults?: object[], data?: object }>}
 *   Throws when the run failed and may be retried.
 */
async function run({ jobConfig, allowedDomains, dateThai, report = () => {}, test = false, dryRun = false, overrides = {} }) {
  const recipientLists = resolveRecipients({ ...jobConfig, ...overrides }, allowedDomains);

  if (isWeekend(dateThai)) {
    return { status: 'skipped', message: `Weekend (${dateThai}), Kitco market closed`, recipientLists };
  }

  report('price', 'active');
  const price = await getSilverAt0800Thai(dateThai); // a throw here leaves "price" as the failed step
  report('price', 'done');
  const email = buildEmail(price, { test });

  if (dryRun) {
    return { status: 'dry-run', message: `Price ${money(price.open)} USD/Oz (not sent)`, price, email, recipientLists };
  }

  report('send', 'active');
  const result = await sendMail({ ...recipientLists, subject: email.subject, html: email.html, text: email.text });
  report('send', 'done');

  // Nothing accepted -> failure (safe to retry). Some accepted -> the mail went out, never retry (would duplicate).
  if (!result.accepted.length) {
    report('accepted', 'failed');
    throw new Error(`Mail server rejected every address: ${result.rejected.join(', ')}`);
  }
  report('accepted', 'done');

  const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
  const recipientResults = ['to', 'cc', 'bcc'].flatMap((field) =>
    recipientLists[field].map((address) => ({ address, field, result: accepted.has(address) ? 'accepted' : 'rejected' })));
  const warning = result.rejected.length ? ` | rejected: ${result.rejected.join(', ')}` : '';
  return {
    status: 'ok',
    message: `Silver ${money(price.open)} USD/Oz sent to ${result.accepted.length} address(es)${warning}`,
    price,
    recipientLists,
    recipientResults,
    data: { price: price.open },
  };
}

module.exports = { id, label, steps, run, buildEmail };
