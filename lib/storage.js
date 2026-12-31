// Layout of chrome.storage.local. Each account has its own keys, so accounts never mix.
//
//   currentUser:    id of the last account seen logged in
//   bumps:<userId>: { [code]: { title, url, hours, lastBump, nextAt, failures, needsUser } }
//   log:<userId>:   [{ time, code, title, status: 'success'|'error'|'info', message, count }], newest first

/** Longest interval between two bumps. */
export const MAX_HOURS = 720;

export const bumpsKey = (userId) => `bumps:${userId}`;
export const logKey = (userId) => `log:${userId}`;

// What the log can be filtered by: a thread code, or GENERAL for the entries
// that are not about a single thread (e.g. "not logged in").
export const GENERAL = ':general';
export const logGroup = (entry) => entry.code ?? GENERAL;
