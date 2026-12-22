/**
 * Line chart as a PNG image for emails (mail clients cannot run chart scripts).
 *
 * Look follows the Kitco "30 Day Silver" chart: one blue line, light grid on both axes, price labels
 * on the left and right, a "USD per ounce" axis title, rotated (vertical) x labels and a small legend.
 * Built by hand as an SVG and rasterised with resvg at 2x so it stays sharp on high-density screens.
 * Dates sit on a true calendar axis, so weekends and holidays show as gaps in the data, not as
 * stretched lines. Each recorded value is written next to its point (see chooseValueLabels): every point on the
 * short charts, only the highest point of each month on the 1 Year chart. A label is never placed on top of
 * another label or on the line.
 */
const { Resvg } = require('@resvg/resvg-js');
const { SILVER } = require('../jobs/mailTheme'); // every colour of the chart (SILVER look of the silver mail)
const { MONTHS_SHORT: MONTHS } = require('../jobs/thaiTime');

const WIDTH = 430;
const PAD = { left: 58, right: 44, top: 12 };
const PLOT_HEIGHT = 144;
const LINE = SILVER.ACCENT; // the chart line: same blue as the chart titles in the mail
const INK = SILVER.TEXT;
const MUTED = SILVER.TEXT_MUTED;
const GRID = SILVER.CHART_GRID;
const FRAME = SILVER.CHART_FRAME;
const HALO = SILVER.CHART_HALO;
const FONT = SILVER.CHART_FONT;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_DAYS = 7; // the 1 Week chart shows the last 7 Mon-Fri dates (7 slots, no weekend slots)
const WEEKEND_LINE_WIDTH = 0.75; // month chart: the line over a Saturday or Sunday is drawn thinner than the weekday line (1.75)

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

