# Orrery web

The site has a landing page, the app (treasuries, bill splits, the challenge), a
payer's checkout, docs and terms. React and Vite, styled with Lumen (UI
Collection #001). It reads and writes testnet from the browser. Hosted
personal agents use a separate [owner API](../docs/personal-agents.md).

```
cd web
npm install
npm run dev        # http://127.0.0.1:5180, /api proxied to a local console on :8787
npm run build      # type check, then web/dist
npm run replay     # check the records and create ../target/orrery-replay.html
npm run preview    # serve web/dist on :5181
npm run lint
npm test
```

## What a page must do

Say what the money is for, who gets it and who decides, in that order. A
visitor is told who they are in a treasury (its owner, its guardian or a
guest), and what only someone else may do is shown as theirs, not hidden.
Pages say network, target, transfer, reward and helper; the contracts' words
(pocket, band, flight, tip, mover) stay in the docs.

`public/privacy.html` says what the site keeps, what becomes public and what
happens to a Google login. Change it with the code: Google links to it.

## Pages

`src/main.tsx` picks the page and its frame (`src/components/Shell.tsx`):

| Route | Page | Frame |
|---|---|---|
| `#/` | Landing | Site header |
| `#/agents`, `#/agents?treasury=<address>` | Personal agent setup, activity, payments, MCP configuration and transfer simulator | App |
| `#/agents/payment`, `#/agents/transfer`, `#/agents/challenge` | Three read-only Comet Club recordings with transaction links | Site header |
| `#/app` | Your treasuries, ones you were sent, and the examples | App |
| `#/new?kind=prizes` | Opening one (`pool`, `prizes` or `cash`) | App |
| `#/split` | Divide a bill, open a treasury and approve one payout | App |
| `#/t/<address>` | One treasury: who put in, the pot, who gets paid | App |
| `#/t/<address>?put&amount=<usdc>` | The same, asking for that amount; `?put=network` is where a wallet's own browser starts | App |
| `#/t/<address>?get=<what for>&after=<number>` | Asks somebody where to pay them: an account made here, a passkey's, or their own address. They get a line to send back and, once a payout by that name comes after that one, its receipt | App |
| `#/t/<address>?payout=<number>` | One payout from first to last. On a bill this is also where to contribute, with `&via=network` to continue in a wallet | App |
| `#/t/<Comet Club v5>?payout=4&first` | The speaker's first receipt, even after later payments | App |
| `#/t/<address>/payouts`, `/activity`, `/people` | The plan, the history, everyone in it | App |
| `#/t/<address>?be=guardian&notice=<seconds>`, `?be=owner` | An invitation to hold a key; with `&agreed=<signature>`, the answer to it | App |
| `#/t/<address>/networks/<tab or network>` | Balances, transfers, helpers; a treasury on Stellar alone has no such page | App |
| `#/challenge`, `/injection`, `/recorded` | A visitor's own tries, each a signed transaction; the injection run; every try on record | App |
| `#/challenge/move/<from>/<to>/<amount>` | The same, with that try filled in | App |
| `#/pay` | Asking for a payment into a network | App |
| `#/pay?amount=<usdc>&ref=<text>` | The payer's checkout | The mark alone |
| `#/docs/<chapter>` | One chapter to a page | Site header |

`src/data/route.ts` reads them, and the older `#/treasury/…` links too.

## Where the data comes from

- **The agent dashboard** reads the selected treasury and its events. Transfers
  and rewards name the helper. For other actions, the dashboard matches
  transaction hashes to the last 50 Stellar operations of each agent on
  Horizon. The console can also report when each hosted agent last read
  Stellar. Public transactions alone cannot show if an agent is running.
  A hypothetical contribution uses Pilot’s planner in the browser. A custom
  transfer uses an unsigned `quote_move` simulation on Stellar.
- **Personal agents** run on the server when the browser closes. A one-time
  owner signature opens a private read session. Each change or approval
  requires another signature. The browser keeps only the selected address
  across visits. The server checks the treasury, consults Muse for eligible
  actions and uses a fee account to submit them. Run
  `node bench/agents.mjs --personal` to verify the browser signer, guest
  access, setup, persistence, pause and removal against local fixtures.
