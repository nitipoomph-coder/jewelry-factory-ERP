/**
 * Line chart as a PNG image for emails (mail clients cannot run chart scripts).
 *
 * Look follows the Kitco "30 Day Silver" chart: one red line, light grid on both axes, price labels
 * on the left and right, a "USD per ounce" axis title, rotated (vertical) x labels and a small legend.
 * Built by hand as an SVG and rasterised with resvg at 2x so it stays sharp on high-density screens.
 * Dates sit on a true calendar axis, so weekends and holidays show as gaps in the data, not as
 * stretched lines. No dots, no high/low marks.
 */
const { Resvg } = require('@resvg/resvg-js');

const WIDTH = 430;
const PAD = { left: 58, right: 44, top: 12 };
const PLOT_HEIGHT = 144;
const LINE = '#d8231a';
const INK = '#1a1a1a';
const MUTED = '#5b6270';
const GRID = '#dcdfe4';
const FRAME = '#8a8f98';
const FONT = 'Segoe UI, Arial, Helvetica, sans-serif';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_DAYS = 5; // Mon-Fri

const utc = (day) => Date.parse(`${day}T00:00:00Z`);
const dayOffset = (fromDay, day) => Math.round((utc(day) - utc(fromDay)) / DAY_MS);
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// Round axis ticks: at most 6 intervals, step from a fixed list so labels stay readable.
function niceTicks(min, max) {
  const range = Math.max(max - min, 1);
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => range / s <= 6) || 200;
  let low = Math.floor(min / step) * step;
  let high = Math.ceil(max / step) * step;
  // keep the line off the frame: when data touches the first / last tick, add one more step of room
  if (min - low < step * 0.05) low -= step;
  if (high - max < step * 0.05) high += step;
  const ticks = [];
  for (let v = low; v <= high + step / 1000; v += step) ticks.push(Number(v.toFixed(2)));
  return { ticks, low, high };
}

// x labels for the calendar year chart: every month start (January carries the 2-digit year: 'Jan26')
function monthLabels(startDay, lastDay) {
  const labels = [];
  const first = new Date(utc(startDay));
  let year = first.getUTCFullYear();
  let month = first.getUTCMonth() + (first.getUTCDate() === 1 ? 0 : 1);
  for (;;) {
    if (month > 11) { month = 0; year += 1; }
    const day = isoDay(Date.UTC(year, month, 1));
    if (day > lastDay) break;
    labels.push({ offset: dayOffset(startDay, day), text: month === 0 ? `${MONTHS[month]}${String(year).slice(2)}` : MONTHS[month] });
    month += 1;
  }
  return labels;
}

// Monday-to-Friday dates from `fromDay` to `toDay` (both included), oldest first
function weekdaysBetween(fromDay, toDay) {
  const result = [];
  for (let ms = utc(fromDay); ms <= utc(toDay); ms += DAY_MS) {
    const weekday = new Date(ms).getUTCDay();
    if (weekday >= 1 && weekday <= 5) result.push(isoDay(ms));
  }
  return result;
}

const shortDay = (day) => `${Number(day.slice(8, 10))}${MONTHS[Number(day.slice(5, 7)) - 1]}`;

// Day labels like '28Aug'. When the shown labels cross into a new year, the first label of that year
// gets the 2-digit year ('1Jan27') so the reader can tell the years apart; same-year charts have no year.
function dayLabels(items) {
  let prevYear = null;
  return items.map(({ day, offset }) => {
    const year = day.slice(0, 4);
    const text = prevYear !== null && year !== prevYear ? `${shortDay(day)}${year.slice(2)}` : shortDay(day);
    prevYear = year;
    return { offset, text };
  });
}

// The last `count` Monday-to-Friday dates up to `lastDay`, oldest first (weekends are skipped)
function lastWeekdays(lastDay, count) {
  const result = [];
  for (let ms = utc(lastDay); result.length < count; ms -= DAY_MS) {
    const weekday = new Date(ms).getUTCDay();
    if (weekday >= 1 && weekday <= 5) result.unshift(isoDay(ms));
  }
  return result;
}

/**
 * @param {{ days: {day:string,value:number}[], lastDay: string, spanDays?: number, mode: 'days'|'months'|'weekdays',
 *           width?: number, plotHeight?: number }} options
 *   days: one value per calendar day, any length.
 *   'days': the Mon-Fri dates inside the last `spanDays` calendar days up to lastDay, one slot per weekday
 *           (no weekend slots, like the Kitco chart); labelled every 2nd weekday.
 *   'weekdays': the last 5 Mon-Fri dates up to lastDay, one slot per weekday, date labels like '15Sep' (all x labels are drawn vertical).
 *   'months': the last `spanDays` calendar days up to lastDay on a calendar axis, labelled by month.
 *   width: image width in px (default 430); plotHeight: height of the plot area in px (default 144)
 * @returns {Buffer} PNG, 2x pixel density
 */
