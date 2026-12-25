# Security

Orrery runs on testnets only. It is not audited; do not put real money in it.

## The claim to break

Anyone may call `move_funds`, so the contracts must hold on their own. The
claim: no caller, and no agent however it is prompted, can

- send money anywhere except between the owner's registered pockets, or to
  a payee the owner approved;
- make the hub count money that does not exist (`npm run books` compares the
  hub's count with every chain);
- make a move that does not bring the treasury closer to the owner's bands.

`npm run challenge` tries the obvious attacks against the live testnet hub.
The threat model and its limits are in the [README](README.md#what-can-go-wrong).

## Reporting

Nothing here holds real funds, so report in the open: a GitHub issue with
the transaction hash (or a failing test) is best. The testnet contracts are
listed in [deployments.json](deployments.json), and `npm run verify` shows
that each one is built from this source.