- **Connect MCP** generates a client entry with `ORRERY_HUB` set to the
  selected treasury. The default `mcp --read-only` server lists and accepts
  only `orrery_state`, `orrery_best_move` and `orrery_quote_move`.
- **The [agent replay](../docs/agent-demo.md)** reads a small, fixed set
  of events. It needs no accounts or live network data. From a production
  build, run `node bench/agents.mjs` with `PLAYWRIGHT` set to a Playwright
  installation. Use `BROWSER=webkit` for the WebKit run. After
  `npm run replay`, use `node bench/agents.mjs --file` to check the
  standalone file with its network connection disabled.
- **A treasury**: the desk's `page()`, simulated on Soroban RPC, in one read:
  the hub's state, the card, the givers and the payouts' labels. Served by
  `npm run console`, the live treasury's state comes from its `/api` instead,
  unless `VITE_DATA=chain`.
- **History** comes from RPC's `getEvents` (about 7 days). The project's
  hubs and examples also have `public/archive/<hub>.json` for older events.
  A paid bill offers a text copy of its receipt with full transaction links.
- **Balances on other networks**: `balanceOf` on each chain's public RPC.
- **Payouts to other networks**: Circle's service names the transaction that
  brought one there (`src/data/delivered.ts`). Until it does, the page says
  the payout is on its way.
- **At build time**: `deployments.json` (addresses and recorded runs),
  `chains/*.json`, the error codes in the hub's and the desk's `errors.rs`,
  and the number of tests in each suite.

The folders and the open page share one reading per treasury. A folder on
its own refreshes every 30 seconds. The open treasury checks state every
6 seconds on chain or 4 seconds through the console. The tab and any open
window tell `src/data/store.ts` when they also need events or other networks'
balances. The console already includes balances. A payment link checks for
earlier payments with that reference on every visit.

## Signing

`src/data/xdr.ts` is a small codec for the few transactions the site sends,
checked against the Stellar SDK in `ts/test/xdr.test.ts`. `src/data/signer.ts`
simulates, signs, sends and waits. The signer is one of two
(`src/data/account.ts`):

- **An account made in this browser**, an Ed25519 key in localStorage, funded
  by friendbot. It can be copied out and pasted in on another device.
- **The visitor's own wallet**, through Varial (Freighter's new name).

