// Runs on every SteamTrades page and tells the background which account is logged in, if any,
// so that it notices an account change without having to poll the site.
// Content scripts cannot import modules: keep these selectors in step with parseSession().

const userId = document.querySelector('.js_logout')
  ? document.querySelector('a.dropdown_btn[href*="/trades/search?user="]')?.href.match(/[?&]user=(\d+)/)?.[1]
  : null;

chrome.runtime.sendMessage({ action: 'pageSeen', userId: userId ?? null }).catch(() => {});
