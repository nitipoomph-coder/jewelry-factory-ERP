/**
 * Sends one Auto Jobs mail and checks the mail server's answer, the same way for every job.
 *
 * Nothing accepted -> throws (the scheduler may retry: nobody got the mail). Some accepted -> the mail went out:
 * never throw after that (a retry would send it twice); rejected addresses are reported in `warning`.
 */
const mailService = require('../services/mailService'); // looked up at send time, so a test script can replace sendMail

/** One row per address: { address, field: 'to'|'cc'|'bcc', result: 'accepted'|'rejected' } */
function recipientResultsOf(lists, result) {
  const accepted = new Set(result.accepted.map((a) => a.toLowerCase()));
  return ['to', 'cc', 'bcc'].flatMap((field) =>
    lists[field].map((address) => ({ address, field, result: accepted.has(address) ? 'accepted' : 'rejected' })));
}

/**
 * @param {{ lists: { to: string[], cc: string[], bcc: string[] }, email: { subject: string, html: string, text: string, attachments?: object[] },
 *           fromName?: string, report?: (step: string, state: string) => void }} args
 *   report gets the steps 'send' and 'accepted' (the page shows them live).
 * @returns {Promise<{ acceptedCount: number, recipientResults: object[], warning: string }>}
 */
async function sendJobMail({ lists, email, fromName, report = () => {} }) {
  report('send', 'active');
  const result = await mailService.sendMail({ ...lists, subject: email.subject, html: email.html, text: email.text, attachments: email.attachments, fromName });
  report('send', 'done');
  if (!result.accepted.length) {
    report('accepted', 'failed');
    throw new Error(`Mail server rejected every address: ${result.rejected.join(', ')}`);
  }
  report('accepted', 'done');
  return {
    acceptedCount: result.accepted.length,
    recipientResults: recipientResultsOf(lists, result),
    warning: result.rejected.length ? ` | rejected: ${result.rejected.join(', ')}` : '',
  };
}

module.exports = { sendJobMail, recipientResultsOf };