A [LetMeIn](https://github.com/astrorehan/letmein) account can own a treasury,
or be paid by one and send that USDC on to another Stellar address
(`sendUsdc` in `src/data/signer.ts`). A passkey approves its calls. The
browser account sends the transaction and pays the fee. It cannot approve calls
for the LetMeIn account.

`src/data/letmein-key.ts` uses the [local copy](vendor) of
[`letmein-stellar@0.1.0`](https://www.npmjs.com/package/letmein-stellar/v/0.1.0).

- **It signs what the site built.** The call, and the calls it makes in turn
  that need the owner (`inside`), are written here from what is on the page.
  What a node suggests is never signed.
- **The treasury knows its address only**, never its name.
- **No payout before there is a guardian.** `planPayouts` in `src/data/desk.ts`,
  the only way the site approves one, reads the treasury first
  (`src/data/guard.ts`): payouts must wait (an hour, a day or three days), and a
  guardian must hold a key that is not in this browser. Naming the guardian
  sets both, with a wait of 14 days before the owner alone can replace them,
  twice the week a new phone waits. Whoever stops halfway finds the next step
  on the treasury's page. These are limits of this website on contracts that
  don't have them: another program could have the same passkey approve without.
- **Trying again on the same form opens no second treasury.** Its address follows from the owner
  and a salt the form keeps, so the site works it out before it signs.
- **The alarm needs an open app page.** `LetMeInAlarm` asks the network every 20
  seconds while the site is open, about the last week, which is what a node
  remembers. When it cannot ask, it says so. Nobody is told while the site is
  closed.
- **Half an answer is no answer.** If not every rule of the account can be read,
  the site says so, and opens no treasury for it.
- **Its passkey works on this site only.** Browsers tie a passkey to a domain.
  A practice account opened on LetMeIn's own site comes in here as a new phone
  does: with its spare key, after the wait. One with a Google login doesn't,
  because that login was made for another app.
- **The spare key** is a Google login, or a practice one that anybody can use,
  for trying it out. Google's goes to Orrery's own client ID and the
  verifier and directory made for it (`letmein` in `deployments.json`). Its
  window comes back to the front page, so `src/main.tsx` looks for it before it
  draws anything. The console and `npm run preview` have other addresses, which
  Google refuses: use the site, or `npm run dev` at `http://localhost:5180`.

A giver with no USDC gets it on testnet's exchange, in the same step.

Naming a guardian or a new owner takes two people's signatures.
`src/data/agreement.ts` packs the second one, for one call of one treasury,
into a link that carries it back (`src/data/keys.ts`). No link holds a key.

A payee without an address gets a link too (`src/components/GetPaid.tsx`) and
sends back one line, which `answers` in `src/data/payouts.ts` puts in its row.
Until the owner signs, the plan waits in localStorage (`src/data/draft.ts`).
Afterwards the same link shows that payout (`src/components/Receipt.tsx`).

A giver whose USDC is on another network signs there with their own Ethereum
wallet (`src/data/wallet.ts`, no EVM library). `src/data/arriving.ts` then
follows the burn: it waits for Circle's signature, has the treasury collect
the money from the browser's own account, and keeps a note in localStorage
until it is in, so a page closed halfway goes on at the next visit.

## Hosting

https://useorrery.xyz is served by Vercel, which builds every push to `main`
with `VITE_DATA=chain`. `.github/workflows/pages.yml` publishes the same site
to GitHub Pages, also every hour, with the event archive brought up to date.
Vercel passes `/archive/` on to that copy ([vercel.json](../vercel.json)), so
both show the same history. Keep the Pages workflow running. Routes are hash
based, so any static host works.

The docs have their own address, https://docs.useorrery.xyz: the same Vercel
project and build. `elsewhere()` in `src/data/route.ts` sends each page to its
own address. Every other host serves both.

## Design

Lumen's parts live in `src/lumen/` (copied from the UI Collection). A use has
one object (a tin, a cup, a safe) and a network one planet
(`src/components/World.tsx`), the same everywhere: renders from
[art/](../art/README.md). Under reduced motion the landing page's orrery and
its scenes stand still. Chain marks in `src/assets/chains/` come from web3icons
(MIT); the licenses are in `public/third-party-notices.txt`.

## Bill checks

From `web/`, with Node 22.18+ or 24 and Playwright installed, run

```sh
VITE_DATA=chain npm run build
PLAYWRIGHT=/path/to/node_modules/playwright node bench/split.mjs
```

The check opens the built site in Chromium and replays the [public testnet
bill](../docs/progress.md#splitting-a-bill). It needs no server or keys and
sends no transactions. It checks the calculator, a changing share, the QR
code, the Send button, receipt downloads and an outage at three widths with motion
on and off. Set `BROWSER=firefox` or `BROWSER=webkit` to change engines.
For a live read of the same payments, run `npm run stats -- --bill` at
the repository root.

## Motion checks

Run `node bench/motion.mjs http://127.0.0.1:5181/` against a built preview.
Set `PLAYWRIGHT` to the path of a Playwright installation with Chromium. The
check holds a script back to exercise the loading screens and blocks testnet.
It checks navigation, form feedback, dialog focus and the overlay scrollbar
on desktop and phone, with and without reduced motion.

## Measuring the site

[Performance](../docs/performance.md) has the before and after numbers and
commands for cold visits, navigation, idle CPU, scrolling and a long history.
The comparison scripts in `bench/` replay the same public testnet readings
on both builds. They need no keys and send no transactions. The snapshot
stays outside `dist/`.