function renderSilverChart({ days, lastDay, spanDays = 30, mode, width = WIDTH, plotHeight = PLOT_HEIGHT }) {
  let startDay;
  let span;
  let offsetOf;
  let labels;
  if (mode === 'weekdays' || mode === 'days') {
    const slots = mode === 'weekdays'
      ? lastWeekdays(lastDay, WEEK_DAYS)
      : weekdaysBetween(isoDay(utc(lastDay) - (spanDays - 1) * DAY_MS), lastDay);
    const slotOf = new Map(slots.map((day, i) => [day, i]));
    startDay = slots[0];
    span = slots.length;
    offsetOf = (day) => (slotOf.has(day) ? slotOf.get(day) : -1);
    const items = slots.map((day, i) => ({ day, offset: i }));
    labels = dayLabels(mode === 'weekdays' ? items : items.filter((_, i) => (slots.length - 1 - i) % 2 === 0));
  } else {
    span = spanDays;
    startDay = isoDay(utc(lastDay) - (span - 1) * DAY_MS);
    offsetOf = (day) => dayOffset(startDay, day);
    labels = monthLabels(startDay, lastDay);
  }
  const points = days.filter((d) => d.day <= lastDay && offsetOf(d.day) >= 0);
  if (!points.length) throw new Error('renderSilverChart: no points in the window');

  const values = points.map((p) => p.value);
  const { ticks, low, high } = niceTicks(Math.min(...values), Math.max(...values));
  const plotW = width - PAD.left - PAD.right;
  const plotTop = PAD.top;
  const plotBottom = PAD.top + plotHeight;
  const plotRight = width - PAD.right;
  // Every x label is written upright-rotated (-90 deg), so the room below the plot follows the longest label.
  const labelText = (l) => l.text;
  const labelRoom = Math.ceil(Math.max(...labels.map((l) => labelText(l).length)) * 5.9) + 12;
  const height = plotBottom + labelRoom + 26; // + legend row
  const x = (offset) => PAD.left + (span > 1 ? (offset / (span - 1)) * plotW : plotW);
  const y = (value) => plotTop + (1 - (value - low) / (high - low)) * plotHeight;

  const text = (px, py, anchor, label, extra = '') => `<text x="${px}" y="${py}" text-anchor="${anchor}" font-size="10.5" fill="${MUTED}"${extra}>${label}</text>`;

  const horizontal = ticks.map((t) => {
    const ty = y(t).toFixed(1);
    return `<line x1="${PAD.left}" y1="${ty}" x2="${plotRight}" y2="${ty}" stroke="${GRID}" stroke-width="1"/>`
      + text(PAD.left - 6, (y(t) + 3.5).toFixed(1), 'end', t.toFixed(2))
      + text(plotRight + 6, (y(t) + 3.5).toFixed(1), 'start', t.toFixed(2));
  }).join('');
  const vertical = labels.map((l) => {
    const lx = x(l.offset).toFixed(1);
    const grid = `<line x1="${lx}" y1="${plotTop}" x2="${lx}" y2="${plotBottom}" stroke="${GRID}" stroke-width="1"/>`;
    return grid + text(lx, plotBottom + 6, 'end', labelText(l), ` transform="rotate(-90 ${lx} ${plotBottom + 6})" dy="0.35em"`);
  }).join('');

  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(offsetOf(p.day)).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const axisTitle = `<text x="13" y="${(plotTop + plotHeight / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="bold" fill="${INK}" transform="rotate(-90 13 ${(plotTop + plotHeight / 2).toFixed(1)})">USD per ounce</text>`;
  const legendY = height - 9;
  const legendX = width / 2 - 34;
  const legend = `<line x1="${legendX}" y1="${legendY - 3.5}" x2="${legendX + 18}" y2="${legendY - 3.5}" stroke="${LINE}" stroke-width="1.75"/>`
    + `<text x="${legendX + 24}" y="${legendY}" font-size="10.5" fill="${MUTED}">London Fix</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">`
    + `<rect width="${width}" height="${height}" fill="#ffffff"/>${horizontal}${vertical}`
    + `<rect x="${PAD.left}" y="${plotTop}" width="${plotW}" height="${plotHeight}" fill="none" stroke="${FRAME}" stroke-width="1"/>`
    + (points.length > 1 ? `<path d="${path}" fill="none" stroke="${LINE}" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/>` : `<circle cx="${x(offsetOf(points[0].day)).toFixed(1)}" cy="${y(points[0].value).toFixed(1)}" r="2" fill="${LINE}"/>`)
    + `${axisTitle}${legend}</svg>`;

  return new Resvg(svg, {
    fitTo: { mode: 'width', value: width * 2 },
    font: { loadSystemFonts: true, defaultFontFamily: 'Arial' },
  }).render().asPng();
}

module.exports = { renderSilverChart, lastWeekdays, weekdaysBetween, WEEK_DAYS };
