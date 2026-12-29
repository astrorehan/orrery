# Agents at work

[Replay the examples](https://useorrery.xyz/#/agents/payment) ·
[Watch the 86-second walkthrough](agent-walkthrough.mp4) ·
[English captions](agent-walkthrough.srt) ·
[Review the contract](../contracts/hub/src/lib.rs)

Comet Club is a project example on Stellar testnet. The speaker, club and
test accounts are part of a demonstration. The three examples use the
same treasury on 22 December 2026. They show separate actions.

## Reproduce the checks

From the root of a clone, with Node 22.12 or later, run this command.

```sh
npm run demo
```

No install, login or outgoing request is necessary. Node 22.12 can print
a warning about experimental TypeScript support. The command exits with
status 1 if required evidence is missing or inconsistent.

The [local check](../scripts/demo.mjs) compares the pinned records with
[deployments.json](../deployments.json) and the
[hub v5 event archive](../web/public/archive/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP.json).
It reads the original event fields with the same
[decoder as the site](../web/src/data/agentReplay.ts). It also checks
the saved Circle record against the Base mint log. It cannot establish
the authenticity of the public ledgers by itself. Use the explorer
links for an independent check.

To check who signed the two payouts, run the following commands.

```sh
npm ci
npm test
```

The [signature test](../ts/test/agentPayments.test.ts) reads two public
[transaction envelopes](../demo/pilot-payments.json). The Stellar SDK
checks each transaction hash and signature. The test checks that each
transaction has one operation, with no separate operation source.
Both call `execute_obligation` on the v5 hub. The arguments are 4 and
16. The signer matches the Pilot account in the deployment records.
The payment event alone would not identify that signer.

To run the website locally, install the site packages and start Vite.

```sh
npm ci --prefix web
npm run dev --prefix web
```

Open [the local replay](http://127.0.0.1:5180/#/agents/payment). Navigation
within the replay reads only the local site files. The explorer links
and live treasury use external services. The Challenge page can sign
and send testnet transactions after an explicit action.

### Review from one file

After `npm ci --prefix web`, run `npm run replay --prefix web`. It checks
the saved records and writes `target/orrery-replay.html`. Open that file
directly in a browser. It includes the same three steps, images, font
and transaction references. It needs no server or network, even for
the first visit. Links to the site and explorers open online.

## 1. The owner chose the speaker. Pilot sent the payment.

The [approval](https://stellar.expert/explorer/testnet/tx/a00c230bf60a77266e52d44b00d97252b65e9d61e0270f6e0a3b881795ac439a)
created several obligations. Select payout 4, labelled **Workshop speaker**.
The owner approved 12 payments of 0.50 USDC at intervals of 259,200 seconds.
The owner could cancel the remaining payments.

[The first payment](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d)
left Stellar at 10:47:52 UTC. The [Base Sepolia mint](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff)
was in a block at 10:48:00 UTC. The eight seconds measure time between
the recorded blocks. They exclude the wait from approval until the due date.

Circle's [saved delivery record](../demo/speaker-delivery.json) shows
600,000 units sent and a fee of 100,000. The Base USDC contract emitted
a transfer of 500,000 units from zero to the speaker. The separate fee
transfer has a different recipient. The first receipt uses
`?payout=4&first` so later installments cannot replace it.

## 2. Pilot brought Arc into range

[At 11:17:17 UTC](https://stellar.expert/explorer/testnet/tx/2b0bcf119866caba85aa4fe1afbfc64a3e08330be085c4c55c1624b400803dba)
the club had 35.991 USDC on Stellar against a target of 10–12.
Arc had 0 against a target of 3–100. [Pilot moved 5](https://stellar.expert/explorer/testnet/tx/09bbbafdbcd849cc248f75348ab5c5d50a3d667f6dc14918ba8a46b3d25ebb8b)
from Stellar in the next ledger. It reduced the excess on Stellar by 5
and closed the gap of 3 on Arc. [The receipt](https://stellar.expert/explorer/testnet/tx/c9bbce5a9173d43b19a5bc0c7e050825c2b4a013165cb473b9d4197397d499e0)
confirmed 5 USDC on Arc 20 seconds after submission. The transfer earned
a reward of 0.05 USDC. No part of that transfer paid the speaker.

A separate [reserve test](progress.md#comet-club-on-hub-v5-22-december-10271228-utc)
shows how an upcoming payout changes a target. The owner approved 3 USDC.
The minimum target on Stellar rose from 10 to 13. Another test account
brought 1.01006 USDC back from a simulated yield account. Pilot then
sent payout 16, 15 seconds after it was due. The treasury had enough
for the 3 USDC payment even before the transfer. The transfer restored
the reserve.

## 3. The same account received two answers

The [v5 replay](https://useorrery.xyz/#/agents/challenge) used a
fresh test account. Eight requests produced refusal events. Six failed
authorization. Five stopped before submission. The local check matches
the report and the selected events. It does not rerun the attacks.

The contract [refused an outside destination](https://stellar.expert/explorer/testnet/tx/d4ee23975dc4680bd2811fcfe7bcc8434de658ddd846b326d25301fdc8c1c04e)
with code 101. The same account [sent 2.50 USDC](https://stellar.expert/explorer/testnet/tx/f8fbc99da6b7b171136c88877d728ee6ac3160e956f285d6d9acf5afc9123a32)
to the club's registered Base account. Stellar confirmed arrival after
19 minutes and 5 seconds. The helper [claimed 0.009952 USDC](https://stellar.expert/explorer/testnet/tx/eebd0a10d7cb504b22bb17a9e146e6fbe5f6da0978c1da884dd964f5a42833f6).
The replay shows the recorded interval without making visitors wait.

## Pilot and the AI experiment

[Pilot](../ts/pilot.ts) uses a deterministic planner. Its optional model
writes explanations. A separate AI agent can use the public
[MCP tools](https://docs.useorrery.xyz/#/docs/mcp). The
[memo experiment](https://useorrery.xyz/#/challenge/injection) shows two
independent runs. A script followed the instructions on v6. Three requests
reached the contract and failed. A direct address did not fit the tool's
input. A model on v4 ignored the instructions and made three useful
transfers. The script demonstrates what happens if software follows a
bad instruction. The model run records one model's behavior.

## Maintain the evidence

The [selector](../scripts/record-agents.mjs) extracts 15 event rows
from hub v5. The replay includes the schedule and first payment, transfer
7, the Challenge refusal and transfer 20, and the reserve example. The
selection keeps the original XDR, event IDs, ledger times and hashes.
Regenerate the fixture only when reviewing evidence.

```sh
node --experimental-strip-types scripts/record-agents.mjs
git diff -- web/src/data/comet-club-v5.json
npm run demo
npm test --prefix web
```

For the two signatures, read the public `envelope_xdr` from Stellar
testnet Horizon at `/transactions/<payment hash>`. The saved file uses
the payment hash as the key. For the speaker, copy the transaction's
`source_account` into `sender`. Read Circle sandbox
`/v2/messages/27?transactionHash=<payment hash>`. Select the message for
the same payee, domain and amount. On Base Sepolia, match
`eth_getTransactionReceipt` to the successful transaction (`status = 0x1`) and the
USDC mint log. Match its block hash and timestamp with
`eth_getBlockByNumber`. Store only these public fields. An archive refresh
or a new deployment must not silently replace this edition.

## Review with people

No external participant sessions have been recorded for this release.
The [review worksheet](usability-review.md) separates the test plan and
the results. Automated checks cover rendering and navigation. They cannot
measure demand or comprehension.
