/**
 * Number and text formats shared by the Auto Jobs mails (pure functions, no I/O).
 */

/** 1223513.08 -> "1,223,513.08" (two decimals, thousands commas) */
function money(value) {
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 47.4612 -> "47.46" (two decimals, no commas: the silver mail) */
function fixed2(value) {
  return value.toFixed(2);
}

/** 3660 -> "3,660" (whole number, thousands commas) */
function whole(value) {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

/** Text safe inside HTML (element text and attribute values) */
function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

module.exports = { money, fixed2, whole, esc };