// x labels for the calendar month chart: every day number 1..last day of the month, written horizontally on one row
// (the chart must be about 600px wide so two-digit numbers do not touch).
// Only days 1, 5, 10 ... 25 and the last day get a grid line, so 31 lines do not crowd the plot.
function monthDayLabels(daysInMonth) {
  return Array.from({ length: daysInMonth }, (_, i) => {
    const d = i + 1;
    return { offset: i, text: String(d), grid: d === 1 || d === daysInMonth || (d % 5 === 0 && d <= 25), flat: true };
  });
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

// ---- value labels: the recorded London Fix written next to its point ----
const VALUE_SIZE = 9;
const VALUE_W = 25; // width of "42.68" at 9px, with a little spare
const VALUE_H = 9;
const VALUE_GAP = 4; // distance between a point and its label
const VALUE_MARGIN = 1.5; // minimum free space around a label
const VALUE_ORANGE = SILVER.CHART_VALUE; // dark orange: clearly different from the blue line
const PEAK_WINDOW_PX = 14; // a standout peak/dip is the highest/lowest point within this many px either side
const MAX_PEAK_LABELS = 18;
const VALUE_HEADROOM_PX = 15; // free space kept above the highest and below the lowest point
// Label positions to try, best first. A rising line leaves room above-left and below-right, a falling line the opposite.
const SLOT_ORDER = {
  peak: ['aboveC', 'aboveL', 'aboveR', 'belowC', 'belowL', 'belowR'],
  valley: ['belowC', 'belowR', 'belowL', 'aboveC', 'aboveR', 'aboveL'],
  rise: ['aboveL', 'belowR', 'aboveC', 'belowC', 'aboveR', 'belowL'],
  fall: ['aboveR', 'belowL', 'aboveC', 'belowC', 'aboveL', 'belowR'],
};

// How far a peak stands above the lowest ground that separates it from a higher point (sign -1 = dips).
function prominence(values, i, sign) {
  const v = values[i] * sign;
  let leftBase = v;
  for (let j = i - 1; j >= 0; j--) {
    const w = values[j] * sign;
    if (w > v) break;
    if (w < leftBase) leftBase = w;
  }
  let rightBase = v;
  for (let j = i + 1; j < values.length; j++) {
    const w = values[j] * sign;
    if (w > v) break;
    if (w < rightBase) rightBase = w;
  }
  return v - Math.max(leftBase, rightBase);
}

// Last resort for the short charts when a steep line leaves no room next to a point: the label sits a bit further away.
const FAR_SLOTS = ['aboveR2', 'aboveL2', 'belowR2', 'belowL2', 'aboveC2', 'belowC2', 'aboveR3', 'aboveL3', 'belowR3', 'belowL3', 'aboveC3', 'belowC3'];
const VALUE_FAR_GAP = { 2: 12, 3: 21 };

function slotRect(p, slot) {
  const above = slot.startsWith('above');
  const level = slot.length > 6 ? slot.charAt(6) : '';
  const gap = level ? VALUE_FAR_GAP[level] : VALUE_GAP;
  const y1 = above ? p.py - gap : p.py + gap + VALUE_H;
  const side = slot.charAt(5);
  let x0;
  let anchor;
  let tx;
  if (side === 'C') { x0 = p.px - VALUE_W / 2; anchor = 'middle'; tx = p.px; }
  else if (side === 'L') { x0 = p.px + 1 - VALUE_W; anchor = 'end'; tx = p.px; } // label sits left of the point
  else { x0 = p.px - 1; anchor = 'start'; tx = p.px; } // label sits right of the point
  return { x0, x1: x0 + VALUE_W, y0: y1 - VALUE_H, y1, anchor, tx, ty: y1 - 1 };
}

const rectsTouch = (a, b) => a.x0 < b.x1 + VALUE_MARGIN && a.x1 > b.x0 - VALUE_MARGIN && a.y0 < b.y1 + VALUE_MARGIN && a.y1 > b.y0 - VALUE_MARGIN;

// True when the line (straight segments between the points, left to right) passes through the rectangle.
function lineCrosses(rect, pts) {
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (b.px < rect.x0 - 1 || a.px > rect.x1 + 1) continue;
    const from = Math.max(a.px, rect.x0 - 1);
    const to = Math.min(b.px, rect.x1 + 1);
    for (let px = from; px <= to + 0.001; px += 1) {
      const t = b.px === a.px ? 0 : (px - a.px) / (b.px - a.px);
      const py = a.py + (b.py - a.py) * t;
      if (py >= rect.y0 - 1 && py <= rect.y1 + 1) return true;
    }
  }
  return false;
}

/**
 * Picks which points get a value label and where it goes, so nothing overlaps.
 * @param {{px:number, py:number, value:number}[]} pts points in pixel coordinates, left to right
 * @param {{left:number, right:number, top:number, bottom:number}} box area a label may use
 * @param {'all'|'peaks'} mode 'all': try every point (peaks and dips first). 'peaks': only the points in `wanted`, highest first
 *        (at most MAX_PEAK_LABELS); without `wanted` the standout peaks by prominence plus the latest point.
 * @param {number[]} [wanted] 'peaks' mode: indexes of the points to label (the 1 Year chart passes the highest point of each month)
 * @returns {{ labels: {index:number, text:string, anchor:string, x:number, y:number}[], skipped: number }}
 */
