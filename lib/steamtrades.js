// Everything that talks to steamtrades.com or knows about its markup.
// Parsing uses regexes because DOMParser is not available in service workers.

export const BASE = 'https://www.steamtrades.com';
const MAX_PAGES = 20;

/** A problem that only the user can fix, so retrying alone will not help. */
export class NeedsUserError extends Error {}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] !== '#') return ENTITIES[entity.toLowerCase()] ?? match;
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

/** Returns { userId, token }, or null when the page belongs to a logged-out visitor. */
function parseSession(html) {
  const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
  const logout = tags.find((t) => t.includes('js_logout') && t.includes('xsrf_token='));
  const myTrades = tags.find((t) => t.includes('dropdown_btn') && /\/trades\/search\?user=\d+/.test(t));
  const token = logout?.match(/xsrf_token=([^"'&\s]+)/)?.[1];
  const userId = myTrades?.match(/\/trades\/search\?user=(\d+)/)?.[1];
  return token && userId ? { userId, token } : null;
}

/** Returns [{ code, title, url, closed, lastBump }], lastBump in ms or null. Comments update it too. */
function parseThreads(html) {
  const threads = [];
  for (const row of html.split('row_outer_wrap').slice(1)) {
    const wrapClass = row.match(/class="(row_inner_wrap[^"]*)"/)?.[1];
    const link = row.match(/<h2[^>]*>\s*<a[^>]*href="(\/trade\/([^/"]+)[^"]*)"[^>]*>([\s\S]*?)<\/a>/);
    if (!wrapClass || !link) continue;
    const updated = row.split('row_trade_update_user')[1]?.match(/data-timestamp="(\d+)"/)?.[1];
    threads.push({
      code: link[2],
      title: decodeEntities(link[3].replace(/<[^>]*>/g, '')).trim(),
      url: BASE + decodeEntities(link[1]),
      closed: wrapClass.split(/\s+/).includes('is_faded'),
      lastBump: updated ? Number(updated) * 1000 : null,
    });
  }
  return threads;
}

// Requests are sent straight from the background, which the user does not notice. In some
// browsers the site does not see the login there: then they run inside a SteamTrades tab.

// Below 30 seconds, after which Chrome may stop an idle worker before it logs the error.
const TAB_TIMEOUT = 25_000;
const PROBE_TIMEOUT = 3_000;
const TAB_LOST = 'The SteamTrades tab was closed or could not load the page.';

function withTimeout(promise, message, ms = TAB_TIMEOUT) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function openTab() {
  const url = `${BASE}/`;
  try {
    return await chrome.tabs.create({ url, active: false });
  } catch {
    // Chrome is running without any window.
    const created = await chrome.windows.create({ url, state: 'minimized' }).catch(() => {
      throw new Error('Could not open a SteamTrades tab.');
    });
    return created.tabs[0];
  }
}

async function waitUntilLoaded(tabId) {
  let onUpdated;
  const loaded = new Promise((resolve, reject) => {
    onUpdated = (id, change) => {
      if (id === tabId && change.status === 'complete') resolve();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    // It may have finished before the listener was added.
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete' && tab.url?.startsWith(BASE)) resolve();
    }, () => reject(new Error(TAB_LOST)));
  });
  try {
    await withTimeout(loaded, 'SteamTrades took too long to load.');
  } finally {
    chrome.tabs.onUpdated.removeListener(onUpdated);
  }
}

// The temporary tab is shared by everything running at the same time (e.g. a bump and
// the popup), and closed by whoever finishes last.
let shared = null; // { tabId, users, ready }
const temporaryTabs = new Set();
export const isTemporaryTab = (tabId) => temporaryTabs.has(tabId);

function openSharedTab() {
  const tab = { tabId: null, users: 0 };
  tab.ready = (async () => {
    tab.tabId = (await openTab()).id;
    temporaryTabs.add(tab.tabId);
    await chrome.storage.session.set({ temporaryTab: tab.tabId });
    await waitUntilLoaded(tab.tabId);
    return tab.tabId;
  })();
  return tab;
}

async function closeSharedTab({ tabId }) {
  if (tabId === null) return;
  await chrome.tabs.remove(tabId).catch(() => {});
  if (!shared) await chrome.storage.session.remove('temporaryTab');
}

/**
 * Closes the temporary tab left open if Chrome killed the previous worker half-way.
 * Runs once per worker. Call it only from the background.
 */
