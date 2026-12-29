# Orrery for Stellar Hacks Full Orbit

Draft for submission. The field names below are for preparation. Verify
the final form on [DoraHacks](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail)
before sending.

## Short description

Orrery lets groups collect USDC and approve payouts on Stellar. Agents
can send scheduled payments and balance funds without the owner’s key.

## Project description

A club collects dues on several networks. The workshop speaker wants
USDC on Base. Who makes the next payment if the organizer is offline?

In Orrery, the owner approves the recipient, amount and schedule. Members
can see the plan and follow each receipt. Any account can send a payment
when it is due and funded. Pilot does this automatically. In our testnet
example, the owner approved twelve payments with one signature. Pilot
sent the first 0.50 USDC. The speaker received it on Base Sepolia eight
seconds later.

The same club can hold funds on seven networks. An agent can move USDC
between registered accounts without taking custody. A Soroban contract
on Stellar checks the route, amounts, fees and time available before
payouts. Each transfer must improve the balances enough to justify its
cost. In one test, Stellar refused an outside address. The same account
later helped the club and claimed a reward.

Pilot uses fixed rules. A separate AI experiment shows how the contract
handles requests from software that follows a malicious memo.

These are project examples on testnet. The owner can cancel unpaid
payouts. The yield account is simulated. New treasuries start on Stellar.
Owners without a guardian can add vaults on other networks. The replay
uses Comet Club v5. The current treasury uses v6.

## Links and evidence

- [Source and setup](https://github.com/astrorehan/orrery) and
  [guide for judges](../JUDGE.md)
- [Site](https://useorrery.xyz/) and [interactive replay](https://useorrery.xyz/#/agents/payment)
- [Product walkthrough](agent-walkthrough.mp4) and [English captions](agent-walkthrough.srt)
- [Comet Club on Stellar testnet](https://stellar.expert/explorer/testnet/contract/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP)
  and [the treasury desk](https://stellar.expert/explorer/testnet/contract/CCNV5ONODZOHGRVEH3GNMIXJ7D3YFRMUAY4IBBLESMHKNIJJM2YA733W)
- [Pilot’s payment](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d)
  and [the Base receipt](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff)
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
