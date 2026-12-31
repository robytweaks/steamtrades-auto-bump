import { BASE } from '../lib/steamtrades.js';
import { MAX_HOURS, GENERAL, bumpsKey, logKey, logGroup } from '../lib/storage.js';

const PRESETS = [
  [1, 'Every hour'],
  [2, 'Every 2 hours'],
  [3, 'Every 3 hours'],
  [6, 'Every 6 hours'],
  [12, 'Every 12 hours'],
  [24, 'Once a day'],
];
const DEFAULT_HOURS = 3;

const $ = (id) => document.getElementById(id);

// Everything below belongs to this account. Null until the site confirms who is logged in,
// so that nothing of another account is ever shown.
let userId = null;
let threads = []; // open threads read from the site
let closedCodes = new Set();
let bumps = {};
let log = [];
let editor = null; // { code, form } of the thread whose interval form is open

// ---------- Helpers ----------

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function duration(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  return hours % 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours / 24}d`;
}

const intervalLabel = (hours) => PRESETS.find(([h]) => h === hours)?.[1] ?? `Every ${hours} hours`;

async function send(action, data = {}) {
  const reply = await chrome.runtime.sendMessage({ action, userId, ...data });
  if (!reply?.ok) throw new Error(reply?.error ?? 'Something went wrong.');
  return reply.data;
}

// ---------- Threads ----------

function intervalForm(thread, bump) {
  const current = bump?.hours ?? DEFAULT_HOURS;
  const isPreset = PRESETS.some(([hours]) => hours === current);

  const select = el('select', { ariaLabel: 'Bump interval' });
  for (const [hours, label] of PRESETS) select.append(new Option(label, hours));
  select.append(new Option('Custom…', 'custom'));
  select.value = isPreset ? current : 'custom';

  const input = el('input', { type: 'number', min: 1, max: MAX_HOURS, step: 1, value: current, ariaLabel: 'Hours' });
  const custom = el('label', { className: 'custom', hidden: isPreset }, 'Every', input, 'hours');
  select.onchange = () => {
    custom.hidden = select.value !== 'custom';
    // Hidden inputs must not block the form with their own validation.
    input.disabled = custom.hidden;
  };
  input.disabled = isPreset;

  const error = el('p', { className: 'error' });
  const form = el(
    'form',
    {},
    select,
    custom,
    el(
      'div',
      { className: 'buttons' },
      el('button', { type: 'submit', className: 'primary', textContent: bump ? 'Save' : 'Start' }),
      el('button', {
        type: 'button',
        textContent: 'Cancel',
        onclick: () => {
          editor = null;
          renderThreads();
        },
      }),
    ),
    error,
  );
  form.onsubmit = async (event) => {
    event.preventDefault();
    const hours = Number(select.value === 'custom' ? input.value : select.value);
    // The list may have been refreshed since the form was opened.
    const { code, title, url, lastBump } = threads.find((t) => t.code === thread.code) ?? thread;
    try {
      await send('enable', { code, title, url, lastBump, hours });
      editor = null;
      renderThreads();
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return form;
}

function metaText(thread, bump) {
  const now = Date.now();
  const lastBump = Math.max(thread.lastBump ?? 0, bump?.lastBump ?? 0);
  const parts = [];
  if (closedCodes.has(thread.code)) parts.push('Closed');
  if (lastBump) parts.push(`Last activity ${duration(now - lastBump)} ago`);
  if (bump) parts.push(bump.nextAt > now ? `next bump in ${duration(bump.nextAt - now)}` : 'next bump any moment now');
  return parts.join(' · ');
}

function threadItem(thread) {
  const bump = bumps[thread.code];
  const meta = el('span', { className: 'meta' });
  if (bump?.failures) {
    const title = 'See the Log tab for the reason';
    meta.append(el('span', { className: 'error', title, textContent: 'Last attempt failed' }), ' · ');
  }
  meta.append(metaText(thread, bump));

  const toggle = el('button', {
    className: bump ? 'active' : '',
    textContent: bump ? intervalLabel(bump.hours) : 'Auto bump',
    title: bump ? 'Change interval' : 'Turn on auto bump',
    onclick: () => {
      editor = editor?.code === thread.code ? null : { code: thread.code, form: intervalForm(thread, bump) };
      renderThreads();
    },
  });
  const row = el(
    'div',
    { className: 'row' },
    el(
      'div',
      { className: 'details' },
      el('a', { className: 'title', href: thread.url, target: '_blank', title: thread.title, textContent: thread.title }),
      meta,
    ),
    toggle,
  );
  if (bump) {
    row.append(
      el('button', {
        className: 'icon danger',
        textContent: '✕',
        title: 'Remove auto bump',
        ariaLabel: `Remove auto bump from ${thread.title}`,
        onclick: () => {
          if (editor?.code === thread.code) editor = null;
          send('disable', { code: thread.code }).catch((e) => showNotice(e.message, true));
        },
      }),
    );
  }
  const item = el('li', {}, row);
  if (editor?.code === thread.code) item.append(editor.form);
  return item;
}

function renderThreads() {
  // Next to be bumped first. Auto bumps missing from the site's list are included,
  // so they can always be removed.
  const listed = new Map(threads.map((t) => [t.code, t]));
  const active = Object.entries(bumps)
    .sort(([, a], [, b]) => a.nextAt - b.nextAt)
    .map(([code, bump]) => listed.get(code) ?? { code, ...bump });
  const other = threads.filter((t) => !bumps[t.code]);

  // The open form is moved, not rebuilt, so what the user has chosen is kept.
  const focused = editor?.form.contains(document.activeElement) ? document.activeElement : null;
  $('active-title').textContent = `Auto bump on (${active.length})`;
  $('active-threads').replaceChildren(...active.map(threadItem));
  $('active').hidden = active.length === 0;
  $('other-title').textContent = `${active.length ? 'Other' : 'Open'} trades (${other.length})`;
  $('other-threads').replaceChildren(...other.map(threadItem));
  $('other').hidden = other.length === 0;
  $('no-threads').hidden = !userId || active.length + other.length > 0;
  focused?.focus();
}

function showNotice(text, isError = false) {
  $('notice').className = isError ? 'error' : '';
  $('notice').replaceChildren(text);
  if (isError) {
    $('notice').append(' ', el('a', { href: BASE, target: '_blank', textContent: 'Open SteamTrades' }));
  }
}

// With force, the site is always read again instead of reusing a recent list.
async function loadAccount(force = false) {
  $('refresh').disabled = true;
  showNotice('Loading your account…');
  try {
    const account = await send('loadAccount', { force });
    userId = account.userId;
    threads = account.threads.filter((t) => !t.closed);
    closedCodes = new Set(account.threads.filter((t) => t.closed).map((t) => t.code));
    const saved = await chrome.storage.local.get({ [bumpsKey(userId)]: {}, [logKey(userId)]: [] });
    bumps = saved[bumpsKey(userId)];
    log = saved[logKey(userId)];
    showNotice('');
  } catch (error) {
    // We no longer know who is logged in: hide everything.
    userId = null;
    threads = [];
    closedCodes = new Set();
    bumps = {};
    log = [];
    editor = null;
    showNotice(error.message, true);
  }
  $('refresh').disabled = false;
  renderThreads();
  renderLog();
}

// Two clicks are needed: the first one arms the button for a few seconds.
let disarmTimer = null;
function disarmRemoveAll() {
  clearTimeout(disarmTimer);
  disarmTimer = null;
  $('remove-all').textContent = 'Remove all auto bumps';
}
$('remove-all').onclick = async () => {
  if (!disarmTimer) {
    $('remove-all').textContent = 'Click again to remove all auto bumps';
    disarmTimer = setTimeout(disarmRemoveAll, 4_000);
    return;
  }
  disarmRemoveAll();
  editor = null;
  await send('disableAll').catch((e) => showNotice(e.message, true));
};

// ---------- Log ----------

const logTitle = (entry) => (entry.code ? entry.title : 'General error');

function renderLog() {
  const filter = $('log-filter');
  const selected = filter.value;
  const titles = new Map();
  if (log.some((entry) => !entry.code)) titles.set(GENERAL, 'General error');
  for (const entry of log) if (!titles.has(logGroup(entry))) titles.set(logGroup(entry), logTitle(entry));
  filter.replaceChildren(new Option('All trades', ''), ...[...titles].map(([group, title]) => new Option(title, group)));
  filter.value = titles.has(selected) ? selected : '';

  const entries = log.filter((entry) => !filter.value || logGroup(entry) === filter.value);
  const items = entries.map((entry) =>
    el(
      'li',
      {},
      el('span', { className: 'title', textContent: logTitle(entry), title: logTitle(entry) }),
      el('div', {
        className: `message ${entry.status}`,
        textContent: entry.message + (entry.count > 1 ? ` (×${entry.count})` : ''),
      }),
      el('span', { className: 'meta', textContent: new Date(entry.time).toLocaleString() }),
    ),
  );
  if (userId && !items.length) items.push(el('li', { className: 'empty', textContent: 'No bumps yet.' }));
  $('log').replaceChildren(...items);
  $('clear-log').textContent = filter.value ? 'Clear shown' : 'Clear all';
  $('log-toolbar').hidden = !log.length; // nothing to filter or clear
}
$('log-filter').onchange = renderLog;
$('clear-log').onclick = () => send('clearLog', { group: $('log-filter').value }).catch((e) => showNotice(e.message, true));

// ---------- Start ----------

for (const name of ['threads', 'log']) {
  $(`tab-${name}`).onclick = () => {
    for (const other of ['threads', 'log']) {
      $(`tab-${other}`).ariaSelected = String(other === name);
      $(`view-${other}`).hidden = other !== name;
    }
  };
}
$('refresh').onclick = () => loadAccount(true);

chrome.storage.onChanged.addListener((changes) => {
  if (!userId) return;
  if (changes[bumpsKey(userId)]) {
    bumps = changes[bumpsKey(userId)].newValue ?? {};
    renderThreads();
  }
  if (changes[logKey(userId)]) {
    log = changes[logKey(userId)].newValue ?? [];
    renderLog();
  }
});

renderThreads();
renderLog();
loadAccount();
