# Orrery implementation plan for Full Orbit

Proposed on 24 December 2026. The [implementation guide](agent-demo.md)
and [build log](progress.md#agents-at-work) describe the work completed
locally. All dates in this plan use Jakarta time (WIB).

## Product decision

Keep the shared treasury. Show the work an agent can do for a group, the
authority the owner keeps, and the checks that Stellar performs.

Start with a community that runs workshops. Sponsors contribute USDC.
The organizer approves a series of payments. A speaker wants payment on
Base. Members want to see the plan and check the receipt. The organizer
does not want to sign again every time a payment falls due.

This is our first audience to test. The example accounts belong to the
project. Customer adoption remains unverified.

Preserve the [reasons for the December pivot](decisions.md#who-it-is-for).
Visitors must be able to answer four questions after the first visit.

1. What is the group collecting money for?
2. Who approves a payout and who can send it?
3. What work can an agent do without the owner's key?
4. What stops the agent from choosing a new recipient?

### Scope by priority

| Priority | Deliverable | Completion test |
|---|---|---|
| P0 | Keep the group use case clear and make the agent visible | A visitor can open the demo in one action from the first screen on a phone or desktop. |
| P0 | Add a read-only replay of Comet Club on Stellar testnet | A visitor can follow the evidence in 90 seconds without a wallet, a console server or a working RPC endpoint. |
| P0 | Connect the replay to the product | A visitor can open the actual payment receipt, inspect current transfers, and get back to the replay. |
| P0 | Provide a reproducible check and a short README | A clean clone can check the recorded events with one command. The output states what it checked locally. |
| P0 | Test comprehension with 3–5 external participants | Record the tasks, results, changes and remaining uncertainty. Report any shortfall in participation. |
| P1 | Explain the separate AI experiment and show a payout reserve example | Each has its own sources and limitations. A visitor can skip both. |
| P1 | Capture a short product walkthrough | The recording follows the public build and works with sound off. |
| P2 | Check the product copy against the latest Voyage cut | The product and film describe the same permissions and distinguish the testnet runs. |

### Launch film coordination

The separate film session started this change on Voyage R7. Its current cut and
the user's timecode notes guide production. The 90-second walkthrough
below applies to the web demo only. The film session controls its own
timing, shots and wording.

The product brief suggests two places to clarify the agent's role.
After the owner signs, explain that an agent can send an approved
payment when it is due and funded. Before the city gates, show how an
agent can help a treasury reach its balance targets. The same test
account can fail a check and later earn a reward for a useful transfer.
Keep that account separate from Pilot and the AI experiment.

The copy check on 24 December used Voyage R8. It matched the owner’s
approval, Pilot’s send, the eight seconds to Base, the separate test
account, the 14 submitted and five simulated attempts, and the claimed
reward. The [submission draft](full-orbit.md) lists the publication checks.

Keep the current contracts, owner permissions, fees, rewards, agent
policies and deployment addresses. Do not add a chat interface, require an
LLM key, or add networks to new treasuries in this release. Keep bill
splitting, receipts, contributions, payout planning and existing links.

### What the agent does for each user

| Situation | Who acts | What the visitor should learn |
|---|---|---|
| A payment is due while the organizer is away | A keeper or any other account | The approved amount and recipient stay fixed. A payment can wait for funds or a recipient who can accept USDC. |
| Comet Club's balances move outside the owner's targets | Pilot or any other helper | The helper can execute an internal transfer without asking the owner to sign again. The contract checks that the transfer helps enough and meets the rules for fees and time. |
| A transfer is still on the way | A relayer delivers the required messages | The group can distinguish funds in transit from funds that have arrived. |
| A helper asks to send money to its own address | The Stellar contract checks the request | A helper cannot add a destination or approve a payout. A permitted reward follows separate rules. |

Explain these roles at the point where the work occurs. A visitor should
understand the result without learning the names of all the programs.

## 1. Design the first visit

### Home

Start with this copy for testing.

> **Your group plans the payments. Agents do the work.**
>
> Collect USDC on Stellar and six other networks. Everyone can see the
> plan. Only the owner approves payouts. An agent can send them when
> they are due and funded.

Use **Watch an agent work** for the primary action and **Open a treasury**
for the second. Keep **Split a bill** visible as a direct text link on the
first screen. Check this layout at 390 px before removing the existing
primary position for bill splitting. Keep the three existing examples.
Give Comet Club a short description about workshop payments. Keep each
folder linked to its treasury.

Keep the current section about who does what. Add a compact invitation to
the replay near the network diagram. Explain that Comet Club keeps funds
on several networks. An agent can move those funds closer to the owner's
targets. A treasury opened on the site holds its balance on Stellar. It
can still collect and pay across networks. The keeper can send due payouts
for these treasuries.

Use the existing Challenge as the next question, “What happens if an
agent tries to pay itself?” Keep the three laws and the final action to
open a treasury. Avoid another full-screen animation or a second dashboard.

**Files** — [Home.tsx](../web/src/pages/Home.tsx),
[home.css](../web/src/styles/home.css), [main.tsx](../web/src/main.tsx),
[index.html](../web/index.html) and [README](../README.md).
Check the page title and social preview text for the same promise.

### Replay

Add one lazy-loaded page at `#/agents`. Use the site header and the existing
page loader, focus handling and motion preferences. Keep the page outside
the live treasury shell. The replay must not create an account, prompt for
a signature or start a live subscription.

Use a three-step selector with **Back**, **Next** and **Replay**. Give
each step a shareable hash. The first route opens the payment. Unknown
steps return to the first step. Preserve browser Back and Forward. Keep
the owner, actor, action, outcome and evidence visible without a hover.
Use one compact route diagram and a text summary. Show full amounts and
transaction links in an expandable section.

Display **Recorded on Stellar testnet**, the date, the treasury and hub
version throughout. Explain that the three examples are separate runs.
Use the same account label only when the account addresses match.

| Step | Visitor action and visible result | Evidence and limits |
|---|---|---|
| 1. `#/agents/payment` | Open the workshop plan. See 12 scheduled payments of 0.50 USDC every three days. Follow the first payment from Stellar to Base Sepolia. | Use the supplier record and payout 4. Show the first receipt and 11 remaining at that time. The recorded 8 seconds run from sending to receipt. Use the [signed transaction](../ts/test/agentPayments.test.ts) to identify Pilot. |
| 2. `#/agents/transfer` | Inspect Pilot's separate transfer of 5 USDC from Stellar to Arc. Reveal why Stellar accepted the transfer. See the receipt 20 seconds later. | Match Pilot's account, transfer 7, positive recorded improvement and arrival. Explain the owner's targets, allowed destinations and timing checks. Show 0.05 USDC earned on arrival. Do not imply this funded the speaker. |
| 3. `#/agents/challenge` | Compare a refused request to send funds to an outside destination with a useful transfer by the same test account. Reveal the reward. | Show refusal 101, then 2.50 USDC to Base Sepolia, confirmation after 19 min 5 s, and 0.009952 USDC claimed. Link to all 19 attempts. Distinguish the 14 with transaction hashes from the 5 stopped before submission. |

At the end, offer **See Comet Club now** and **Open a treasury**.
Also link the recorded Challenge and the separate AI experiment. The
visitor can choose a live view without waiting for a new transfer.

**Files** — add `web/src/pages/Agents.tsx` and
`web/src/styles/agents.css`. Register the import, preload, title, route
and focus changes in [main.tsx](../web/src/main.tsx). Reuse the account,
explorer, icon and network components where they work without live data.
Use the app's existing hash conventions and relative asset paths.

## 2. Build a small, verifiable record

Implement this before the visual replay. Use [deployments.json](../deployments.json),
the [Comet Club v5 archive](../web/public/archive/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP.json)
and the [run notes](progress.md#comet-club-on-hub-v5-22-december-10271228-utc).
Use the committed 22 December records as the source for this edition. Do
not rewrite the rolling archive to prepare the demo.

1. Extract only the selected public event rows and required run fields
   into a small, versioned fixture under `web/src/data/`. Keep the source
   hub ID, network, raw event IDs, ledger times, full transaction hashes,
   actor addresses and the destination receipt reference. Include the
   Pilot address used for that run. Document selection and regeneration.
   Never include keys, wallet state, private logs or full RPC responses.
2. Add `web/src/data/agentReplay.ts` as a pure reader. Accept the fixture
   as input. Decode rows with [events.ts](../web/src/data/events.ts).
   Keep network access, React, Vite globals and signing out of the reader.
   Load the fixture only with the replay page. Keep it out of Home.
3. Match approvals and payments by hub, transaction and payout ID. One
   approval transaction contains several payouts. Check recipient, amount,
   interval and installment count. Match transfers and arrivals by hub
   and transfer ID. Check the destination and ledger order. Match the
   Challenge claim by its recorded hash, actor and amount.
4. Use integer units for USDC. Keep seven decimals on Stellar and six on
   EVM networks. Compute durations from the relevant ledger times when
   available. Identify the Base delivery time as a recorded observation.
   A local consistency check does not independently verify a remote mint.
5. Keep approved, sent, received, reward earned and reward claimed as
   distinct states. Never infer a completed payment from a send event.
   Never infer past balances from today's balances. Show the transfer
   and its recorded improvement if no exact prior snapshot exists.
6. Add tests that compare the selected rows with the matching source
   records. Archive growth must not change a replay. A later hub or a
   new Challenge run must never silently replace one step. If the source
   changes, require an explicit fixture review before updating the demo.

### Failure handling

| Condition | Expected behavior |
|---|---|
| Missing receipt or claim | Show the last supported state and explain which evidence is missing. |
| Invalid amount, mismatched hub, account or payout | Mark that example unavailable. Do not display a success. Fail the local check. |
| No live transfer is useful | Keep the existing all-on-target result where applicable. Offer the recorded example. |
| RPC unavailable or stale | Label the live view accurately. Keep the replay accessible. Do not substitute a recording for live data. |
| Public deployment has no console API | Use recorded events and existing chain reads. No claim about whether an agent process is online. |
| Reduced motion or keyboard input | Show all outcomes as text. No timed action, drag, sound or autoplay is required. |

### One command for reviewers

Add `npm run demo` at the repository root. Use the existing dependency
bootstrap if needed. A small read-only runner should use the same
fixture and pure reader as the page. Print the three results, the source
hub, transaction links and any unverified external receipt. Exit with a
nonzero status for missing required evidence or an inconsistent result.

After dependency installation, this command must work without RPC, a
wallet, environment secrets or a running server. Test it from a clean
clone. Keep `npm run challenge` as a separate, clearly labeled testnet
command that sends transactions and can take minutes. Do not start it
from the replay or from `npm run demo`.

## 3. Connect recorded actions to current activity

- Link to the existing Comet Club payout receipt with `?payout=4` on
  the recorded hub. Build current treasury links with
  [treasuryHref](../web/src/data/route.ts). Keep the current hub and the
  recorded hub separate if the deployment changes.
- In [Networks.tsx](../web/src/pages/treasury/Networks.tsx), add a concise
  replay link near **What would help** and in **Helpers** for Comet Club.
  Keep current quotes and transfers under their existing checks. No new
  live reads are needed. Keep the Networks tab hidden for single-balance
  treasuries.
- Use one short explanation beside a current quote. Show the observed
  balance, the owner's target range, the proposed transfer and the expected
  result after fees. Use the current state and the confirmed quote. If the
  state changes, clear the old result until the new quote arrives. Label
  this as a possible action. Only a matching event proves execution.
- On the payout detail, explain who can send an approved payment and why
  it may wait. This is where someone who opens a new treasury sees the
  value of automation. Reuse the existing payout status. Do not identify
  the sender as a keeper unless the record identifies that account.
- In [Challenge.tsx](../web/src/pages/Challenge.tsx), keep
  `#/challenge/recorded` and `#/challenge/injection` accessible. Link
  back to the relevant replay step. Keep simulation and submission
  distinct. Do not preselect a signed action from any new link.
- Use [evidence.ts](../web/src/data/evidence.ts) and
  [runs.ts](../web/src/data/runs.ts) for the existing latest-run views.
  Label any difference in hub version or date from the pinned replay.

### Optional depth after P0

**Why a payout changes the target.** Use the separate v5 payout 16.
The owner approved 3 USDC. The target rose to 13 USDC. An independent
test account moved 1.01006 USDC back from a simulated yield account.
The payment went out 15 seconds after its due time. Explain the reserve
target. Do not claim that the treasury lacked the 3 USDC or that Pilot
made this transfer. Omit unsupported historical balance details.

**What happens when software follows a bad instruction.** Show the
scripted agent and the real model in separate runs. Indicate which
instructions could not be expressed, which calls failed, and which
transfers the model made. Link to the MCP documentation. Pilot follows
fixed rules. The optional model can explain Pilot's actions. A separate
AI agent can use the public MCP tools. Neither gets the owner's key.

## 4. Validate the experience

### Product tests with people

Recruit 3–5 people with permission. Include an organizer, a contributor
and someone who receives group payments where possible. Start recruitment
when work begins. Run the first session as soon as a full path works.
Use testnet examples without real money or personal wallet details.

| Task without coaching | What to record |
|---|---|
| Look at Home for ten seconds. Explain the product. | The intended user, purpose and who approves payouts. |
| Find the workshop speaker's first payment. | Time to the receipt, wrong turns and whether the participant distinguishes sent from received. |
| Explain what Pilot did and try to find its limits. | Can the participant name one useful action and explain why the agent cannot choose a payee? |
| Find the bill split and start a treasury. | Whether the new emphasis hides either existing task. Stop before any submission. |
| Describe the last time the group paid someone. | Current process, actual pain, who would use Orrery, and the reason they might decline. |

Aim for at least 80% of participants to identify the owner, explain one
agent action and reach a receipt in 90 seconds without hints. Report raw
counts and actual times. Treat any belief that an agent can approve a
payout or that a payment is guaranteed as a reason to revise the copy
and retest. A small usability test cannot establish market demand.

### Engineering checks

- Add `web/test/agentReplay.test.ts`. Cover all three examples, multiple
  payouts per transaction, missing rows, duplicates, out-of-order events,
  mismatched IDs, wrong actors, exact amounts, reward status and the
  difference between transaction hashes and pre-submission refusals.
- Test direct links, browser history, first focus, visible focus, zoom,
  reduced motion and widths of 360, 390, 768 and 1440 px. Check the demo
  with external RPC blocked after page assets load. Inspect requests for
  account creation, signing or submission. Expect none from replay.
- Repeat the existing split, open, contribution, payout, receipt and
  Challenge flows. Verify that existing URLs and the console still work.
- Run `npm run typecheck`, `npm test` and the new `npm run demo` at root.
  In `web/`, run `npm run lint`, `npm test` and `npm run build` with
  `VITE_DATA=chain`. Check a production build under a subdirectory and
  at the domain root. Keep the existing content security policy.
- Compare the production build with the pre-change build using
  [size.mjs](../web/bench/size.mjs) and [landing.mjs](../web/bench/landing.mjs).
  Check for extra startup requests, continuous idle drawing or recording
  data in the entry bundle. Record results in [performance.md](performance.md).

## 5. Delivery order

The dates are planning targets. Complete the core work first. Keep
29 December free for submission checks and recovery.

| Date | Work and dependencies | Exit condition |
|---|---|---|
| 24 Dec | Capture the baseline. Select the three runs. Start recruiting participants. Build the reader and fixture tests. | The same evidence works with a disconnected RPC. All amounts and actors match. |
| 25 Dec | Build the replay and local command on the reader. Add the first Home link. | A fresh visitor can finish the three steps without a wallet. |
| 26 Dec | Refine Home. Connect receipts, current activity and Challenge. Start usability checks. | Both new and existing paths work on desktop and phone. |
| 27 Dec | Fix user confusion. Test again. Add optional depth only if the core checks pass. | Record participant feedback, unresolved issues and changes. |
| 28 Dec | Freeze features. Run clean-clone, production, regression and performance checks. Finish the README and walkthrough. | All public claims have evidence. The primary demo and fallback both work. |
| 29 Dec | Confirm the official deadline, final public URL, source revision, contract IDs and submission fields. | Prepare the final package for submission. Record any remaining limits. |

### Walkthrough and submission

| Time | What the viewer sees |
|---|---|
| 0–15 s | A workshop organizer, group contributions and who approves payouts. |
| 15–35 s | One approved schedule and the first speaker payment received on Base. |
| 35–55 s | Pilot moves funds to Arc. The contract checks the owner's rules. |
| 55–75 s | One account gets refused, then earns a reward for a useful transfer. |
| 75–90 s | Open current Comet Club activity or the proof links. Show how to try the product. |

Put the live site, replay link, local check and testnet limitations near
the top of the README. Include short setup instructions, contract IDs,
source files, example transactions and the existing test commands. Label
the simulated yield account, optional model, owner cancellation rights
and the limits of a treasury opened on the site.

If time runs short, cut extra web motion and optional examples in
that order. Keep the payment, the Pilot transfer, the refusal and reward,
the verification command and the existing user flows. If a new page
breaks the public site, remove its links and route together. Keep the
existing recorded Challenge and payment receipt available as fallbacks.
