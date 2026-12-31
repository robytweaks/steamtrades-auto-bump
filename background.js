// Scheduler, and the only writer of chrome.storage. The popup sends it messages.
// Only the bumps of the current account are scheduled: the others wait, untouched,
// until their account is seen again.

import {
  withAccount,
  closeLeftoverTab,
  isTemporaryTab,
  bumpThread,
  NeedsUserError,
} from './lib/steamtrades.js';
import { MAX_HOURS, bumpsKey, logKey, logGroup } from './lib/storage.js';

const ALARM = 'bump';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const MAX_LOG = 500;
const PAUSE_BETWEEN_BUMPS = 4_000;
const CACHE_TIME = 2 * MINUTE;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One extra minute, so we never hit the site's one-hour limit by a few seconds.
const nextBumpTime = (lastBump, hours) => (lastBump ?? 0) + hours * HOUR + MINUTE;

// ---------- Storage ----------

async function getCurrentUser() {
  return (await chrome.storage.local.get({ currentUser: null })).currentUser;
}

async function getBumps(userId) {
  if (!userId) return {};
  const key = bumpsKey(userId);
  return (await chrome.storage.local.get({ [key]: {} }))[key];
}

// Read-modify-write operations are queued so that they cannot overwrite each other.
let queue = Promise.resolve();
function mutate(key, fallback, change) {
  const result = queue.then(async () => {
    const value = (await chrome.storage.local.get({ [key]: fallback }))[key];
    await chrome.storage.local.set({ [key]: change(value) ?? value });
  });
  queue = result.catch(() => {});
  return result;
}

const mutateBumps = (userId, change) => mutate(bumpsKey(userId), {}, change);

// Does nothing if the user removed the auto bump in the meantime.
const patchBump = (userId, code, patch) =>
  mutateBumps(userId, (bumps) => {
    if (bumps[code]) Object.assign(bumps[code], patch);
  });

const removeBump = (userId, code) =>
  mutateBumps(userId, (bumps) => {
    delete bumps[code];
  });

// Without a code, the entry is about the whole account rather than one thread.
const addLog = (userId, status, message, code = null, title = null) =>
  mutate(logKey(userId), [], (log) => {
    const last = log[0];
    if (status === 'error' && last?.code === code && last.message === message) {
      last.time = Date.now();
      last.count = (last.count ?? 1) + 1;
      return log;
    }
    return [{ time: Date.now(), code, title, status, message }, ...log].slice(0, MAX_LOG);
  });

// ---------- Thread list cache ----------

// Lets the popup reopen without asking the site again. Never used for bumping.
// Kept in storage.session, because Chrome often stops this worker.
let discards = 0; // tells a load in progress that the account may have changed

async function getCachedAccount() {
  const { cache } = await chrome.storage.session.get('cache');
  return cache && Date.now() - cache.time < CACHE_TIME ? cache.account : null;
}

async function discardCache() {
  discards++;
  await chrome.storage.session.remove('cache');
}

async function loadAccount() {
  let account;
  let before;
  do {
    before = discards;
    const { userId, threads } = await withAccount(await getCurrentUser(), (tabId, found) => found);
    account = { userId, threads };
  } while (discards !== before);
  await accountSeen(account.userId);
  await chrome.storage.session.set({ cache: { account, time: Date.now() } });
  return account;
}

// ---------- Badge ----------

// Red "!" on the icon while a bump needs the user, or has failed at least twice in a row.
async function updateBadge() {
  const bumps = await getBumps(await getCurrentUser());
  const alert = Object.values(bumps).some((bump) => bump.needsUser || bump.failures >= 2);
  await chrome.action.setBadgeBackgroundColor({ color: '#c62828' });
  await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text: alert ? '!' : '' });
}

// ---------- Scheduling ----------

async function schedule() {
  const bumps = await getBumps(await getCurrentUser());
  const times = Object.values(bumps).map((bump) => bump.nextAt);
  if (!times.length) return chrome.alarms.clear(ALARM);
  return chrome.alarms.create(ALARM, { when: Math.max(Math.min(...times), Date.now() + 1_000) });
}

/**
 * Makes the bumps that were waiting for the user due again. Returns true if there were any.
 * Those already due are left alone, or browsing the site would keep delaying them.
 */
async function resumeWaiting(userId) {
  const isWaiting = (bump) => bump.needsUser && !isDue(bump);
  const waiting = Object.values(await getBumps(userId)).some(isWaiting);
  if (waiting) {
    await mutateBumps(userId, (bumps) => {
      for (const bump of Object.values(bumps)) if (isWaiting(bump)) bump.nextAt = Date.now();
    });
  }
  return waiting;
}

/** Call it whenever an account is known to be logged in. */
async function accountSeen(userId) {
  const switched = (await getCurrentUser()) !== userId;
  if (switched) {
    await discardCache();
    await chrome.storage.local.set({ currentUser: userId });
  }
  const resumed = await resumeWaiting(userId);
  if (switched || resumed) await schedule();
}

const isDue = (bump) => bump && bump.nextAt <= Date.now();

// Retries after 15, 30, then every 60 minutes. If only the user can fix it, once a day after
// the first retry: resumeWaiting() is called as soon as they are back, or another bump works.
function postpone(userId, code, bump, error = null) {
  const failures = (bump.failures ?? 0) + 1;
  const needsUser = error instanceof NeedsUserError;
  const delay = needsUser && failures > 1 ? 24 * HOUR : Math.min(15 * 2 ** (failures - 1), 60) * MINUTE;
  return patchBump(userId, code, { failures, needsUser, nextAt: Date.now() + delay });
}

