/**
 * Colours, fonts and the shared HTML pieces of the Auto Jobs mails. The ONLY place a mail colour is written:
 * job files and services/chartImage.js take their colours from here, by role (scripts/test-mail-colours.js checks it).
 *
 * Two looks, on purpose (decided 2026-12-22, keep both):
 *   REPORT  the table mails in Calibri (Approve Date, Sales Target, Old Pending): navy title band, blue numbers.
 *   SILVER  the silver rate card in Segoe UI with its own greys, and its chart images.
 * The Exchange Rate mail is a REPORT mail; its chart images take FX_CHART (the look of the silver rate chart).
 * Mails are written for Outlook desktop: tables and inline styles only.
 */
const { esc } = require('./mailFormat');

const WHITE = '#ffffff';

const REPORT = {
  FONT: 'font-family:Calibri,Tahoma,Arial,sans-serif;',
  PAGE_BG: WHITE,
  TEXT: '#1f2933', // labels and body text
  TEXT_MUTED: '#4f5b69', // footer, secondary text, dark enough to read on white
  HEADING: '#1f3864', // navy: title band background, customer codes and total labels
  HEADING_TEXT: WHITE, // text on the navy band
  BORDER: '#d0d7e2', // table frame and column lines
  ROW_RULE: '#e6ebf2', // hairline between rows
  HEADER_ROW_BG: '#eef1f6', // column heading row, lighter than the Total row
  TOTAL_ROW_BG: '#d3e0f2', // the Total row
  NUMBER: '#0b5cad', // numbers: a clear blue that stands out from the dark grey labels
  ROW_TEXT: '#000000', // customer rows of the Approve Date table (code, numbers, currency signs): black, small (reader asked 2026-12-24)
  LIST_GRID: '#000000', // frame and lines of the BBC order list under the Approve Date table: black, like the table the reader sent
  LIST_HEAD_BG: '#ddebf7', // heading row of that list: light blue
  ALERT: '#c00000', // "no new orders" line and negative balances: red like the legacy mails
  // Old Pending status cell (legacy form: green from 85 %, orange from 50 %, otherwise red), dark enough for white text
  STATUS_GOOD: '#4d7c0f',
  STATUS_WARN: '#b45309',
  STATUS_BAD: '#c00000',
  STATUS_TEXT: WHITE,
};

const SILVER = {
  FONT: "font-family:'Segoe UI',Arial,Helvetica,sans-serif;",
  CHART_FONT: 'Segoe UI, Arial, Helvetica, sans-serif', // SVG font-family attribute
  PAGE_BG: WHITE,
  TEXT: '#1a1a1a',
  TEXT_MUTED: '#5b6270',
  RULE: '#e6e8ec', // lines inside the card
  CARD_BORDER: '#dcdfe4',
  GRID: '#000000', // frame and lines of the baht table: black, like the table the reader sent (RULE is far too faint for a table)
  GRID_FONT: REPORT.FONT, // the baht table is set in Calibri like the reader's own table; the rest of this mail stays Segoe UI
  ACCENT: '#1b4f9c', // chart titles in the mail and the chart line
  UP: '#067647', // price change up
  DOWN: '#b42318', // price change down
  CHART_GRID: '#dcdfe4',
  CHART_FRAME: '#8a8f98',
  CHART_VALUE: '#c2410c', // value labels: dark orange, clearly different from the blue line, contrast about 5:1 on white
  CHART_HALO: WHITE, // outline behind dots and value labels
  PREHEADER: WHITE, // hidden inbox line
};

// Chart images of the Exchange Rate mail (services/exchangeRateChart.js): the look of the silver rate chart (owner, 2026-12-28).
// The mail around them uses REPORT. Each year has ONE colour, for its line and for its numbers, so a reader cannot mix them up.
const FX_CHART = {
  FONT: SILVER.CHART_FONT,
  BG: WHITE,
  TEXT: SILVER.TEXT,
  TEXT_MUTED: SILVER.TEXT_MUTED,
  GRID: SILVER.CHART_GRID,
  FRAME: SILVER.CHART_FRAME,
  THIS_YEAR: SILVER.ACCENT, // this year: blue line, blue numbers
  LAST_YEAR: SILVER.CHART_VALUE, // last year: dark orange line, dark orange numbers
  HALO: SILVER.CHART_HALO, // outline behind dots and numbers
};

const FOOTER_TEXT = 'Sent automatically, please do not reply';

/**
 * A REPORT mail: white page, Calibri, the parts in order, then the footer line. Lines are joined with "\n".
 * @param {string[]} parts  the body (usually one table)
 */
function reportMail(parts) {
  return [
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${REPORT.PAGE_BG}" style="border-collapse:collapse;background:${REPORT.PAGE_BG};"><tr><td align="left" style="padding:16px;${REPORT.FONT}color:${REPORT.TEXT};">`,
    ...parts,
    `<p style="margin:12px 0 0 0;font-size:11px;color:${REPORT.TEXT_MUTED};">${FOOTER_TEXT}</p>`,
    '</td></tr></table>',
  ].join('\n');
}

/** The navy title row of a REPORT table. colspan: number of columns the row spans (omit for a one-column table). */
function titleBand(text, colspan) {
  return `<tr><td${colspan ? ` colspan="${colspan}"` : ''} bgcolor="${REPORT.HEADING}" style="padding:14px 16px;background:${REPORT.HEADING};font-size:20px;font-weight:bold;line-height:1.3;color:${REPORT.HEADING_TEXT};">${esc(text)}</td></tr>`;
}

/** The whole page the Preview button shows: the mail body on white, the subject as the title. */
function previewPage(subject, body) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(subject)}</title><style>body{margin:0;padding:16px;background:${WHITE};}</style></head><body>${body}</body></html>`;
}

module.exports = { REPORT, SILVER, FX_CHART, FOOTER_TEXT, reportMail, titleBand, previewPage };
