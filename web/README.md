# Orrery web

The site for Orrery: an overview, the live treasury, the challenge, docs and
terms. React and Vite, styled with Lumen (UI Collection #001). It reads the
hub straight from Stellar testnet, so it needs no backend.

```
cd web
npm install
npm run dev        # http://127.0.0.1:5180, /api proxied to a local console on :8787
npm run build      # type check, then web/dist
npm run preview    # serve web/dist on :5181
npm test           # XDR, law codes and laws parity
```

## Where the data comes from

- **Hub state**: the console's `/api` when the site is served by `npm run
  console` (the console serves `web/dist` at `/` once it is built). Otherwise,
  or when `VITE_DATA=chain`, the browser simulates the hub's `state()` on
  Soroban RPC.
- **Events**: Soroban RPC `getEvents`, from the hub's deploy ledger, or the
  oldest ledger the RPC still keeps (about 7 days).
- **Spoke balances**: `balanceOf` on each spoke chain's public RPC.
- **Challenge**: `quote_move`, `execute_obligation`, `flag_overdue` and
  `register_venue` simulated against the live hub, the last with enforced
  auth so a missing owner signature fails as it would on chain. With **Sign
  and send**, each move goes out as a real `move_funds` instead: the tab
  makes a throwaway account with WebCrypto's Ed25519, friendbot funds it, and
  `src/data/signer.ts` builds, signs and submits the transaction with the
  same small XDR codec (no SDK). The key stays in the tab's sessionStorage.
  Once the hub owes the account tips, **Claim** adds its USDC trustline and
  calls `claim_tips`.
  `#/challenge/move/<from>/<to>/<amount>` fills in a move, which is how the
  treasury page's next lawful move links to it.
- **Build time**: `deployments.json` (addresses, venues, the project's own
  agent accounts, which the lists label, and recorded runs;
  runs not yet recorded on the current hub come from `history`, labelled with
  the hub they ran on), `chains/*.json` and the law codes in
  `contracts/hub/src/errors.rs`.

## GitHub Pages

`.github/workflows/pages.yml` builds with `VITE_DATA=chain` and deploys
`web/dist` on every push to `main` that touches the site or its inputs.
Routes are hash based (`#/treasury`), so any static host works.

## Design

Lumen's parts live in `src/lumen/` (copied from the UI Collection). The
pictures on the overview (`src/components/LawArt.tsx`, `OwnerArt.tsx`) are
built from them: the grid stage, the clock face, paper cards and orbs. Chain
marks in `src/assets/chains/` come from web3icons (MIT); the licenses are in
`public/third-party-notices.txt`.
