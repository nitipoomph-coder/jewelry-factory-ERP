/**
 * Year-on-year line chart as a PNG image for the Exchange Rate mail (mail clients cannot run chart scripts).
 *
 * The look of the silver rate chart (owner, 2026-12-28): Segoe UI, thin lines, grid both ways, values on both sides, month names
 * turned upright, legend at the bottom.
 * Twelve month slots, Jan to Dec. Two lines, each in ONE colour for the line and its numbers: this year blue, last year dark orange.
 * A month that has no keyed rate is a gap in its line (never a drop to 0). The big chart writes the value of every point of both
 * lines (owner's choice, 2026-12-25): in a month with both years the higher point has its value above, the lower one below, so they
 * never sit on each other. The small charts write only this year's latest value, so they never crowd.
 * Built by hand as an SVG and rasterised with resvg at 2x, like chartImage.js.
 * Colours: jobs/mailTheme.js (FX_CHART). No database, no network.
 */
const { Resvg } = require('@resvg/resvg-js');
const { FX_CHART: C } = require('../jobs/mailTheme');
const { MONTHS_SHORT } = require('../jobs/thaiTime');
const { rateText } = require('./exchangeRateService');

const PAD = { left: 40, right: 40, top: 12, bottom: 58 }; // bottom: upright month names, then the legend
const TITLE_ROOM = 18; // extra room on the left when the chart has an axis title
const TEXT_SIZE = 10.5; // axis numbers, month names, legend
const VALUE_SIZE = 9; // numbers written on the lines
const LINE_WIDTH = 1.75;
const DOT_RADIUS = 2.2;
const TICK_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10];

const decimalsOf = (step) => (String(step).split('.')[1] || '').length;

// Round axis ticks, at most 5 intervals; a little room above and below so the line and its labels stay off the frame.
// plotHeight + roomPx (optional): add whole steps until the highest and lowest points are at least roomPx from the frame,
// so a value written above the top point or below the bottom point still fits inside the plot.
function ticksFor(min, max, plotHeight = 0, roomPx = 0) {
  const range = max - min > 0 ? max - min : Math.max(Math.abs(max) * 0.02, 0.01);
  const step = TICK_STEPS.find((s) => range / s <= 5) || 20;
  let low = Math.floor(min / step) * step;
  let high = Math.ceil(max / step) * step;
  if (min - low < step * 0.25) low -= step;
  if (high - max < step * 0.25) high += step;
  if (low < 0 && min >= 0) low = 0;
  const px = (d) => (d / (high - low)) * plotHeight;
  for (let guard = 0; plotHeight && roomPx && guard < 4 && px(high - max) < roomPx; guard += 1) high += step;
  for (let guard = 0; plotHeight && roomPx && guard < 4 && px(min - low) < roomPx && !(min >= 0 && low - step < 0); guard += 1) low -= step;
  const ticks = [];
  for (let v = low; v <= high + step / 1000; v += step) ticks.push(Number(v.toFixed(6)));
  return { ticks, low, high, decimals: decimalsOf(step) };
}

// Unbroken runs of keyed months: [[{i, v}, ...], ...]
function runsOf(values) {
  const runs = [];
  let current = [];
  values.forEach((v, i) => {
    if (v === null || v === undefined) {
      if (current.length) runs.push(current);
      current = [];
    } else current.push({ i, v });
  });
  if (current.length) runs.push(current);
  return runs;
}

/**
 * @param {{ thisYear: { label: string, values: (number|null)[] }, lastYear: { label: string, values: (number|null)[] },
 *           width: number, plotHeight: number, allValues?: boolean, axisTitle?: string }} args
 *   values: twelve numbers (Jan ... Dec), null = not keyed. allValues: write every point of both lines (big chart), else only
 *   this year's latest. axisTitle: written upright at the left edge (none when empty).
 * @returns {Buffer|null} the PNG, or null when neither year has a single keyed month (the mail leaves the chart out)
 */