function chooseValueLabels(pts, box, mode, wanted) {
  const n = pts.length;
  const values = pts.map((p) => p.value);
  const info = pts.map((p, i) => {
    const v = values[i];
    const prev = i > 0 ? values[i - 1] : null;
    const next = i < n - 1 ? values[i + 1] : null;
    let isMax = true;
    let isMin = true;
    for (let j = 0; j < n; j++) {
      if (Math.abs(pts[j].px - p.px) > PEAK_WINDOW_PX) continue;
      if (values[j] > v) isMax = false;
      if (values[j] < v) isMin = false;
    }
    const peak = isMax ? prominence(values, i, 1) : -1;
    const dip = isMin ? prominence(values, i, -1) : -1;
    const score = mode === 'peaks' ? peak : Math.max(peak, dip); // 'peaks' mode ignores dips
    let kind;
    if (mode === 'peaks') kind = peak >= dip ? 'peak' : 'valley'; // the latest value may be a dip; it only picks the label side
    else if ((prev === null || v >= prev) && (next === null || v >= next)) kind = 'peak';
    else if ((prev === null || v <= prev) && (next === null || v <= next)) kind = 'valley';
    else kind = prev < v ? 'rise' : 'fall';
    return { kind, score };
  });

  const byScore = pts.map((_, i) => i).sort((a, b) => info[b].score - info[a].score || a - b);
  const place = (order) => {
    const placed = [];
    const labels = [];
    let skipped = 0;
    for (const i of order) {
      if (mode === 'peaks' && labels.length >= MAX_PEAK_LABELS) break;
      const p = pts[i];
      let chosen = null;
      for (const slot of mode === 'all' || wanted ? SLOT_ORDER[info[i].kind].concat(FAR_SLOTS) : SLOT_ORDER[info[i].kind]) {
        let r = slotRect(p, slot);
        // A label that sticks out past the left or right edge (first or last point) is moved inside instead of being dropped.
        if (r.x0 < box.left) { const x0 = box.left; r = { ...r, x0, x1: x0 + VALUE_W, anchor: 'start', tx: x0 + 1 }; }
        else if (r.x1 > box.right) { const x1 = box.right; r = { ...r, x0: x1 - VALUE_W, x1, anchor: 'end', tx: x1 - 1 }; }
        if (r.y0 < box.top || r.y1 > box.bottom) continue;
        if (placed.some((q) => rectsTouch(r, q))) continue;
        if (lineCrosses(r, pts)) continue;
        chosen = r;
        break;
      }
      if (!chosen) { skipped += 1; continue; }
      placed.push(chosen);
      labels.push({ index: i, text: p.value.toFixed(2), anchor: chosen.anchor, x: chosen.tx, y: chosen.ty });
    }
    return { labels, skipped };
  };

  if (mode === 'peaks' && wanted) {
    // One label per wanted point (a month's highest), highest value first, always above the point.
    for (const i of wanted) info[i].kind = 'peak';
    return place([...wanted].sort((a, b) => values[b] - values[a] || a - b));
  }
  if (mode === 'peaks') {
    // Standout peaks only (no dips), most prominent first; the latest value is always wanted.
    const order = byScore.filter((i) => info[i].score > 0 && i !== n - 1);
    order.unshift(n - 1);
    return place(order);
  }
  // Every point: try a few orders (peaks first, left to right, right to left, steepest first) and keep the one that places most labels.
  const steep = pts.map((_, i) => i).sort((a, b) => Math.abs(pts[b].py - (pts[b - 1] || pts[b]).py) - Math.abs(pts[a].py - (pts[a - 1] || pts[a]).py) || a - b);
  const orders = [byScore, pts.map((_, i) => i), pts.map((_, i) => n - 1 - i), steep];
  let best = null;
  for (const order of orders) {
    const result = place(order);
    if (!best || result.skipped < best.skipped) best = result;
    if (!best.skipped) break;
  }
  return best;
}

/**
 * @param {{ days: {day:string,value:number}[], lastDay: string, spanDays?: number, mode: 'days'|'months'|'weekdays'|'month',
 *           width?: number, plotHeight?: number, valueLabels?: boolean }} options
 *   days: one value per calendar day, any length.
 *   'days': the Mon-Fri dates inside the last `spanDays` calendar days up to lastDay, one slot per weekday
 *           (no weekend slots, like the Kitco chart); labelled every 2nd weekday.
 *   'weekdays': the last 7 Mon-Fri dates up to lastDay, one slot per weekday, date labels like '15Sep' (all x labels are drawn vertical).
 *   'month': the calendar month that contains lastDay, day 1 to its last day (every day number labelled, horizontal on one row); the line stops at lastDay.
 *   'months': the last `spanDays` calendar days up to lastDay on a calendar axis, labelled by month.
 *   width: image width in px (default 430); plotHeight: height of the plot area in px (default 144)
 *   valueLabels (default true): write the recorded value next to its point. 'weekdays' and 'month' label every point,
 *   the 1 Year chart only the highest point of each month. Labels never overlap each other or the line.
 * @returns {Buffer} PNG, 2x pixel density. Its `skippedLabels` property counts points that wanted a label but found no free spot.
 */
