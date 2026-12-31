# SteamTrades Auto Bump

A browser extension that bumps your open [SteamTrades](https://www.steamtrades.com) trades on a schedule, in the background. Works in Chrome and Microsoft Edge.

<p align="center">
  <img src="docs/screenshots/trades.png" alt="List of trades with auto bump on and off">
</p>

<p align="center">
  <img src="docs/screenshots/interval.png" width="49%" alt="Interval menu open under a trade">
  <img src="docs/screenshots/log.png" width="49%" alt="Log of the bumps">
</p>

## Features

- Lists all your open trades, with one button each to turn auto bump on.
- Interval per trade: from every hour to once a day, or a custom number of hours.
- Takes manual bumps and comments into account: the interval is counted from the last activity on the trade, as shown by the site.
- Turns itself off for trades you have closed.
- Log of every bump and error, which you can filter by trade.
- Red "!" on the icon when something needs your attention, such as an expired login.
- Several accounts: each one keeps its own auto bumps and log.
- Light and dark theme.

## Installation

You need Chrome or Microsoft Edge, version 123 or later. In Edge, use `edge://extensions` instead of `chrome://extensions`.

1. Download this repository (**Code → Download ZIP**) and extract it to a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Log in to [SteamTrades](https://www.steamtrades.com) in the same browser profile.

To update, replace the files in that folder and click the reload button of the extension in `chrome://extensions`. Your auto bumps and log are kept.

## How to use it

1. Click the extension icon to see your open trades.
2. Click **Auto bump** next to a trade, choose how often, then **Start**.
3. That's it: you can close the popup and use the browser as usual.

If the last activity on the trade is older than the interval you choose, the first bump is sent right away. Otherwise it waits for the rest of the interval. A new comment counts as activity too, so it moves the next bump forward.

To change an interval, click it. To stop, click **✕** next to the trade, or **Remove all auto bumps**.

## Good to know

- **The browser must be running.** Bumps missed while it was closed, or while the computer was asleep, are not made up for: each trade is bumped once when the browser is back.
- **You must stay logged in to SteamTrades.** If you log out, auto bumps wait and resume after you log in again.
- **A SteamTrades tab may open for a few seconds.** Normally everything happens in the background, but if the site does not recognise your login there, the extension briefly uses a tab instead.
- **One account at a time.** Only the auto bumps of the account you are logged in to are active. The others are kept until you switch back.
- **Not available in incognito windows.**
- **It depends on the pages of SteamTrades.** If the site changes, the extension may need an update.

### When a bump fails

It is tried again after 15 minutes, then 30, then every hour. If it needs you (expired login or a Cloudflare check), it is tried again after 15 minutes and then once a day, or as soon as you open SteamTrades while logged in. The reason is always in the **Log** tab.

## Privacy

- The extension only contacts `www.steamtrades.com`. There are no analytics and no other servers.
- Your auto bumps, log and SteamTrades user id are stored only in your browser.
- It uses the session of your browser. It never asks for your password and never stores cookies or tokens.

| Permission | Why it is needed |
|---|---|
| `alarms` | To wake up when a bump is due |
| `storage` | To save your auto bumps and log |
| `scripting` | To send requests from a SteamTrades tab, when the background is not enough |
| Access to `www.steamtrades.com` | To read your trades and bump them |

## Development

There is no build step and there are no dependencies: edit the files and reload the extension.

| Path | Content |
|---|---|
| `background.js` | Scheduling, bumps, log and badge |
| `content.js` | Tells the background which account is logged in |
| `lib/steamtrades.js` | Requests to the site and parsing of its pages |
| `lib/storage.js` | Layout of the saved data |
| `popup/` | User interface |

## Support the project

This extension is free. If you find it useful and want to say thanks, donations are welcome but never expected.

### 🏆 Wall of Fame

📜 *This page remembers everyone who helped. The first name could be yours.*

<!-- When the first donation arrives, replace the line above with this table. Order of arrival, no amounts.
| | Name |
|---|---|
| 🥇 | **Name** |
-->

<br>

> [!TIP]
> Want your name here? It depends on how you donate:
>
> - **Steam:** I use your Steam profile name, or the name you write in the trade offer message.
> - **Bitrefill:** I use the name you enter when you donate.
> - **Crypto:** [leave a message](https://github.com/robytweaks/steamtrades-auto-bump/discussions/1) with the name to show, the coin, the amount and the date.
>
> Only the name is shown here. Prefer to stay anonymous? Just say so in the message, or ask me later to remove your name.

### Ways to donate

- **Steam items:** [Steam trade link](https://steamcommunity.com/tradeoffer/new/?partner=1856056754&token=5deFccvb)
- **Gift cards:** [Bitrefill wishlist](https://www.bitrefill.com/wishlist/4b2eac61-14fa-46bf-8302-0058edf9f3eb)
- **Crypto:**

| Coin | Network | Address | QR code |
|---|---|---|---|
| Bitcoin (BTC) | Bitcoin | `bc1qquhhxn7w4tympppu7hy0vswka6x82lcadyctg7` | <img src="docs/donate/bitcoin.png" width="130" alt="QR code of the Bitcoin address"> |
| Litecoin (LTC) | Litecoin | `ltc1qrr62j2ljfmc9ttm04l8npr27xk2xc65s0ne8vq` | <img src="docs/donate/litecoin.png" width="130" alt="QR code of the Litecoin address"> |
| Ethereum (ETH) | Ethereum, Base or Arbitrum One | `0x83e020F2A39640d97e41f98b0AF74DB6dB5F910E` | <img src="docs/donate/ethereum.png" width="130" alt="QR code of the Ethereum address"> |
| Tether (USDT) | Ethereum (ERC-20) | `0x83e020F2A39640d97e41f98b0AF74DB6dB5F910E` | <img src="docs/donate/ethereum.png" width="130" alt="QR code of the Ethereum address"> |
| Tether (USDT) | Tron (TRC-20) | `TUxDZxXo7Wb2dfZ5MNpxbCnFWVK5fKAh1p` | <img src="docs/donate/tron.png" width="130" alt="QR code of the Tron address"> |
| USD Coin (USDC) | Solana | `AMLHquAb1G8Vtpz3ZY5qipwvbvLp2dHcedwrmjKKWtGp` | <img src="docs/donate/solana.png" width="130" alt="QR code of the Solana address"> |
| USD Coin (USDC) | Base | `0x83e020F2A39640d97e41f98b0AF74DB6dB5F910E` | <img src="docs/donate/ethereum.png" width="130" alt="QR code of the Ethereum address"> |
| Solana (SOL) | Solana | `AMLHquAb1G8Vtpz3ZY5qipwvbvLp2dHcedwrmjKKWtGp` | <img src="docs/donate/solana.png" width="130" alt="QR code of the Solana address"> |
| XRP | XRP Ledger | `rhyB1LeAQq5rLDtQmynmKJvEkXJhfZT7qo` | <img src="docs/donate/xrp.png" width="130" alt="QR code of the XRP address"> |
| BNB | BNB Smart Chain (BEP-20) | `0x83e020F2A39640d97e41f98b0AF74DB6dB5F910E` | <img src="docs/donate/bnb.png" width="130" alt="QR code of the BNB address"> |
| Dogecoin (DOGE) | Dogecoin | `DPwJCuEcbEJRDHAmyaPfwJCx4NUZ2Cw1dm` | <img src="docs/donate/dogecoin.png" width="130" alt="QR code of the Dogecoin address"> |

Please check the network before sending crypto: funds sent on the wrong one may be lost.

## License

© 2026 robytweaks. All rights reserved.

You can use this extension and modify your own copy for personal use. Publishing it in an extension store, or redistributing it in any other way, is not allowed without permission. See [LICENSE](LICENSE).

## Disclaimer

This is an unofficial project, not affiliated with SteamTrades, SteamGifts or Valve.
