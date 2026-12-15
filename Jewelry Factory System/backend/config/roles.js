// Web roles for PCCUser logins (PCCUser has no web role column, so the role is chosen by username).
//
//   admin — everything, including Security & Audit (users, audit logs, sessions, CCTV report)
//   vmd   — executives: every business page (read and edit) except Security & Audit
//   sales — any other account; which pages it sees comes from the per-user menu permissions file
//
// Add an executive by adding the username (upper case) to VMD_USERS, then restart the backend.

const VMD_USERS = ['EILEEN'];

/** Role for a PCCUser login. */
function roleForPccUser(userName) {
  const key = (userName || '').toUpperCase();
  if (key === 'ADMIN') return 'admin';
  if (VMD_USERS.includes(key)) return 'vmd';
  return 'sales';
}

module.exports = { VMD_USERS, roleForPccUser };