let leftover = null;
export function closeLeftoverTab() {
  leftover ??= (async () => {
    const { temporaryTab } = await chrome.storage.session.get('temporaryTab');
    if (temporaryTab === undefined) return;
    const tab = await chrome.tabs.get(temporaryTab).catch(() => null);
    // On any other page, the user has started using it: leave it alone.
    if (tab?.url === `${BASE}/`) await chrome.tabs.remove(tab.id).catch(() => {});
    await chrome.storage.session.remove('temporaryTab');
  })();
  return leftover;
}

// Tabs that Chrome has frozen, or that show an error page, cannot run our requests.
async function isUsable(tabId) {
  try {
    const probe = chrome.scripting.executeScript({ target: { tabId }, func: () => true });
    const [injection] = await withTimeout(probe, TAB_LOST, PROBE_TIMEOUT);
    return injection?.result === true;
  } catch {
    return false;
  }
}

async function findOpenTab() {
  const tabs = await chrome.tabs.query({ url: `${BASE}/*`, status: 'complete', discarded: false });
  for (const { id } of tabs) {
    if (!temporaryTabs.has(id) && (await isUsable(id))) return id;
  }
  return null;
}

/** Runs work(tabId) using an open SteamTrades tab, or a temporary background one. */
async function withTab(work) {
  await closeLeftoverTab();
  if (!shared) {
    const tabId = await findOpenTab();
    if (tabId !== null) return work(tabId);
  }

  shared ??= openSharedTab();
  const tab = shared;
  tab.users++;
  try {
    return await work(await tab.ready);
  } finally {
    tab.users--;
    if (!tab.users) {
      shared = null;
      await closeSharedTab(tab);
    }
  }
}

/**
 * Runs work(tabId, account), where tabId is null if no tab is needed.
 * A tab is used only when it may help: if the site answers, but without the expected login.
 */
export async function withAccount(expectedUserId, work) {
  let account = null;
  let reason = 'the site sees another account.';
  try {
    account = await fetchAccount(null);
  } catch (error) {
    if (!(error instanceof NeedsUserError)) throw error;
    reason = error.message;
  }
  if (account && (!expectedUserId || account.userId === expectedUserId)) return work(null, account);

  console.info(`Using a SteamTrades tab, because from the background: ${reason}`);
  return withTab(async (tabId) => work(tabId, await fetchAccount(tabId)));
}

// Also injected into tabs, so it cannot use anything defined outside of it.
async function fetchSite(url, form) {
  try {
    const response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      signal: AbortSignal.timeout(20_000),
      ...(form && { method: 'POST', body: new URLSearchParams(form) }),
    });
    return {
      ok: response.ok,
      status: response.status,
      challenge: response.headers.get('cf-mitigated') === 'challenge',
      body: await response.text(),
    };
  } catch {
    return null;
  }
}

async function fetchInTab(tabId, url, form) {
  const injected = chrome.scripting
    .executeScript({ target: { tabId }, func: fetchSite, args: [url, form] })
    .catch(() => {
      throw new Error(TAB_LOST);
    });
  const [injection] = await withTimeout(injected, 'SteamTrades did not respond.');
  return injection?.result;
}

async function request(tabId, path, form = null) {
  const url = BASE + path;
  const response = tabId === null ? await fetchSite(url, form) : await fetchInTab(tabId, url, form);
  if (!response) throw new Error('Could not reach SteamTrades.');
  if (response.challenge) {
    throw new NeedsUserError('Cloudflare check required. Open SteamTrades in a tab, complete it, then retry.');
  }
  if (!response.ok) throw new Error(`SteamTrades returned HTTP ${response.status}.`);
  return response.body;
}

/** Fetches the current token and all of the logged-in user's threads. */
async function fetchAccount(tabId) {
  const session = parseSession(await request(tabId, '/'));
  if (!session) throw new NeedsUserError('You are not logged in to SteamTrades.');

  const threads = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const suffix = page > 1 ? `&page=${page}` : '';
    const html = await request(tabId, `/trades/search?user=${session.userId}${suffix}`);
    const sizeBefore = threads.size;
    for (const thread of parseThreads(html)) threads.set(thread.code, thread);
    const hasNextPage = new RegExp(`[?&;]page=${page + 1}(?!\\d)`).test(html);
    if (!hasNextPage || threads.size === sizeBefore) break;
  }
  return { ...session, threads: [...threads.values()] };
}

/** Bumps one thread. Throws, including the server's raw answer, unless it reports success. */
export async function bumpThread(tabId, code, token) {
  const body = await request(tabId, '/ajax.php', { do: 'trade_bump', code, xsrf_token: token });
  let success = false;
  try {
    success = Number(JSON.parse(body)?.success) === 1;
  } catch {
    // Not JSON: reported below as a rejection.
  }
  if (!success) throw new Error(`Bump rejected: ${body.trim().slice(0, 200) || '(empty response)'}`);
}