// Uses the stored interval, which the user may have changed while we were working.
const reschedule = (userId, code, lastBump) =>
  mutateBumps(userId, (bumps) => {
    const bump = bumps[code];
    if (!bump) return;
    Object.assign(bump, { lastBump, nextAt: nextBumpTime(lastBump, bump.hours), failures: 0, needsUser: false });
  });

/** Returns true if a bump was sent, whatever its outcome. */
async function processBump(tabId, code, bump, account) {
  const { userId, token, threads } = account;
  const thread = threads.find((t) => t.code === code);
  if (!thread) {
    // Trades can only be closed, not deleted, so the list was probably not read in full.
    await postpone(userId, code, bump);
    await addLog(userId, 'error', 'Trade not found in your list.', code, bump.title);
    return false;
  }

  const { title, url } = thread; // The title may have been edited on the site.
  if (thread.closed) {
    await removeBump(userId, code);
    await addLog(userId, 'info', 'Trade is closed: auto bump removed.', code, title);
    return false;
  }

  await patchBump(userId, code, { title, url });

  // The site's timestamp includes manual bumps and comments, so it decides whether it is really time.
  const lastBump = Math.max(thread.lastBump ?? 0, bump.lastBump ?? 0);
  if (lastBump + bump.hours * HOUR > Date.now()) {
    await reschedule(userId, code, lastBump);
    await addLog(userId, 'info', 'Recent activity on the trade: rescheduled.', code, title);
    return false;
  }

  try {
    await bumpThread(tabId, code, token);
  } catch (error) {
    await postpone(userId, code, bump, error);
    await addLog(userId, 'error', error.message, code, title);
    return true;
  }
  await reschedule(userId, code, Date.now());
  await addLog(userId, 'success', 'Bumped.', code, title);
  await resumeWaiting(userId); // The problem is over for them too. run() schedules them.
  return true;
}

let running = false;
async function run() {
  // Safety net: if Chrome kills the worker half-way, this alarm resumes the work.
  await chrome.alarms.create(ALARM, { delayInMinutes: 5 });
  if (running) return;
  running = true;
  try {
    const userId = await getCurrentUser();
    const due = Object.entries(await getBumps(userId)).filter(([, bump]) => isDue(bump));
    if (!due.length) return;

    try {
      await withAccount(userId, async (tabId, account) => {
        if (account.userId !== userId) {
          // Another account is logged in: leave these bumps as they are and switch to its own.
          await accountSeen(account.userId);
          return;
        }
        let pause = false;
        for (const [code] of due) {
          if (pause) await sleep(PAUSE_BETWEEN_BUMPS);
          // Re-read: the user may have changed or removed it while we were working.
          const bump = (await getBumps(userId))[code];
          pause = isDue(bump) ? await processBump(tabId, code, bump, account) : false;
        }
      });
    } catch (error) {
      // Not specific to one thread: no login, no connection, tab closed...
      const bumps = await getBumps(userId);
      for (const [code] of due) if (isDue(bumps[code])) await postpone(userId, code, bumps[code], error);
      await addLog(userId, 'error', error.message);
    }
  } finally {
    running = false;
    await schedule();
  }
}

// ---------- Events ----------

closeLeftoverTab();
// Chrome does not guarantee that alarms survive, so check whenever this worker starts.
chrome.alarms.get(ALARM).then((alarm) => alarm ?? schedule());

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) return run();
});
// Chrome drops the badge when it restarts, and may drop the alarm too.
const restore = () => Promise.all([schedule(), updateBadge()]);
chrome.runtime.onStartup.addListener(restore);
chrome.runtime.onInstalled.addListener(restore);
chrome.storage.onChanged.addListener((changes) => {
  if (Object.keys(changes).some((key) => key === 'currentUser' || key.startsWith('bumps:'))) return updateBadge();
});

const actions = {
  // Sent by content.js. Our own temporary tab is ignored: it would trigger endless retries.
  async pageSeen({ userId }, sender) {
    if (isTemporaryTab(sender.tab?.id)) return;
    if (userId) await accountSeen(userId);
    else await discardCache(); // logged out
  },
  async loadAccount({ force }) {
    return (!force && (await getCachedAccount())) || loadAccount();
  },
  async enable({ userId, code, title, url, lastBump, hours }) {
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) {
      throw new Error(`Enter a whole number of hours from 1 to ${MAX_HOURS}.`);
    }
    await mutateBumps(userId, (bumps) => {
      const last = Math.max(lastBump ?? 0, bumps[code]?.lastBump ?? 0) || null;
      bumps[code] = { title, url, hours, lastBump: last, nextAt: nextBumpTime(last, hours), failures: 0 };
    });
    await schedule();
  },
  async disable({ userId, code }) {
    await removeBump(userId, code);
    await schedule();
  },
  async disableAll({ userId }) {
    await mutateBumps(userId, () => ({}));
    await schedule();
  },
  // Without a group, clears the whole log of the account.
  async clearLog({ userId, group }) {
    await mutate(logKey(userId), [], (log) => (group ? log.filter((entry) => logGroup(entry) !== group) : []));
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!Object.hasOwn(actions, message?.action)) return false;
  actions[message.action](message, sender).then(
    (data) => sendResponse({ ok: true, data }),
    (error) => sendResponse({ ok: false, error: error.message }),
  );
  return true;
});
