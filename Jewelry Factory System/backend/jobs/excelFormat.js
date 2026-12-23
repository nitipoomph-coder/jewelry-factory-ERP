/**
 * Small helpers shared by the jobs that attach an Excel file to their mail (exceljs): colours as Excel wants them, the content type
 * and the file name. The colours themselves come from jobs/mailTheme.js (REPORT); no hex colour is written here.
 */
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const BASE_FONT = { name: 'Calibri', size: 11 };

/** A theme colour (hash + six hex digits) -> the form exceljs wants: alpha + RRGGBB, upper case */
const argb = (hex) => `FF${hex.slice(1).toUpperCase()}`;
/** A solid cell fill from a theme colour */
const fill = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: argb(hex) } });
/** A cell font from a theme colour */
const ink = (hex, bold = false, size = BASE_FONT.size) => ({ ...BASE_FONT, size, bold, color: { argb: argb(hex) } });

/** The file name that goes with a mail: the subject, with the characters Windows does not allow in a name swapped for "-". */
function attachmentNameOf(subject) {
  return `${subject.replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
}

/** The file as nodemailer takes it (jobs/sendJobMail.js passes `attachments` on). */
function toAttachment(filename, buffer) {
  return { filename, content: buffer, contentType: XLSX_TYPE };
}

module.exports = { XLSX_TYPE, argb, fill, ink, attachmentNameOf, toAttachment };
