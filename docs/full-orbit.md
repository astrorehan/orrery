# Orrery for Stellar Hacks Full Orbit

Draft for submission. The field names below are for preparation. Verify
the final form on [DoraHacks](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)
before sending.

## Short description

Your treasury. Your payment agent. Collect USDC across seven networks, approve
payouts on Stellar, and let agents send due payments or balance funds without
holding the owner’s key.

## Project description

**Your treasury. Your payment agent.**

Collect USDC for a club, hackathon prizes, or recurring personal payments across
Stellar and six EVM networks. Only the owner approves recipients, amounts, and
schedules. Everyone can see the balance, the plan, and each receipt.

Once a payment is due and funded, any account can send it—and an agent can run
it while the owner is offline without ever holding an owner key:

- **Personal AI agents (`#/agents`).** Open a treasury, verify ownership with a
  browser account, wallet, or LetMeIn passkey, and pick **Watch only**, **Ask me
  first**, or **Automatic** with per-action limits and allowed networks. The
  hosted worker checks Stellar every 30 seconds, uses Muse Ember 1.1 inside your
  policy bounds, and verifies owner proofs and exact instalments through the
  stateless [agent guard](https://stellar.expert/explorer/testnet/contract/CA7QH6Q6NKED5TC2QXHYKQIXIPFJZYWX6WIX2TW3HN55T5VDSDDLVFFK).
- **Permissionless cross-chain balancing.** A treasury can hold vaults on six
  EVM testnets connected over Circle’s CCTP V2 and Forwarding Service. Any
  account (or MCP client) can call `move_funds` for a small reward; a Soroban
  contract checks perimeter, conservation, and convergence rules on chain and
  refuses invalid moves with a numbered code.
- **Interactive 90-second replay (`#/agents/payment`) and live Challenge
  (`#/challenge`).** Follow Pilot’s 0.50 USDC speaker payment arriving on Base
  Sepolia in 8 seconds, Pilot’s 5 USDC rebalance to Arc, and 19/19 refused
  attack attempts followed by a rewarded honest move.

These are project examples on Stellar testnet. The owner can cancel unpaid
payouts. The yield account and Comet Club’s passkey authenticator are simulated.
New treasuries start on Stellar; owners without a guardian can add vaults on
other networks. The replay uses Comet Club v5; the live treasury uses v6.
375 automated tests across seven suites (plus 292/301 mutants caught and 10
verified on-chain contracts).

## Links and evidence

- [Source and setup](https://github.com/astrorehan/orrery) and
  [guide for judges](../JUDGE.md)
- [Site](https://useorrery.xyz/), [agent dashboard](https://useorrery.xyz/#/agents),
  [interactive replay](https://useorrery.xyz/#/agents/payment), and
  [live challenge](https://useorrery.xyz/#/challenge)
- [Product walkthrough](agent-walkthrough.mp4) and [English captions](agent-walkthrough.srt)
- [Comet Club on Stellar testnet](https://stellar.expert/explorer/testnet/contract/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP),
  [the treasury desk](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W),
  and [the agent guard](https://stellar.expert/explorer/testnet/contract/CA7QH6Q6NKED5TC2QXHYKQIXIPFJZYWX6WIX2TW3HN55T5VDSDDLVFFK)
- [Pilot’s payment](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d)
  and [the Base receipt](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff)
- [Personal agent testnet receipts](personal-agents.md#testnet-receipts)
  (automatic mode, one-time review, and offline Arc round-trip)
- [Reproduction guide](agent-demo.md). From a clean clone, run
  `npm run demo` with Node 22.12 or later. No wallet or keys are needed.

## Before sending

1. Check the [event page](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)
   and [rules](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/rules).
   [Lumen Loop](https://lumenloop.com/events/stellar-hacks-full-orbit)
   lists the cutoff as 29 December 2026 at 20:00 UTC. That is 30 December
   at 03:00 in Jakarta. Aim to submit on 29 December in Jakarta.
2. Confirm that the public source revision includes the replay and video.
   Record the commit ID. Check the test results for that commit.
3. Check that the public site opens the three steps, the first receipt
   and the current treasury in a fresh browser. Confirm both contract
   IDs against [deployments.json](../deployments.json).
4. Use the final public video URL in the form. Check playback without
   signing in. The walkthrough is separate from the launch film.
5. Check all required fields, team details and declarations with the
   entrant. Save the platform receipt after submission.
