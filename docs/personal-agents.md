# Hosted personal agents

[Open Agents](https://useorrery.xyz/#/agents) on Stellar testnet. Select a
treasury you own. Verify with its browser account, wallet or LetMeIn passkey.
A guest or guardian can read the treasury's public activity. Only the current
owner can read the private history or manage its agent.

## Owner controls

1. Choose **Watch only**, **Ask me first** or **Automatic**. Select payouts,
   transfers or both.
2. Choose payout destinations and both ends of transfers. Set the balance
   alert and the maximum amount per action, including delivery. Automatic
   mode has an optional lower threshold for review.
3. Check the summary and confirm. Instructions can guide Muse inside these
   limits. Keep secrets out of instructions.

Close the browser after activation. The server checks the treasury about
every 30 seconds. Alerts and requests appear on the dashboard. Open it
again and verify ownership to see them. A review expires after 15 minutes.
**Allow once** applies to the exact action shown. A standing order can have
more than one due instalment. Each needs its own decision.

**Pause** stops new work. It cannot cancel a transaction already submitted.
In review and automatic modes the shared Orrery Keeper and Pilot leave the
selected tasks to this agent. This includes actions outside its limits and
times when the agent is paused. Turn off a task, switch to watch mode or
remove the agent to give the work back. The relayer still delivers messages.
Anyone on Stellar can send a funded, due payout or make a lawful transfer.
An owner who needs to stop a scheduled payment must cancel it on the treasury
before anyone sends it. A guardian may veto it.

## Authorization and execution

- The browser builds the signed request locally. It binds the test network,
  service, guard, treasury, owner, action, settings or proposal, revision,
  one-time challenge and expiry. A URL cannot authorize a change.
- The API accepts only treasuries known to the desk. It consumes a challenge
  once and verifies the proof with an enforced Stellar RPC simulation of
  [agent_auth](../contracts/agent-guard/src/lib.rs). It checks the owner
  again on each request. An in-memory read token lasts 30 minutes. A write
  always needs a fresh signature.
- The worker uses one Node process for up to ten active agents and permits
  at most three concurrent checks. SQLite stores one setup per treasury,
  up to 50 stored setups including paused agents, and the latest 60 entries
  for each. The worker drops obsolete settings when it observes an owner change.
- A private MCP session gives Muse one tool. It can pick one numbered
  option or wait. Summaries omit addresses and treasury names. A quota allows
  one call per minute and 48 per UTC day per treasury. The service also
  limits all treasuries together to 480 calls per UTC day. Removing an agent
  keeps the usage counter until the next UTC day.
- Before submission the worker checks the revision, owner, balance, due date,
  task, network and amount again. Transfers need a fresh quote and deployed
  Orrery vaults. The stateless guard checks the owner and the exact payout
  instalment at execution. The hub applies its normal rules. The server has
  a separate test XLM fee account. It has no owner key or withdrawal rights.
- A pending transaction hash is written to disk before the first broadcast.
  After a restart the worker checks that hash first. An unresolved transaction
  pauses the agent after three minutes. Check its receipt before resuming.

## Run the service

Use Node 22.23 or later on the server. Run `npm ci` at the project root.
The testnet guard is already recorded in [deployments.json](../deployments.json).
Only a fresh testnet deployment needs `npm run deploy-guard`. The deployment
script checks the uploaded bytes and refuses to replace an existing guard.
Use `npm run ttl -- check` to check code and instance lifetimes.

1. Give the service a private directory for `.orrery`. For versioned releases,
   link `.orrery` to the same persistent state directory in each release.
   Keep this directory out of the site and source control. Set the directory
   mode to 0700 and the process umask to 0077.
2. Set `ORRERY_LLM_KEY` in the service environment. The default model is
   `muse-ember-1.1`. Use `ORRERY_AGENT_ORIGINS` for the exact allowed site
   origins. Set `HOST`, `PORT` and `ORRERY_AGENT_PROXY` for your private
   interface and reverse proxy. The public site uses `https://agents.useorrery.xyz`.
3. Install [orrery-personal.service](../ops/orrery-personal.service) as a
   systemd user unit. Check the paths and network addresses. Enable lingering
   for this user. Run `systemctl --user daemon-reload` and
   `systemctl --user enable --now orrery-personal`.
4. Once the database exists, set `ORRERY_PERSONAL_DB` on the shared
   [orrery-agents](../ops/orrery-agents.service) service to its absolute
   `personal.sqlite` path. Restart the shared service with this version of
   the code. Its read-only connection checks task assignments, including
   just before broadcast. Without that setting shared helpers act independently.
5. Use [the Caddy site](../ops/orrery-personal.caddy) on the host's existing
   proxy. Validate the configuration before reload. Only the four API paths
   need HTTPS. Keep the worker port and console private.

For local development, `npm run personal` listens on `127.0.0.1:8788` by
default. Use `ORRERY_AGENT_ORIGINS=http://127.0.0.1:5180` and start Vite
on that origin. The development proxy sends `/personal-api` to the local
worker. A production build always uses the HTTPS service. Use the same guard
address and desk on both sides. No development mode bypasses owner checks.

## Check a release

- Run `npm run typecheck`, `npm test`, `cargo test -p orrery-agent-guard`,
  and the site checks in [web/README.md](../web/README.md).
- Check `GET /v1/health`. It reports scheduler health, network and configured
  model. Only a completed decision proves that the model answered.
- Verify that an unsigned `POST /v1/status` returns 401. A guest signature
  and a reused challenge must fail. Use a disposable testnet treasury to
  check setup, closing the browser, restart, review, pause and removal.
- Check both services with `systemctl --user is-active orrery-personal
  orrery-agents`. If a release fails, point the affected service back to its
  prior release, retain the database and account files, then restart it.
  Keep the shared assignment reader enabled while private tasks exist.

## Testnet receipts

On 28 December 2026 UTC a disposable [test treasury](https://useorrery.xyz/#/t/CAA7GHT5EUN73B35JJFY5PA3XQBKYUVTQASUIYX6ZLJYJHIRWNMHEBTD)
sent two 0.01 USDC payments through the personal agent. One used
[automatic mode](https://stellar.expert/explorer/testnet/tx/ea4b2399c3079e1d46c512869113ff7a4916c9314f27952b7f0eda611beda327).
The other used [one-time review](https://stellar.expert/explorer/testnet/tx/9ab4a8781dce3f478002bfd9382d564c1a3ce27192ce4c210311e065ff2af8cf).
The receipts show the ledger actions. The choice of mode is private.

With the browser closed, the worker sent 0.10 test USDC
[to Arc](https://stellar.expert/explorer/testnet/tx/e786883d3e936a65c38195877f188e15b2acf05d98cf031d724cdbec34654326).
The hub recorded the [receipt](https://stellar.expert/explorer/testnet/tx/06711a929a81b65bcfbe06eaff2bf4e1da25cde2bf2fa427f1f427ac25900e71).
After the owner changed the target, the worker requested
[its return](https://stellar.expert/explorer/testnet/tx/678cb2d2aeb305492fc2681ea00b11c56f01ec8bafa77e51855d681c8f9be1e4).
It [landed on Stellar](https://stellar.expert/explorer/testnet/tx/254250e6ae01c3cee7aefccf3f3debb7b704c9e07a286d855778bfa6ef8028b4).
The test agent was removed after both balances matched.