function renderYearChart({ thisYear, lastYear, width, plotHeight, allValues = false, axisTitle = '' }) {
  const all = [...thisYear.values, ...lastYear.values].filter((v) => v !== null && v !== undefined);
  if (!all.length) return null;

  const { ticks, low, high, decimals } = ticksFor(Math.min(...all), Math.max(...all), plotHeight, allValues ? VALUE_SIZE + 8 : 0);
  const left = PAD.left + (axisTitle ? TITLE_ROOM : 0);
  const plotW = width - left - PAD.right;
  const plotTop = PAD.top;
  const plotBottom = plotTop + plotHeight;
  const height = plotBottom + PAD.bottom;
  const slot = plotW / 12;
  const x = (i) => left + slot * (i + 0.5);
  const y = (v) => plotBottom - ((v - low) / (high - low)) * plotHeight;

  const places = Math.max(2, decimals);
  const muted = (tx, ty, anchor, text, extra = '') => `<text x="${tx}" y="${ty}" text-anchor="${anchor}" font-size="${TEXT_SIZE}" fill="${C.TEXT_MUTED}"${extra}>${text}</text>`;
  const rule = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${C.GRID}" stroke-width="1"/>`;
  const gridRows = ticks.map((t) => {
    const py = Number(y(t).toFixed(1));
    return rule(left, py, left + plotW, py)
      + muted(left - 6, py + 3.5, 'end', t.toFixed(places))
      + muted(left + plotW + 6, py + 3.5, 'start', t.toFixed(places));
  }).join('');
  const gridMonths = MONTHS_SHORT.map((m, i) => {
    const px = x(i).toFixed(1);
    return rule(px, plotTop, px, plotBottom)
      + muted(px, plotBottom + 6, 'end', m, ` dy="0.35em" transform="rotate(-90 ${px} ${plotBottom + 6})"`);
  }).join('');
  const middle = plotTop + plotHeight / 2;
  const title = axisTitle
    ? `<text x="13" y="${middle}" text-anchor="middle" font-size="11" font-weight="bold" fill="${C.TEXT}" transform="rotate(-90 13 ${middle})">${axisTitle}</text>`
    : '';

  const line = (values, colour) => runsOf(values).map((run) => {
    const path = run.length > 1
      ? `<polyline points="${run.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="${LINE_WIDTH}" stroke-linejoin="round" stroke-linecap="round"/>`
      : '';
    const dots = run.map((p) => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${DOT_RADIUS}" fill="${colour}" stroke="${C.HALO}" stroke-width="1"/>`).join('');
    return path + dots;
  }).join('');

  // Point values. Big chart: in a month with both years the higher point's value goes above, the lower one's below (a tie: this year
  // above); in a month with one year the value goes below a low point of its own line, else above. Small chart: above, or below when
  // the line comes down into the point or last year's point sits just above it.
  // A value that would leave the plot goes to the other side.
  const isKeyed = (v) => v !== null && v !== undefined;
  const valueLabels = (series, other, isLastYear, colour) => {
    const keyed = series.values.map((v, i) => ({ v, i })).filter((p) => isKeyed(p.v));
    const labelled = allValues ? keyed : keyed.slice(-1);
    return labelled.map(({ v, i }) => {
      const py = y(v);
      const oy = isKeyed(other.values[i]) ? y(other.values[i]) : null;
      const near = (gap) => gap >= 0 && gap < VALUE_SIZE + 8;
      const before = series.values[i - 1];
      const beside = [before, series.values[i + 1]].filter(isKeyed);
      let below;
      if (allValues && oy !== null) below = isLastYear ? py >= oy : py > oy;
      else if (allValues) below = beside.every((n) => n >= v) && beside.some((n) => n > v);
      else if (oy !== null && near(py - oy)) below = true;
      else below = isKeyed(before) && before > v && !(oy !== null && near(oy - py));
      if (!below && py - 6 - VALUE_SIZE < plotTop) below = true;
      else if (below && py + 6 + VALUE_SIZE > plotBottom) below = false;
      const ty = below ? py + 6 + VALUE_SIZE : py - 6;
      let anchor = 'middle';
      if (x(i) + 18 > left + plotW) anchor = 'end';
      if (x(i) - 18 < left) anchor = 'start';
      return `<text x="${x(i).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="${VALUE_SIZE}" fill="${colour}" stroke="${C.HALO}" stroke-width="2.5" stroke-linejoin="round" paint-order="stroke">${rateText(v)}</text>`;
    }).join('');
  };
  const values = (allValues ? valueLabels(lastYear, thisYear, true, C.LAST_YEAR) : '')
    + valueLabels(thisYear, lastYear, false, C.THIS_YEAR);

  const legendY = height - 9;
  const legendItem = (lx, colour, text) => `<line x1="${lx}" y1="${legendY - 3.5}" x2="${lx + 18}" y2="${legendY - 3.5}" stroke="${colour}" stroke-width="${LINE_WIDTH}"/>`
    + muted(lx + 24, legendY, 'start', text);
  const legendX = width / 2 - 60;
  const legend = legendItem(legendX, C.THIS_YEAR, thisYear.label) + legendItem(legendX + 80, C.LAST_YEAR, lastYear.label);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${C.FONT}">`
    + `<rect width="${width}" height="${height}" fill="${C.BG}"/>${gridRows}${gridMonths}`
    + `<rect x="${left}" y="${plotTop}" width="${plotW}" height="${plotHeight}" fill="none" stroke="${C.FRAME}" stroke-width="1"/>`
    + `${line(lastYear.values, C.LAST_YEAR)}${line(thisYear.values, C.THIS_YEAR)}${values}${title}${legend}</svg>`;

  return new Resvg(svg, { fitTo: { mode: 'width', value: width * 2 }, font: { loadSystemFonts: true, defaultFontFamily: 'Arial' } }).render().asPng();
}

module.exports = { renderYearChart, ticksFor };
