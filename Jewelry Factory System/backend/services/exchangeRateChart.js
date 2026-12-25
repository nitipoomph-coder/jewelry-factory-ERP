/**
 * Year-on-year line chart as a PNG image for the Exchange Rate mail (mail clients cannot run chart scripts).
 *
 * Twelve month slots, Jan to Dec. Two lines: this year (blue, strong) and last year (grey). A month that has no keyed rate is a gap
 * in its line (never a drop to 0). The big chart writes the value of every point of both lines (owner's choice, 2026-12-25): in a month
 * with both years the higher point has its value above, the lower one below, so they never sit on each other; this year's values are
 * bold orange, last year's grey. The small charts write only this year's latest value, so they never crowd.
 * Built by hand as an SVG and rasterised with resvg at 2x, like chartImage.js.
 * Colours: jobs/mailTheme.js (FX_CHART). No database, no network.
 */
const { Resvg } = require('@resvg/resvg-js');
const { FX_CHART: C } = require('../jobs/mailTheme');
const { MONTHS_SHORT } = require('../jobs/thaiTime');
const { rateText } = require('./exchangeRateService');

const PAD = { left: 44, right: 14, top: 26, bottom: 22 };
const VALUE_SIZE = 10;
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
 *           width: number, plotHeight: number, allValues?: boolean }} args
 *   values: twelve numbers (Jan ... Dec), null = not keyed. allValues: write every point of both lines (big chart), else only
 *   this year's latest.
 * @returns {Buffer|null} the PNG, or null when neither year has a single keyed month (the mail leaves the chart out)
 */
function renderYearChart({ thisYear, lastYear, width, plotHeight, allValues = false }) {
  const all = [...thisYear.values, ...lastYear.values].filter((v) => v !== null && v !== undefined);
  if (!all.length) return null;

  const { ticks, low, high, decimals } = ticksFor(Math.min(...all), Math.max(...all), plotHeight, allValues ? VALUE_SIZE + 8 : 0);
  const plotW = width - PAD.left - PAD.right;
  const plotTop = PAD.top;
  const plotBottom = plotTop + plotHeight;
  const height = plotBottom + PAD.bottom;
  const slot = plotW / 12;
  const x = (i) => PAD.left + slot * (i + 0.5);
  const y = (v) => plotBottom - ((v - low) / (high - low)) * plotHeight;

  const grid = ticks.map((t) => {
    const py = y(t).toFixed(1);
    return `<line x1="${PAD.left}" y1="${py}" x2="${PAD.left + plotW}" y2="${py}" stroke="${C.GRID}" stroke-width="1"/>`
      + `<text x="${PAD.left - 6}" y="${(Number(py) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${C.TEXT_MUTED}">${t.toFixed(decimals)}</text>`;
  }).join('');
  const months = MONTHS_SHORT.map((m, i) => `<text x="${x(i).toFixed(1)}" y="${plotBottom + 15}" text-anchor="middle" font-size="10" fill="${C.TEXT_MUTED}">${m}</text>`).join('');

  const line = (values, colour, strokeWidth, dotRadius) => runsOf(values).map((run) => {
    const path = run.length > 1
      ? `<polyline points="${run.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}" fill="none" stroke="${colour}" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round"/>`
      : '';
    const dots = run.map((p) => `<circle cx="${x(p.i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${dotRadius}" fill="${colour}" stroke="${C.HALO}" stroke-width="1"/>`).join('');
    return path + dots;
  }).join('');

  // Point values. Both lines written (big chart): in a month with both years the higher point's value goes above, the lower one's
  // below (a tie: this year above). One line written (small chart): above, or below when last year's point sits just above it.
  // A value that would leave the plot goes to the other side.
  const isKeyed = (v) => v !== null && v !== undefined;
  const valueLabels = (series, other, isLastYear, colour, weight) => {
    const keyed = series.values.map((v, i) => ({ v, i })).filter((p) => isKeyed(p.v));
    const labelled = allValues ? keyed : keyed.slice(-1);
    return labelled.map(({ v, i }) => {
      const py = y(v);
      const oy = isKeyed(other.values[i]) ? y(other.values[i]) : null;
      let below;
      if (allValues && oy !== null) below = isLastYear ? py >= oy : py > oy;
      else below = oy !== null && oy < py && py - oy < VALUE_SIZE + 8;
      if (!below && py - 6 - VALUE_SIZE < plotTop) below = true;
      else if (below && py + 6 + VALUE_SIZE > plotBottom) below = false;
      const ty = below ? py + 6 + VALUE_SIZE : py - 6;
      let anchor = 'middle';
      if (x(i) + 18 > PAD.left + plotW) anchor = 'end';
      if (x(i) - 18 < PAD.left) anchor = 'start';
      return `<text x="${x(i).toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="${VALUE_SIZE}" font-weight="${weight}" fill="${colour}" stroke="${C.HALO}" stroke-width="2.5" stroke-linejoin="round" paint-order="stroke">${rateText(v)}</text>`;
    }).join('');
  };
  const values = (allValues ? valueLabels(lastYear, thisYear, true, C.TEXT_MUTED, 'normal') : '')
    + valueLabels(thisYear, lastYear, false, C.VALUE, 'bold');

  const legendItem = (lx, colour, strokeWidth, text) => `<line x1="${lx}" y1="11" x2="${lx + 18}" y2="11" stroke="${colour}" stroke-width="${strokeWidth}"/>`
    + `<text x="${lx + 23}" y="14.5" font-size="10.5" fill="${C.TEXT}">${text}</text>`;
  const legend = legendItem(PAD.left, C.THIS_YEAR, 2.25, thisYear.label) + legendItem(PAD.left + 70, C.LAST_YEAR, 1.75, lastYear.label);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${C.FONT}">`
    + `<rect width="${width}" height="${height}" fill="${C.BG}"/>${grid}`
    + `<rect x="${PAD.left}" y="${plotTop}" width="${plotW}" height="${plotHeight}" fill="none" stroke="${C.FRAME}" stroke-width="1"/>`
    + `${months}${line(lastYear.values, C.LAST_YEAR, 1.75, 1.8)}${line(thisYear.values, C.THIS_YEAR, 2.25, 2.4)}${values}${legend}</svg>`;

  return new Resvg(svg, { fitTo: { mode: 'width', value: width * 2 }, font: { loadSystemFonts: true, defaultFontFamily: 'Arial' } }).render().asPng();
}

module.exports = { renderYearChart, ticksFor };