function renderSilverChart({ days, lastDay, spanDays = 30, mode, width = WIDTH, plotHeight = PLOT_HEIGHT, valueLabels = true }) {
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
  } else if (mode === 'month') {
    startDay = `${lastDay.slice(0, 8)}01`;
    span = new Date(Date.UTC(Number(lastDay.slice(0, 4)), Number(lastDay.slice(5, 7)), 0)).getUTCDate(); // day 0 of next month = last day of this one
    offsetOf = (day) => dayOffset(startDay, day);
    labels = monthDayLabels(span);
  } else {
    span = spanDays;
    startDay = isoDay(utc(lastDay) - (span - 1) * DAY_MS);
    offsetOf = (day) => dayOffset(startDay, day);
    labels = monthLabels(startDay, lastDay);
  }
  const points = days.filter((d) => d.day <= lastDay && offsetOf(d.day) >= 0);
  if (!points.length) throw new Error('renderSilverChart: no points in the window');

  const values = points.map((p) => p.value);
  // With value labels, keep ~15px of free space above the highest and below the lowest point so their labels fit inside the frame.
  const vMin = Math.min(...values);
  const vMax = Math.max(...values);
  const headroom = valueLabels && vMax > vMin ? (VALUE_HEADROOM_PX / (plotHeight - 2 * VALUE_HEADROOM_PX)) * (vMax - vMin) : 0;
  const { ticks, low, high } = niceTicks(vMin - headroom, vMax + headroom);
  const plotW = width - PAD.left - PAD.right;
  const plotTop = PAD.top;
  const plotBottom = PAD.top + plotHeight;
  const plotRight = width - PAD.right;
  // Every x label is written rotated (-90 deg), so the room below the plot follows the longest label. Month day numbers are horizontal.
  const labelText = (l) => l.text;
  const labelRoom = mode === 'month' ? 24 : Math.ceil(Math.max(...labels.map((l) => labelText(l).length)) * 5.9) + 12;
  const height = plotBottom + labelRoom + 26; // + legend row
  const x = (offset) => PAD.left + (span > 1 ? (offset / (span - 1)) * plotW : plotW);
  const y = (value) => plotTop + (1 - (value - low) / (high - low)) * plotHeight;

  const text = (px, py, anchor, label, extra = '', size = 10.5) => `<text x="${px}" y="${py}" text-anchor="${anchor}" font-size="${size}" fill="${MUTED}"${extra}>${label}</text>`;

  const horizontal = ticks.map((t) => {
    const ty = y(t).toFixed(1);
    return `<line x1="${PAD.left}" y1="${ty}" x2="${plotRight}" y2="${ty}" stroke="${GRID}" stroke-width="1"/>`
      + text(PAD.left - 6, (y(t) + 3.5).toFixed(1), 'end', t.toFixed(2))
      + text(plotRight + 6, (y(t) + 3.5).toFixed(1), 'start', t.toFixed(2));
  }).join('');
  const vertical = labels.map((l) => {
    const lx = x(l.offset).toFixed(1);
    const grid = l.grid === false ? '' : `<line x1="${lx}" y1="${plotTop}" x2="${lx}" y2="${plotBottom}" stroke="${GRID}" stroke-width="1"/>`;
    if (l.flat) return grid + text(lx, plotBottom + 14, 'middle', labelText(l), '', 10);
    return grid + text(lx, plotBottom + 6, 'end', labelText(l), ` transform="rotate(-90 ${lx} ${plotBottom + 6})" dy="0.35em"`);
  }).join('');

  // The line is drawn in runs of equal width. On the month chart a segment that touches a Saturday or Sunday (Fri to Mon) is thin.
  const touchesWeekend = (fromDay, toDay) => {
    for (let ms = utc(fromDay); ms <= utc(toDay); ms += DAY_MS) {
      const weekday = new Date(ms).getUTCDay();
      if (weekday === 0 || weekday === 6) return true;
    }
    return false;
  };
  const at = (p) => `${x(offsetOf(p.day)).toFixed(1)} ${y(p.value).toFixed(1)}`;
  const runs = [];
  for (let i = 1; i < points.length; i++) {
    const thin = mode === 'month' && touchesWeekend(points[i - 1].day, points[i].day);
    const last = runs[runs.length - 1];
    if (last && last.thin === thin) last.d += ` L${at(points[i])}`;
    else runs.push({ thin, d: `M${at(points[i - 1])} L${at(points[i])}` });
  }
  const linePaths = runs.map((r) => `<path d="${r.d}" fill="none" stroke="${LINE}" stroke-width="${r.thin ? WEEKEND_LINE_WIDTH : 1.75}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');

  // Value labels: the line's points in pixels, then the label positions that do not overlap.
  const pixelPoints = points.map((p) => ({ px: x(offsetOf(p.day)), py: y(p.value), value: p.value }));
  const labelAll = mode === 'weekdays' || mode === 'month';
  // 1 Year chart: the highest point of each calendar month gets the label (the first month may be partial).
  let monthHighs;
  if (!labelAll) {
    const best = new Map();
    points.forEach((p, i) => {
      const key = p.day.slice(0, 7);
      if (!best.has(key) || p.value > points[best.get(key)].value) best.set(key, i);
    });
    monthHighs = [...best.values()];
  }
  const { labels: valueTexts, skipped } = valueLabels // one point (first working day of a month) gets its label too
    ? chooseValueLabels(pixelPoints, { left: PAD.left - 3, right: plotRight + 3, top: 2, bottom: plotBottom - 1 }, labelAll ? 'all' : 'peaks', monthHighs)
    : { labels: [], skipped: 0 };
  const dotted = labelAll ? pixelPoints : valueTexts.map((l) => pixelPoints[l.index]);
  const dots = dotted.map((p) => `<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="2.2" fill="${LINE}" stroke="${HALO}" stroke-width="1"/>`).join('');
  const valueSvg = valueTexts.map((l) => `<text x="${l.x.toFixed(1)}" y="${l.y.toFixed(1)}" text-anchor="${l.anchor}" font-size="${VALUE_SIZE}" font-weight="normal" fill="${VALUE_ORANGE}" stroke="${HALO}" stroke-width="2.5" stroke-linejoin="round" paint-order="stroke">${l.text}</text>`).join('');
  const axisTitle = `<text x="13" y="${(plotTop + plotHeight / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="bold" fill="${INK}" transform="rotate(-90 13 ${(plotTop + plotHeight / 2).toFixed(1)})">USD per ounce</text>`;
  const legendY = height - 9;
  const legendX = width / 2 - 34;
  const legend = `<line x1="${legendX}" y1="${legendY - 3.5}" x2="${legendX + 18}" y2="${legendY - 3.5}" stroke="${LINE}" stroke-width="1.75"/>`
    + `<text x="${legendX + 24}" y="${legendY}" font-size="10.5" fill="${MUTED}">London Fix</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">`
    + `<rect width="${width}" height="${height}" fill="${SILVER.PAGE_BG}"/>${horizontal}${vertical}`
    + `<rect x="${PAD.left}" y="${plotTop}" width="${plotW}" height="${plotHeight}" fill="none" stroke="${FRAME}" stroke-width="1"/>`
    + (points.length > 1 ? linePaths : `<circle cx="${x(offsetOf(points[0].day)).toFixed(1)}" cy="${y(points[0].value).toFixed(1)}" r="2" fill="${LINE}"/>`)
    + `${dots}${valueSvg}${axisTitle}${legend}</svg>`;

  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: width * 2 },
    font: { loadSystemFonts: true, defaultFontFamily: 'Arial' },
  }).render().asPng();
  png.skippedLabels = skipped;
  return png;
}

module.exports = { renderSilverChart, lastWeekdays, weekdaysBetween, WEEK_DAYS };
