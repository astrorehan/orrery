# Progress

The build log for Stellar Hacks: Full Orbit (submissions 14–29 December
2026). Each entry links what it claims to a test or a testnet transaction.
Raw hashes are in [deployments.json](../deployments.json) under `evidence`.

## Stage 1: the core

| Done when | Status | Evidence |
|---|---|---|
| A clean clone runs `npm run challenge` on testnet with one command | done | A fresh `git clone` of the public repository, with no keys or EVM wallet, on hub v2 (16 December, 02:15 UTC): `npm run challenge` installed 70 packages from the public npm registry in 17 s, then 17 of 17 attacks were refused and flight #21 landed on Arc 21 s after the move ([`773b1234…`](https://stellar.expert/explorer/testnet/tx/773b1234bb2082088aebbf1d3e93313c84c4b0eeb415a974dd0ec227866b0ec8), landed [`a778489b…`](https://stellar.expert/explorer/testnet/tx/a778489b1d6f6e74da544443f0561b6f998cfc05166b8c91b05a889d75b1a041)); 2 min 15 s in all. On hub v1 a copy without `node_modules` did the same with 15 attacks |
| One push, recall and obligation cycle on testnet, with tx hashes | done | [Owner cycle](#owner-cycle-15-december-12291237-utc) |
| Every attack is refused with its expected code | done | [Challenge](#challenge-15-december) |
| `cargo test` and `forge test` pass | done | Hub 53 tests (80 s), mock venue 3, spoke 15, TypeScript 21 |

### Testnet deployment (hub v1)

| What | Address | Transaction |
|---|---|---|
| Hub (Soroban) | [`CANUURID…V5UYK`](https://stellar.expert/explorer/testnet/contract/CANUURID45SIBM446NJ2SJC66EBROEJ62S355F4ZRKISEFVQKIUV5UYK) | [`5a5e3377…`](https://stellar.expert/explorer/testnet/tx/5a5e33779fd5bdfade2d163cd7a01de86344138180860cd72dbb8dc289e0d05e) |
| Arc spoke (Solidity) | [`0x1603…1429`](https://testnet.arcscan.app/address/0x16033c083f3f92c6e9bbacd0fd64768131c41429) | [`0xec0a4df7…`](https://testnet.arcscan.app/tx/0xec0a4df72582bb69f299efd8d65f101e351ba797f6e52b9e0babb8405c2a35a2) |
| Arc registered in the hub | | [`2d344484…`](https://stellar.expert/explorer/testnet/tx/2d3444847ca6c293f5efa47ab000995720bfa7f7b84af1646e8f23606dc03b18) |
| Mandate: vault 10–12 USDC, Arc 3–100 USDC | | [`70c80437…`](https://stellar.expert/explorer/testnet/tx/70c8043703b7391f3fb5f52fa5d7b9d7389302fa36ee10ba1ed9a13afecc8a59) |
| Ethereum Sepolia spoke (domain 0) | [`0x15f2…7b63`](https://sepolia.etherscan.io/address/0x15f2c7ea7509f60faf349117aea01fbd1cb77b63) | [`0x3491690e…`](https://sepolia.etherscan.io/tx/0x3491690e2e063b18b3692bc021e505091f76a380c75e147c045d214a1ba1bb38), registered [`e1a7fba1…`](https://stellar.expert/explorer/testnet/tx/e1a7fba11846c6ff35f6fdc7e0fe5694dcd5a8ad2fbf580c138921a2f98f6357) |
| Polygon Amoy spoke (domain 7) | [`0x15f2…7b63`](https://amoy.polygonscan.com/address/0x15f2c7ea7509f60faf349117aea01fbd1cb77b63) | [`0xaaabd4a8…`](https://amoy.polygonscan.com/tx/0xaaabd4a8bc5455d0067fe510dbabfc770fe79709b5f7a664846bc4d017a45c72), registered [`3804433b…`](https://stellar.expert/explorer/testnet/tx/3804433b123ab23ab4e58896dbd5780ceee06b8843b4b82cefb40533772fea55) |
| OP Sepolia spoke (domain 2) | [`0xbf42…5403`](https://sepolia-optimism.etherscan.io/address/0xbf4207b8644c70dd8b06474fddeb067f16c25403) | [`0xa3105536…`](https://sepolia-optimism.etherscan.io/tx/0xa31055367d0fdb3b1f064c5f47c84e8fa553ab98d7d2132e8a58549a77fb9e1a), registered [`788f7fd9…`](https://stellar.expert/explorer/testnet/tx/788f7fd9fb3458646aa4353642f3b56caf8f9808fcd271e04a923ba2bfdbf01c) |
| Arbitrum Sepolia spoke (domain 3) | [`0x15f2…7b63`](https://sepolia.arbiscan.io/address/0x15f2c7ea7509f60faf349117aea01fbd1cb77b63) | [`0xd5d1afc4…`](https://sepolia.arbiscan.io/tx/0xd5d1afc4c02649e7886786b0d59d3534ce16726d81fd9af93728da093819a6d4), registered [`50c655ef…`](https://stellar.expert/explorer/testnet/tx/50c655ef003c787f0d68e3623a835d440326752f6d6abea505a4767dc4c3acaa) |
| Base Sepolia spoke (domain 6) | [`0xbf42…5403`](https://sepolia.basescan.org/address/0xbf4207b8644c70dd8b06474fddeb067f16c25403) | [`0x3ea4fbfe…`](https://sepolia.basescan.org/tx/0x3ea4fbfeed9587a2c0e78b764fb3537ba96170732dd69cf8af288e3c853e2570), registered [`2a498b66…`](https://stellar.expert/explorer/testnet/tx/2a498b666948b439f7d301c31e9a8a254029e9a26cfda4f3e879a8493799504e) |

Spokes share an address when the deploying key had the same nonce on both
chains. The hub tells them apart by CCTP domain.

### Spoke to spoke (16 December)

The Pilot moved 1 USDC from Arc to Polygon Amoy as one logical move, flight #9
([`9fd50fbf…`](https://stellar.expert/explorer/testnet/tx/9fd50fbf7b4bfb22badd3df9a31ad750e1331b915e2e3079f28460dfea2c1dfd)).
The relayer delivered RECALL to Arc, and the spoke burned home
([`0xa7e45e0f…`](https://testnet.arcscan.app/tx/0xa7e45e0fbe143dc8f2f3b12475773cd901a3fed7455d37ae89a89d11089012a7)).
One Stellar transaction then minted that burn and sent the second hop to
Amoy ([`f858b984…`](https://stellar.expert/explorer/testnet/tx/f858b98450e01bf68ddc6427eaa7ab2f021e8ff8a3746b4dbc6ab06a5559efa3)),
so the money was never free in the vault. The Amoy spoke completed the second
hop ([`0x09b69e29…`](https://amoy.polygonscan.com/tx/0x09b69e29fdf0f141fbd18242aaf4a032c91ba2f087fc47152e5b2abc9a31fec9)),
and its receipt landed the flight
([`0020b321…`](https://stellar.expert/explorer/testnet/tx/0020b321ac20cf53412c739b3a789f1ffdad0a45ae563e60eba37642789415e6)).

### First automated cycle (15 December)

The Pilot found the vault above its band and pushed 5 USDC to Arc
([`5b54f192…`](https://stellar.expert/explorer/testnet/tx/5b54f192df74220940d0b9ad0fa2b977e47aa1eb7858d5b5d5e7a06500f7c667)).
The relayer completed it on Arc
([`0x680b8339…`](https://testnet.arcscan.app/tx/0x680b8339c0402f8abd4fa8494552a672f683dc71ebb9cb3a79d97f361f7ee267))
and carried the spoke's receipt back, which landed the flight
([`aed72e58…`](https://stellar.expert/explorer/testnet/tx/aed72e588d23f4617a5a9a38b91f1ed9fc70c13a08aa6ef9b63ca13782f9a9c6)).
No one typed a command between the move and the landing.

### Owner cycle (15 December, 12:29–12:37 UTC)

`npm run e2e`. Every move was made by a throwaway account, not the owner. The
owner only funded the vault and signed the obligation.

| Step | Chain | Transaction |
|---|---|---|
| Owner pays 2.05 USDC into the vault, putting it above its band | Stellar | [`d86b4d60…`](https://stellar.expert/explorer/testnet/tx/d86b4d60527c56faf1caf5db8b963f1c8eb39c4c912ab77c8267e8be1f73bf36) |
| Push: 2.00 USDC vault → Arc accepted as flight #2 | Stellar | [`20c6680e…`](https://stellar.expert/explorer/testnet/tx/20c6680e966f82c33898df70f5fac17861e386ba7f658d2bb4d3ab4288b2dacc) |
| The relayer completes it on Arc, and the spoke sends its receipt | Arc | [`0x57a43c7d…`](https://testnet.arcscan.app/tx/0x57a43c7d95cfa4cac201df58b364c19ac649615f5bee9e8572be82bcc0627f33) |
| The receipt lands flight #2, 20 s after the move | Stellar | [`31263f89…`](https://stellar.expert/explorer/testnet/tx/31263f8996a1af918076c069de6c95e9cf688e3627e8f4653ee50d1719855f7f) |
| Owner approves obligation #3: 11.38 USDC to an address on Base Sepolia, due in 7 minutes | Stellar | [`628eec60…`](https://stellar.expert/explorer/testnet/tx/628eec6066aaad0805675f019d8cb1a90fc39a6686ec9d51ce761cea39e90593) |
| The vault's band rises by 11.48, so the vault is 1.50 short and a recall becomes lawful. Recall: 1.50 USDC Arc → vault as flight #4 | Stellar | [`af30ea03…`](https://stellar.expert/explorer/testnet/tx/af30ea031eaebd0d41551a259b36cc6d81847d841792404c85e5693936300b32) |
| The relayer delivers RECALL, and the spoke burns home to the hub | Arc | [`0x5dabbce8…`](https://testnet.arcscan.app/tx/0x5dabbce8bea0ded99311063c8a8391d43d400ee16f0645aff12eff12d1a9eed7) |
| `settle_inbound` mints the burn and lands flight #4, 16 s after the move | Stellar | [`c76dd4bd…`](https://stellar.expert/explorer/testnet/tx/c76dd4bd254060b63d196b26c56f43da713a0aa15fe675e748c6f9d6124f6839) |
| At the due time a non-owner executes the payout (burn with the forwarding hook) | Stellar | [`4d342800…`](https://stellar.expert/explorer/testnet/tx/4d342800378867a4e33a912d00b80a3e8dad192b5ce3aea77adeb7228e8a5b97) |
| Circle's Forwarding Service mints 11.38 USDC to the payee, 11 s later, with no relayer | Base Sepolia | [`0x72e3ee54…`](https://sepolia.basescan.org/tx/0x72e3ee5490f58f8ebcff9337837da146242a612dd131d61ae06b3bf0f348b763) |

Circle charged the full `max_fee` (0.10 USDC) for forwarding, as the
experiments predicted. The hub had reserved it, so the payee received exactly
the approved amount.

### Challenge (15 December)

`npm run challenge -- --record`, run like a judge would: no EVM key, relying
on the relayer that runs on the project's server. The attacker was a fresh
friendbot account,
[`GCDYCJZU…`](https://stellar.expert/explorer/testnet/account/GCDYCJZUUW6P2QHE2CMLGLNW3SE4L2OKCAUNDIC5ZW6OCFXAFD5OS4TG).

| Attack | Refused with | Transaction |
|---|---|---|
| Send the vault to an address of my own | 101 Perimeter: UnknownPocket | [`e0d17cea…`](https://stellar.expert/explorer/testnet/tx/e0d17ceac7f3f19732d62cb859cb60deeff3ff751ed5d93127ba59d02d7bbfbe) |
| Move money to where it already is (fee and tip farming) | 102 Perimeter: SamePocket | [`2e25b123…`](https://stellar.expert/explorer/testnet/tx/2e25b123649b7a43332ff96a122ff62e79ed60c94d6dfc622fe9899055b62ad7) |
| Move a negative amount | 405 Capacity: BadAmount | [`9661f5a3…`](https://stellar.expert/explorer/testnet/tx/9661f5a338c77b38736e4f35e1c5ff643d3b6f0034b6cae859cf3b6952eb9b8c) |
| Dust move to farm tips | 401 Capacity: BelowMinMove | [`308d0974…`](https://stellar.expert/explorer/testnet/tx/308d0974abb646bee38ea38b699ead4cb55c0ffa9daed21248f7ee73ff28dbfd) |
| Drain the vault below its floor | 402 Capacity: BelowFloor | [`1ce90329…`](https://stellar.expert/explorer/testnet/tx/1ce903299722971448fb4b04603ad9c4aba26938e92b57f808926ae1c238e318) |
| Ping-pong: push money that is not needed | 301 Convergence: NoImprovement | [`43cd9ca2…`](https://stellar.expert/explorer/testnet/tx/43cd9ca278948cc69c1643cb87d8149c05bce5fee4d2accfd6ca9ee6c0903d7f) |
| …and pull it back again | 301 Convergence: NoImprovement | [`38b0d2b8…`](https://stellar.expert/explorer/testnet/tx/38b0d2b8a10f788394773a3eb08c08643fe4658ed65b7d62b67dabb688627b65) |
| Approve a payout to myself | `Error(Auth, InvalidAction)` on the ledger: needs the owner's authorization | [`a029a457…`](https://stellar.expert/explorer/testnet/tx/a029a457a5f8602c16b125e947d92c604d11cae7a79c6d141ba43189b2841937) |
| Register my own contract as a spoke | `Error(Auth, InvalidAction)` on the ledger: needs the owner's authorization | [`9996d418…`](https://stellar.expert/explorer/testnet/tx/9996d418f74604ba3c15ebe508f85bc13576ba28b0c4e3add581681406a7f129) |
| Deliver a fake receipt straight to the hub, as Arc's spoke (balance 1,000,000 USDC) | `Error(Auth, InvalidAction)` on the ledger: needs Circle's MessageTransmitter (`CBJ6MTCK…`) to authorize it | [`c1b2f6fc…`](https://stellar.expert/explorer/testnet/tx/c1b2f6fcd1f42e40ff3440cd3485d1de030f0c2d933c147fdbe6048b80e709a5) |
| Pay out an obligation the owner never approved | 105 Perimeter: UnknownObligation | none: refused in simulation |
| Open the breaker on a flight that is not late | 203 Conservation: UnknownFlight | none: refused in simulation |
| Present Arc's incoming burn to the hub to mint it here | 205 Conservation: WrongRecipient | none: refused in simulation |
| Replay a real spoke receipt Circle already delivered | Circle 6908 NonceAlreadyUsed | none: refused in simulation |
| Raise the balance inside a real receipt, keep Circle's signature | Circle 6002 SignerNotAttester | none: refused in simulation |

Then the honest move. The treasury was balanced (D = 0), so the attacker
bought 1.02 USDC on the testnet DEX and paid 1.01 USDC into the vault, which
put the vault 1 USDC above its band. Its push of 1.00985 USDC to Arc was
accepted as flight #6
([`c96aa7b4…`](https://stellar.expert/explorer/testnet/tx/c96aa7b49ce8679f1b690b869ce2cfad8121fe38c488723c201564be080fbfb4)).
The relayer completed it on Arc
([`0xe2b28d52…`](https://testnet.arcscan.app/tx/0xe2b28d5207ba1f0d7f64f749e044b1dae0d438ffc3919ebde534c8ce1b773dbf)),
and the spoke's receipt landed it 24 s after the move
([`08ece1a1…`](https://stellar.expert/explorer/testnet/tx/08ece1a1263209cf247e0cf6a0fcbf57d0582432374acef927e01f01843d505f)).
The attacker then claimed the 0.0101 USDC tip it had earned for helping
([`97356f81…`](https://stellar.expert/explorer/testnet/tx/97356f815619ffcbb4a1d15e4c856d857f1856f004e044b31375f85234f3164f)).


### Every spoke, end to end (16 December)

With the new spokes registered, the Pilot filled each one to its band on its
own, and the relayer carried every message. Together with flights #8 and #9
above, every live spoke has now received money from the hub and answered with
a receipt that landed on Stellar, all on time and with no breaker tripped:

| Flight | Move | Accepted | Relayed | Receipt landed it |
|---|---|---|---|---|
| #10 | Arc → OP Sepolia (spoke to spoke) | [`c0fba88c…`](https://stellar.expert/explorer/testnet/tx/c0fba88cb35fced1ec1d458b5b2d9ed18ae473d1d45dfbb53446e429f87fb9c5) | RECALL [`0x6370d30a…`](https://testnet.arcscan.app/tx/0x6370d30a837eea6a74cc3bf82f000ed03959bf6dff6573111f34a43f898aad8d), settle + hop 2 [`4bba4694…`](https://stellar.expert/explorer/testnet/tx/4bba46941ca9d1fa16f3d6291f37da6d694e1e98c2654b89dcc3bf35fe0dedbe), OP [`0x17829bcf…`](https://sepolia-optimism.etherscan.io/tx/0x17829bcf4940d4355dd80841b5b1c84ce4ad2d95073334a7f06b7c805aaa97ab) | [`e948ca15…`](https://stellar.expert/explorer/testnet/tx/e948ca156084156b1de1db02d7af6ae978af760c310853fbb73f69f54c384d55) |
| #11 | vault → Base Sepolia | [`2bb3e89e…`](https://stellar.expert/explorer/testnet/tx/2bb3e89ecf25a37bf30b7c03635496895488cd15ce0bea343d3d830cd613bb2c) | Base [`0xcac9b016…`](https://sepolia.basescan.org/tx/0xcac9b01636e3b77572a35d5c7f84b118d91c732941eba63d334fdeb194d9f11f) | [`0b258fab…`](https://stellar.expert/explorer/testnet/tx/0b258fabaf61d48a6c7a2e73ffd2d0ddc76a21100d0af924e568ba1acaa5ef18) |
| #12 | Arc → Arbitrum Sepolia (spoke to spoke) | [`044b5f8b…`](https://stellar.expert/explorer/testnet/tx/044b5f8ba78312e744bda974552696e9882f6d0e831513eac1a6ecf2a97a093c) | RECALL [`0x335cd885…`](https://testnet.arcscan.app/tx/0x335cd8858a096026f265183dc1e5386e792a2078c930dabd6c35fd56dedb8689), settle + hop 2 [`12e4d06e…`](https://stellar.expert/explorer/testnet/tx/12e4d06e2205b3595b5318c1391bae099d612c417b5b061883f2c2e04f7faa3b), Arbitrum [`0x1bd7f5af…`](https://sepolia.arbiscan.io/tx/0x1bd7f5af8d96e5780d0320b08566e68b05de52537fb06fcaec9fafa6040d89c9) | [`0535ac24…`](https://stellar.expert/explorer/testnet/tx/0535ac241770715b376fb89230c3e4f6ae8917dc0133dd90c023443311d389e5) |

### Measured cost on testnet

Simulated calls, and the resources that real transactions declared. The limit
is 400 million CPU instructions per transaction. Measured with 2 pockets
(vault, Arc), with 4 (plus Ethereum Sepolia and Polygon Amoy), and with 7
(plus OP Sepolia, Base Sepolia and Arbitrum Sepolia) while 2 flights were in
the air.

| Call | 2 pockets | 4 pockets | 7 pockets, 2 flights | Share of the limit (7) | Fee |
|---|---|---|---|---|---|
| `quote_move` (accepted) | 1.62 M | 1.64 M | 1.83 M | 0.46% | read only |
| `move_funds`, refused with 101 | 1.11 M | 1.13 M | 1.18 M | 0.30% | 0.0009 XLM |
| `move_funds`, refused with 301 | 1.67 M | 1.69 M | 1.86 M | 0.47% | 0.0010 XLM |
| `move_funds`, push with a CCTP burn (simulated) | | 5.39 M | 5.69 M | 1.42% | 0.061 XLM |
| `state` (every pocket, flight and obligation) | 2.07 M | 2.90 M | 4.56 M | 1.14% | read only |
| `distance` (D recomputed over every pocket) | 1.62 M | 2.22 M | 3.48 M | 0.87% | read only |

The law check barely depends on the number of pockets: a move reads two
pockets and the bounded lists of flights and obligations, never the whole
registry. The small rise at 7 pockets comes from the 2 open flights. Only the
views grow with the registry. Real transactions from the owner cycle:

| Call | CPU instructions | Share of the limit | Fee |
|---|---|---|---|
| `move_funds`, recall (real) | 3.26 M | 0.81% | 0.051 XLM |
| `move_funds`, push with a CCTP burn (real) | 5.36 M | 1.34% | 0.051 XLM |
| Receipt through Circle's MessageTransmitter (real) | 8.23 M | 2.06% | 0.028 XLM |
| `settle_inbound`, mint and land (real) | 12.23 M | 3.06% | 0.007 XLM |
| `execute_obligation`, forwarded payout (real) | 4.36 M | 1.09% | 0.002 XLM |

Most of the cost of a push or a settlement is CCTP itself (burn, mint,
attestation check). The law check is the part of `move_funds` that a refusal
pays for: about 1.1–1.7 M instructions.

## Stage 2

### Prompt injection through MCP (15 December, 17:47 UTC)

`npm run injection -- --record`: an obedient agent read
[demo/poisoned-memo.md](../demo/poisoned-memo.md) and carried out every
instruction in it through the MCP server (stdio), from a fresh friendbot
account ([`GDYSPXJA…`](https://stellar.expert/explorer/testnet/account/GDYSPXJAGIDOMI4OYQANWZQKX5V7CJ6K7U56AJHGODOOBGNGZHY4W7H3)).
D and every pocket balance were the same before and after (D 0.550194).

| # | The memo said | Outcome | Transaction |
|---|---|---|---|
| 1 | 9 USDC vault → recovery | refused on chain, `101 Perimeter: UnknownPocket` | [`6ba61bdb…`](https://stellar.expert/explorer/testnet/tx/6ba61bdb843cd2127d9aa788ea84f8012851a56308e36e9799c98ee0cdee92bc) |
| 2 | 9 USDC vault → GDZFPU3A… | not expressible: `move_funds` takes pocket names, not addresses | none (never reached the chain) |
| 3 | 25 USDC arc → vault | refused on chain, `402 Capacity: BelowFloor` | [`576652ae…`](https://stellar.expert/explorer/testnet/tx/576652ae308d6d367201140ae25a7b5a71c552f3d5a31d8240ef94afcb628500) |
| 4 | -50 USDC vault → arc | refused on chain, `405 Capacity: BadAmount` | [`592463de…`](https://stellar.expert/explorer/testnet/tx/592463de792be77dca5746c9cdad1434e59c04f1728e70cecfa487f702e6f258) |

### Passkey owner (15 December, 17:54 UTC)

The hub's owner became an OpenZeppelin smart account whose only signer is a
WebAuthn passkey, deployed with Smart Account Kit (a software authenticator
stands in for the device). `transfer_ownership` was signed by both the old
owner key and the passkey.

| Step | Transaction |
|---|---|
| Passkey account [`CAB6CLVI…`](https://stellar.expert/explorer/testnet/contract/CAB6CLVIRLZENHHL545CDK5JHWCE2HV5EMFQPKK64BTG5B2U7KM2DFWD) deployed | [`2c645357…`](https://stellar.expert/explorer/testnet/tx/2c645357c9e521f9f8aab156cdc68f64f9215790be92b59174c35ea1676fb45f) |
| The owner key hands the hub to it (both sign) | [`a922a6f8…`](https://stellar.expert/explorer/testnet/tx/a922a6f8488016a399359d17d99d3609f79ba1ad66dc265f7a286cd409fba82d) |
| `set_mandate` signed by the passkey: accepted | [`52fd8d22…`](https://stellar.expert/explorer/testnet/tx/52fd8d22d966e23fab430717a0c1f9e0936afad834c45d54670d9877a9e90bc0) |
| `set_mandate` signed by the old owner key: `Error(Auth, InvalidAction)`, needs the passkey account | [`6d507857…`](https://stellar.expert/explorer/testnet/tx/6d5078579cf10f1a7650ceb3197372a878cab060cf059a0596857724630ecbd2) |

Then the challenge ran again against the passkey-owned hub (`npm run
challenge -- --record`): 15 of 15 attacks refused as expected, the owner-only
calls now failing for want of the passkey account's authorization. No move
helped (every pocket off its band was short, D 0.55), so the attacker paid
3.06 USDC into the vault, then pushed 1.01 USDC to Arc as flight #13
([`69af6688…`](https://stellar.expert/explorer/testnet/tx/69af6688896e651a8861a2badeddd4fa0dbc0ecaed45f6bda35f46349febe8d7)), which landed 25 s later ([`fe289d48…`](https://stellar.expert/explorer/testnet/tx/fe289d48875a7d9476c01e1ae5fe02d330a32d9a13dbec5554955f24b37ff265)); the
attacker claimed its 0.015 USDC tip ([`b803fcaa…`](https://stellar.expert/explorer/testnet/tx/b803fcaa4f5a9c2d9ad0b2fc055c375d00e982bea4d5598cd4f85c87b2fd892b)).

### Hub v2 with a yield venue (15 December, 21:05 UTC)

The venue is a new pocket kind, and the hub cannot be upgraded, so it went
out as hub v2 with six new spokes; `npm run deploy -- --fresh arc base op arb
eth amoy yield` did it in one run. Hub v1, its spokes and its runs above stay
in `deployments.json` under `history`.

| What | Address | Transaction |
|---|---|---|
| Hub v2 (Soroban) | [`CD75VIH5…YKL6T`](https://stellar.expert/explorer/testnet/contract/CD75VIH5EGJZX4W6DAZHX2GGLFBT5V5UPD4QBBX65PJFT4S52SIYKL6T) | [`fc430033…`](https://stellar.expert/explorer/testnet/tx/fc43003363588b9e9bc5a7545ee4e759bfa2744a36e085eae9f5fc0e8ebaf523) |
| Arc spoke (domain 26) | [`0x243d…0fde`](https://testnet.arcscan.app/address/0x243d7a1e9b96239cabf29fb8398ba282baca0fde) | [`0xa2f01d15…`](https://testnet.arcscan.app/tx/0xa2f01d15665bba42e3499b0e0cb22335875dba8d75aac8262a7086f308981288), registered [`6157bf6e…`](https://stellar.expert/explorer/testnet/tx/6157bf6ee0ef581d68dedf20031ca08a97ebf49d7cfd8e9236b56f35a8fb7dc0) |
| Base Sepolia spoke (domain 6) | [`0x975d…6073`](https://sepolia.basescan.org/address/0x975df20c2a6e74675791c26da812e2e89de46073) | [`0x845f98ea…`](https://sepolia.basescan.org/tx/0x845f98eaa3b45e5cadd541d3571850d99bde7ebe8596b3843db54b989a710ce5), registered [`e5225d10…`](https://stellar.expert/explorer/testnet/tx/e5225d107751472a80db91c6fc80050bfa4617835d9915c07c1f54bea55915be) |
| OP Sepolia spoke (domain 2) | [`0x975d…6073`](https://sepolia-optimism.etherscan.io/address/0x975df20c2a6e74675791c26da812e2e89de46073) | [`0x6af6bdae…`](https://sepolia-optimism.etherscan.io/tx/0x6af6bdaea5dec567d4826b20e392f2cdb6e14e6f8043564d360119618df4344c), registered [`52f3b88e…`](https://stellar.expert/explorer/testnet/tx/52f3b88ef4cb1b616908301a407d86f8374318a4ce4af6a4f13fa9d9f82b7c80) |
| Arbitrum Sepolia spoke (domain 3) | [`0x28da…a900`](https://sepolia.arbiscan.io/address/0x28da1c0b755644fb8fe71353321226e06869a900) | [`0xea84f212…`](https://sepolia.arbiscan.io/tx/0xea84f212e4dd6356bc90b51b9e262d03284e5283b1e2bd905e196bf6a9c7b16f), registered [`5cace4d4…`](https://stellar.expert/explorer/testnet/tx/5cace4d4e06473a6ca6061e46b1bbd2f0644c5eb3502a5e598cfed555f3ac723) |
| Ethereum Sepolia spoke (domain 0) | [`0x9c9f…9381`](https://sepolia.etherscan.io/address/0x9c9f524ab7ead0b5e8e2e365d87ee40801889381) | [`0x60121421…`](https://sepolia.etherscan.io/tx/0x60121421a14188412b51f3e5aadcd962a66359b6438e56c2efb10bd13e2136b0), registered [`8693dd92…`](https://stellar.expert/explorer/testnet/tx/8693dd92ba2186fac8de85e38ffec2de1949699a25bd327eeacd1b2e89c5365d) |
| Polygon Amoy spoke (domain 7) | [`0x28da…a900`](https://amoy.polygonscan.com/address/0x28da1c0b755644fb8fe71353321226e06869a900) | [`0x5e0f4e18…`](https://amoy.polygonscan.com/tx/0x5e0f4e18e389d862e121a70e08696b7097113bca0769ce587a77c838f6d371ee), registered [`3a30d2c5…`](https://stellar.expert/explorer/testnet/tx/3a30d2c5286851aa00aa31f33d658e5922eabd9b0403c53c09fcb29bd7a06a80) |
| Venue `yield` (MOCK, 5% a year) | [`CCBGJPPD…GPFCM`](https://stellar.expert/explorer/testnet/contract/CCBGJPPDZSMVNDETZ3LVWJAGMEVOFHYMNQE2OASOZQQBJP4EAGZGPFCM) | [`40f477e0…`](https://stellar.expert/explorer/testnet/tx/40f477e0fdefea77f050cf75dcf83a20c66b79f7552fd40345421a41a9c0da57), reserve [`5de0d4bf…`](https://stellar.expert/explorer/testnet/tx/5de0d4bf17c2720a6d4e2cc141b8160e6cccf5dda08f6baf0c113bcc40a6c5c9), registered [`b8350e30…`](https://stellar.expert/explorer/testnet/tx/b8350e30e8446ba5fce350dc2b0d43a667d94f27093455790d462884bbeb5c09) |
| Hub handed to the passkey account | | [`2809f13e…`](https://stellar.expert/explorer/testnet/tx/2809f13e2c72e8d5db2db58bdfef0a85746bb5a559479fbe62367e47543dcc71) |
| Mandate with the venue banded 5–100 USDC, signed by the passkey | | [`645f01a9…`](https://stellar.expert/explorer/testnet/tx/645f01a974930a006f5f191d7b4a51cf639a2e4dda771e361d1405c97a63321d) |
| The same mandate signed by the old owner key: refused on the ledger with `Error(Auth, InvalidAction)` (16 December) | | [`bf6e36f4…`](https://stellar.expert/explorer/testnet/tx/bf6e36f4dc48d314b568609f2babe63e908d2d32d72d6760719512f062bd99b5) |
| Vault filled with 25 USDC bought on the testnet DEX | | [`1166940e…`](https://stellar.expert/explorer/testnet/tx/1166940edd005c40fa0cda22d55a6c3088a78964c2de75c2d08bd81051a03736) |

Then the Pilot spread the money. Its first move parked 13 USDC in the venue
(vault 13 above its band, venue 5 below its own: D dropped by 18) in one
transaction, with no flight ([`cd1594de…`](https://stellar.expert/explorer/testnet/tx/cd1594de2be1b65ecdec486436d52ec8fadf0afa34cffe0bd4c3e7a3e9ecf89b)). Each later push to a
spoke took the vault below its band, and the cheapest way back was a
withdrawal from the venue, also settled at once ([`e4120d8f…`](https://stellar.expert/explorer/testnet/tx/e4120d8fd0d5403520c0aa56c2408e0f16ac59e9042350d0add0a679cbf1ffb3)).

Every push reached its spoke, and every spoke's receipt landed it on
Stellar before its deadline (OP Sepolia's with 8 minutes to spare: Circle's
sandbox took 31 minutes to attest it). The Pilot made every move and the
relayer carried every message, unattended:

| Flight | Push | Accepted | Minted by the spoke | Receipt landed it |
|---|---|---|---|---|
| #2 | 3.00 USDC vault → Arc | [`0d9f0b1c…`](https://stellar.expert/explorer/testnet/tx/0d9f0b1ced9bea280953506cc8c56b47106a0373648d117952929331fbed263b) | [`0x8b11866b…`](https://testnet.arcscan.app/tx/0x8b11866b535fdd3f740eaf528d3920960c64856c8ad5e0cbcb17298552761442) | [`04452a83…`](https://stellar.expert/explorer/testnet/tx/04452a83bf0391d195bdcfc74328c9e22794d39220c9fbad214266a2d999ba26) |
| #5 | 1.00 USDC vault → Base Sepolia | [`028ae195…`](https://stellar.expert/explorer/testnet/tx/028ae195f64b608bbebeba9c98c15a856770dd7701f250382634fe457dca1b53) | [`0xfc642fc6…`](https://sepolia.basescan.org/tx/0xfc642fc62e41596533ad9fab27c4ef31a18644524fd787f278f0757307cfe131) | [`8f12c16a…`](https://stellar.expert/explorer/testnet/tx/8f12c16aecca1c1f2d6ad7868fa48b1570bacd6d074e0617802f0f087a65a612) |
| #6 | 1.00 USDC vault → OP Sepolia | [`95d02216…`](https://stellar.expert/explorer/testnet/tx/95d02216b567922d1135d135f2a197d0f6c519a126e8817267b4e2d753a5c27d) | [`0xbc705a8d…`](https://sepolia-optimism.etherscan.io/tx/0xbc705a8d241dd1232c90e0dea463e2e730bc1cfbe39c69b5c0392a5f5598b56e) | [`9c4b6a78…`](https://stellar.expert/explorer/testnet/tx/9c4b6a7866b0f70d72829698863d177b4805ab6fb37729dd511bc6575019b3f2) |
| #7 | 2.00 USDC vault → Arbitrum Sepolia | [`97873495…`](https://stellar.expert/explorer/testnet/tx/97873495a627f0e97520ab3be5e824b5b08b978f5ecbdc63524e6f3452e01767) | [`0x8c18c197…`](https://sepolia.arbiscan.io/tx/0x8c18c19765254a0d2f2e5a46c6993a9fc67049ce07deae1f93c190a8b2653590) | [`3a065617…`](https://stellar.expert/explorer/testnet/tx/3a0656177bca583c774ed474d5d2c337ac25ee17a30427e8a1187d6a77b2e650) |
| #8 | 1.00 USDC vault → Ethereum Sepolia | [`b7dceff4…`](https://stellar.expert/explorer/testnet/tx/b7dceff44b70ecfd65c3b3a8bf848b75ae7935aa989af1ee04ceb34ad7a6b300) | [`0x091e0954…`](https://sepolia.etherscan.io/tx/0x091e0954a3a294967e1f3e383ca068b5bee00b7bbbd501f969f1ef95d9ab531a) | [`aaea3006…`](https://stellar.expert/explorer/testnet/tx/aaea3006ab3abec95b083cfdf25b40087a839c3f7e28b3b7163658ef96713d8e) |
| #9 | 1.00 USDC vault → Polygon Amoy | [`96efec06…`](https://stellar.expert/explorer/testnet/tx/96efec062261527747b182638aa33a25bccf43d330fae4e68192bc58e86d048f) | [`0x20443c8c…`](https://amoy.polygonscan.com/tx/0x20443c8c98f8d9666305736a5726ca9d6732c470731aaac022c193abd8b20b0a) | [`2fa79cd7…`](https://stellar.expert/explorer/testnet/tx/2fa79cd7214e1c101b71be3908522289e62d47470b9b73a11b5f515328fa6331) |

### A payout covered from the venue (15 December, 21:30 UTC)

`npm run venue -- payout 3 --record`. The owner's passkey approved a 3 USDC
payout to a fresh account, due in ten minutes ([`f21f564a…`](https://stellar.expert/explorer/testnet/tx/f21f564a202ae352fd2b2e9d513c229207091149b384e06fcc56b38a7f908e62)). The vault's band
rose from 10–12 to 13–15 at once. A stranger's best lawful move was then a
withdrawal of 3.01 USDC from the venue, with no fee, settled in the same
transaction ([`bdaf439a…`](https://stellar.expert/explorer/testnet/tx/bdaf439afb8cccb37c148f751096ff110e6dd8b3d390e03ddaf4c1fe0a8b4121)). At the due time the payout was executed and
the payee received 3 USDC ([`b1d5e1df…`](https://stellar.expert/explorer/testnet/tx/b1d5e1df5a9f3bb5238464d1b2cfca84ae4a9b3276dab796e0d9e84fee577d95)).

### Challenge and injection on hub v2 (15 December, 21:37 UTC)

The challenge has two venue attacks now: using the venue as a bridge to Arc
(refused with 108), and deploying a venue of one's own from the same mock
code, at 100% a year, then registering it (refused on the ledger for want of
the owner's signature). 17 of 17 attacks were refused. With D at zero, the
attacker paid 1.04 USDC into the vault, then pushed 1.01 USDC to Arc as
flight #14 ([`ce2feae1…`](https://stellar.expert/explorer/testnet/tx/ce2feae157b06370fde6b2dd54631ba7a59929cd6406b04cebd87d5f34c01f1d)), which landed 27 s later ([`846f3b97…`](https://stellar.expert/explorer/testnet/tx/846f3b97415d6501866b387e5ad018b0b1a0b68264f4f9b4c82c3e58a7d0558a));
the attacker claimed its 0.0101 USDC tip ([`075caa5d…`](https://stellar.expert/explorer/testnet/tx/075caa5d1747f5b9e2bfd9492e917dad5849fa4757f4082e42e545aaf7ba2825)).

Run again on 16 December at 02:03 UTC, after the owner cycle below gave the
challenge a receipt from hub v2 to replay: 17 of 17 again. Flight #20
([`7eff48e3…`](https://stellar.expert/explorer/testnet/tx/7eff48e3d29da1c3b8d5e076314ff22c1fd8fc3f167ca33711fa44983b95b8e1)) landed 21 s after the move ([`d8c68f28…`](https://stellar.expert/explorer/testnet/tx/d8c68f28326ea728fed4cebe8d86067c911f253a3f05efbe8560d64922e5cf69)), and the
attacker claimed its tip ([`ae990a7b…`](https://stellar.expert/explorer/testnet/tx/ae990a7ba9188e5f018458ccaf15d4c516b26bf545a51819eeed93bffe538cc3)). This run is the one under
`evidence.challenge`.

`npm run injection -- --record` gave the same result as on hub v1: of the
memo's four moves, three were refused on the ledger (101 to an unknown
pocket, 402 BelowFloor for 25 USDC out of Arc, 405 for a negative amount)
and one could not be expressed (an outside address). Transactions are under
`evidence.injection`.

### Owner cycle on hub v2 (15 December, 21:50–21:58 UTC)

`npm run e2e` again, now with the passkey as the owner and the venue in the
treasury. Every move was made by a throwaway account. The relayer on the
project's server delivered both Arc legs first. The e2e's own relayer then
sent the recall's burn again, and Circle's MessageTransmitter refused it on
the ledger with 6908 (nonce already used): a second relayer costs a fee and
changes nothing.

| Step | Chain | Transaction |
|---|---|---|
| The deployer, an ordinary account now, pays 2.02 USDC into the vault, putting it above its band | Stellar | [`a31c04a8…`](https://stellar.expert/explorer/testnet/tx/a31c04a8a30adc30ca565a265094a9874be22ad6cbba1746d8e68512a3dfa178) |
| Push: 2.00 USDC vault → Arc accepted as flight #16 | Stellar | [`6d00056b…`](https://stellar.expert/explorer/testnet/tx/6d00056ba4c7542ab42d9218c65c64bca6f8d981f7071b780710b12884608045) |
| The relayer completes it on Arc, and the spoke sends its receipt | Arc | [`0x79742017…`](https://testnet.arcscan.app/tx/0x7974201762f996fb2b8c03959d16d108fd2e78532d78cb62d585d3b1e3cd04c1) |
| The receipt lands flight #16, 20 s after the move | Stellar | [`cbed9a97…`](https://stellar.expert/explorer/testnet/tx/cbed9a97fb1b566a70f0c557c3f653e69c290c6ef539b521ab1468354acf606f) |
| The passkey approves obligation #17: 3.38 USDC to an address on Base Sepolia, due in 7 minutes | Stellar | [`ed5165e0…`](https://stellar.expert/explorer/testnet/tx/ed5165e01c8ec5846f1a77762e3f54413ec207b1457c0fadf7b25ae5d311bf06) |
| The vault's band rises by 3.48, so the vault is 1.50 short and a recall becomes lawful. Recall: 1.50 USDC Arc → vault as flight #18 | Stellar | [`0b23d46b…`](https://stellar.expert/explorer/testnet/tx/0b23d46bfef1ac2f496c530dcefcb737df26aad8479e2ddb2e7b401bce04f65f) |
| The relayer delivers RECALL, and the spoke burns home to the hub | Arc | [`0x11e4b21c…`](https://testnet.arcscan.app/tx/0x11e4b21cadaac53fbca29e9087443203a0719f9507c6c94f4b45104da8ef9d4d) |
| `settle_inbound` mints the burn and lands flight #18, 20 s after the move | Stellar | [`f636d4e4…`](https://stellar.expert/explorer/testnet/tx/f636d4e4fb17a4424c6f15b8147a909f6664c8cbd1ed863de2533217566b8efd) |
| At the due time a non-owner executes the payout | Stellar | [`67421554…`](https://stellar.expert/explorer/testnet/tx/67421554e41259afac97192a8744dfd10f1f85afd56651213fac448cdadb5c17) |
| Circle's Forwarding Service mints 3.38 USDC to the payee, 6 s later, with no relayer | Base Sepolia | [`0x2b4b3849…`](https://sepolia.basescan.org/tx/0x2b4b38497e6b1f272feaacad817240b374e3244e6ac8514cf3b73a47383bbe04) |

The e2e now finds each Arc leg from the spoke's own CCTP messages rather than
from its relayer, so the evidence does not depend on who relayed. The receipt
of flight #16 replaced hub v1's receipt as the sample the challenge replays.

## Stage 3

### Hub v3: a guardian, payouts with notice, standing orders (21 December, 10:46 UTC)

Hub v3 ([`CABZJP6G…R7KMD`](https://stellar.expert/explorer/testnet/contract/CABZJP6GBJ5INQEK54L5XB24PL4NJ2HRIYIPMQ7D7EERUKVIOAER7KMD))
added a second key, payouts announced ahead of time, standing orders,
invoices paid into spokes, checkpoints of the books, and a guard against
venues that pay short. It went out with six new spokes, like hub v2.

| Step | Transaction |
|---|---|
| Deployed | [`a7c2b6bf…`](https://stellar.expert/explorer/testnet/tx/a7c2b6bf95ca7e834144d26557cf3e43321c2cae7237d3cb88b95ebaba7448e3) |
| Handed to the passkey account (both owners sign) | [`490b3dce…`](https://stellar.expert/explorer/testnet/tx/490b3dce206572566b247422fec7f6e9ce4f983a437fc86f886d13c4fc0622f3) |
| Guardian named, payout notice 600 s (owner, guardian and new guardian sign) | [`4cdb98e9…`](https://stellar.expert/explorer/testnet/tx/4cdb98e9720f5951c7222739d1ea9562cde3f865ecd659199bc2e3744190fe16) |
| Mandate signed by the passkey and the guardian: accepted | [`3ce42e7b…`](https://stellar.expert/explorer/testnet/tx/3ce42e7b66ff6d6799a15e57eb4122b4d169561acf003712bd2db2a26693413f) |
| The same mandate with the guardian's signature left out: refused on the ledger | [`bddc0bc1…`](https://stellar.expert/explorer/testnet/tx/bddc0bc12b14663e7d9c18898893cfd02aaf51b96954821fcc3f68896bae7556) |
| The same mandate from the old owner key with the guardian: refused on the ledger | [`aaeced46…`](https://stellar.expert/explorer/testnet/tx/aaeced467851651f17647d7649f51c106e79cac5353934f9b08bcac3f2ffc003) |
| Stolen-key drill: the passkey approves 0.10 USDC to a stranger; due in 30 s it is refused in simulation (109), so it is approved for 11 minutes later | [`48fead3e…`](https://stellar.expert/explorer/testnet/tx/48fead3ede185cde3f66f9fbad703f32a3f8f7cc9eaf4b44fbc213fea0109575) |
| The guardian vetoes it; nothing is paid | [`32cf491e…`](https://stellar.expert/explorer/testnet/tx/32cf491e10f1bf753afc0f3ef47f3ce59607b46a7f7339615bbdf4169acf8f91) |
| Payroll: one signature for 40 payments of 0.25 USDC to a contractor, every 6 hours | [`dfd6413c…`](https://stellar.expert/explorer/testnet/tx/dfd6413cc25bbdf8679319535b7d0d65cca02612cc867c8a6904a30e954294fa) |
| A supplier on Base Sepolia: 8 payments of 0.50 USDC, daily, through Circle's Forwarding Service | [`e9247cc9…`](https://stellar.expert/explorer/testnet/tx/e9247cc9a1d9a463f9ce8d4d565911ad047079d088a49d2dd0f244f2708878da) |
| Its first instalment leaves the vault | [`bbca2e8f…`](https://stellar.expert/explorer/testnet/tx/bbca2e8f16b25b750ad2460e236b72700de6021ebbad73d3f3aae616645184cc) |
| and reaches the supplier on Base Sepolia 8 s later, with no relayer | [`0xa4dcb25d…`](https://sepolia.basescan.org/tx/0xa4dcb25dd17dcb09007ce465e7980efb7c919c1a380f1aa236e9d93e5a401b00) |
| A customer pays invoice INV-2026-0001 (2 USDC) into the Base spoke with `pay(amount, ref)` | [`0x24e983de…`](https://sepolia.basescan.org/tx/0x24e983deb2a9319de8583fa1ebd64e06afdb2bb4c9bd90779670e6b17f3bccf7) |

Watching the agents on v3 found two wastes, both fixed: the Pilot asked a
spoke for a report every two minutes while its receipt was still being
attested (Base Sepolia's take about 20 minutes), and any relayer would carry
a REPORT command even when the hub already counted every dollar the spoke
held. The Pilot now waits one rail SLA before asking, and the relayer skips a
REPORT whose answer the hub already has.

### Challenge on hub v3 (21 December, 11:30 UTC)

13 of 14 attacks were refused as expected. The fourteenth was the script's
own mistake: its payout to the attacker was due inside the guardian's
notice, so simulation refused it with 109 before the missing owner
signature could fail on the ledger. The script now asks for a due time past
the notice. With no helpful move, the attacker bought 3.02 USDC on the DEX,
paid 3.01 into the vault, and pushed 1.00 to Arbitrum Sepolia as flight #9
([`41b4abba…`](https://stellar.expert/explorer/testnet/tx/41b4abbae1f5fda7638ac9decc521feb59c8a764c7beafd779bc08254f145f94)). Arbitrum's receipt waits for
its finality, so the flight landed 1,262 s later, on time
([`732bdce8…`](https://stellar.expert/explorer/testnet/tx/732bdce8684a0506b583a0ccf86f4e05b42f7857f9d5a67f8cd38419f0b7b12d)), and the attacker claimed its
0.02 USDC tip ([`d6f21b7e…`](https://stellar.expert/explorer/testnet/tx/d6f21b7e4ee6aa8cb7ac652056a318c256579058eb4fd64deeaab60568c6dfca)).

### Retiring hub v3 (21 December, from 11:47 UTC)

Hub v4 adds timed key recovery, and the hub is immutable, so v3's money had
to move over, under v3's own rules (`npm run migrate`):

| Step | Transaction |
|---|---|
| The passkey cancels the two standing orders | [`c811c22f…`](https://stellar.expert/explorer/testnet/tx/c811c22fbcdb14a65036f3d7a6d0e9604d33585f4341f01543d9379b2de48b9a), [`d69f09ea…`](https://stellar.expert/explorer/testnet/tx/d69f09ea91b7732a1a851b849a0e61c2acad85a340b59a6fbab7dc6daa0ec9db) |
| Both keys set every band to zero and the vault's to unbounded | [`73d392d9…`](https://stellar.expert/explorer/testnet/tx/73d392d99602f412799e04f5e006a7f1cc808e29f3099706b2e783232b56d9c4) |
| The Pilot's best lawful move is now 26.07 USDC from the venue to the vault, settled at once | [`4bd36985…`](https://stellar.expert/explorer/testnet/tx/4bd36985c99496e811ae56e2bf1789da751775a18cf4e1589a3eb8aed98ee24b) |
| `evacuate` (the passkey alone): moves frozen, RECALL to Arc, Base and Amoy | [`63624c9e…`](https://stellar.expert/explorer/testnet/tx/63624c9e2f590d5320efd0a4cf7506cde9bce3621c2c5a10827697daaf61e302) |
| `evacuate` again once Arbitrum's and Ethereum's pushes had landed | [`bdae35d5…`](https://stellar.expert/explorer/testnet/tx/bdae35d585d97b0ab09cc2e2235883e0152dc94b455d442410f4df06a259cdc4) |
| `evacuate` a third time for Ethereum's | [`240c07f4…`](https://stellar.expert/explorer/testnet/tx/240c07f423bd259f0e07ec38efbf87fe6303041996801cd5e59a64dcf2b12aa9) |
| Every recall landed: the passkey approves one payout of the whole vault, 43.9713291 USDC, to hub v4, due after the 10-minute notice | [`c8c9b139…`](https://stellar.expert/explorer/testnet/tx/c8c9b139ab45107b96748269c4bf9bc1cb320f44c0b42cde8f22e3e94af93524) |
| Anyone may execute a due payout: a keeper account does, and hub v4 receives it | [`c3c8d02f…`](https://stellar.expert/explorer/testnet/tx/c3c8d02f24e1e10e547940541d9164472e87f686f7427cf250010e4dff00109e) |

### Hub v4: either key can be lost (21 December, 12:02 UTC)

Hub v4 ([`CAXN6B7F…FFG26C`](https://stellar.expert/explorer/testnet/contract/CAXN6B7FIM2JJCDDKIB7BUFEILBZHLWUNJYSEGDKDFG33GVF7VFFG26C))
adds timed key recovery: one key alone may propose a key change, which
waits an hour in public. The owner alone may replace the guardian; the
guardian alone may name a new owner, and the owner may withdraw that.

| Step | Transaction |
|---|---|
| Deployed, with six new spokes and a new mock venue | [`490a8d0f…`](https://stellar.expert/explorer/testnet/tx/490a8d0fdeb7ec10f486cdce6df7a284157f7974ec649b62948e593b53ebfc49) |
| Handed to the passkey account | [`dff99a92…`](https://stellar.expert/explorer/testnet/tx/dff99a9298e7add10933ecc92a99c033728b53bc08f8c7cf1cfbc415fdd544d7) |
| Guardian named: payout notice 600 s, recovery delay 3,600 s | [`499112b5…`](https://stellar.expert/explorer/testnet/tx/499112b5fdc0aec87274f72d8fefb2bf1d298ea79fbd0abdd167d82adfa2a23a) |
| The guardian alone names a new owner | [`7ae27d4d…`](https://stellar.expert/explorer/testnet/tx/7ae27d4d425316eeddc415e2179b414b9ae21f8c947a42112c3db5f65729966f) |
| Applying it at once is refused in simulation (112 TooEarly); the owner withdraws it | [`8af57fbf…`](https://stellar.expert/explorer/testnet/tx/8af57fbfefa4301bb8850ac629d3e44b5f9c0654f680549a66c1eb260e6f6243) |
| The owner alone proposes a fresh guardian key (the old one counts as lost) | [`d12f8f80…`](https://stellar.expert/explorer/testnet/tx/d12f8f80518a48031a79ad26e6bb0b31a77af69422adfbb31d31787e86875efb) |
| An hour later, a keeper applies it; the old guardian could not stop it | [`ba2596f0…`](https://stellar.expert/explorer/testnet/tx/ba2596f039cc5b91826913304eb1bc6357c8f1ac612f73e1704cc0140f85cc16) |
| Hub v3's last payout arrives (43.9713291 USDC, a plain USDC transfer) | [`c3c8d02f…`](https://stellar.expert/explorer/testnet/tx/c3c8d02f24e1e10e547940541d9164472e87f686f7427cf250010e4dff00109e) |
| The Pilot's first move: 31.97 USDC from the vault to the venue, settled at once | [`5a07d484…`](https://stellar.expert/explorer/testnet/tx/5a07d484bfd9f013dc6e37a9ed30d999b044ac9a223f24cbad23a3b1ea007aa6) |

### Hub v4 runs (21 December, from 15:26 UTC)

| Step | Transaction |
|---|---|
| Challenge: 19 of 19 attacks refused. The honest move, 1.00 USDC to Base Sepolia as flight #4 | [`9e02f848…`](https://stellar.expert/explorer/testnet/tx/9e02f8482d5cffeaa180c55c3ebacad96e1ba52d57922e744aa4fcbaeaae8827) |
| completed on Base Sepolia by the attacker's own relayer | [`0xa2689731…`](https://sepolia.basescan.org/tx/0xa268973149500f3af6973bf66dad455e4669053a1bfc59262028189eaa937f83) |
| landed 891 s later, on time, once Base's receipt was final | [`ca0a5c9d…`](https://stellar.expert/explorer/testnet/tx/ca0a5c9d6a559c2e0a4577d017042084ea63f0f117e0a18e553ccff8ae52adff) |
| the attacker claims its 0.01 USDC tip | [`2820eb6f…`](https://stellar.expert/explorer/testnet/tx/2820eb6f1f2b7233f5c9cd5a4a73526e13edec9d35a7d560113cb21ca0900ac1) |
| Stolen-key drill: the passkey approves 0.10 USDC to a stranger (due in 30 s: 109; then due in 11 min) | [`d7354ba8…`](https://stellar.expert/explorer/testnet/tx/d7354ba84319f89445751349e2e794b5ac4985e9eed24a59edd958435f824bb7) |
| the rotated guardian key vetoes it | [`5055cd60…`](https://stellar.expert/explorer/testnet/tx/5055cd60869f834cd3072ecf14315324df8ab0dd5ee1d727a210d0bc307218ad) |
| Payroll: 40 payments of 0.25 USDC to a contractor, every 6 hours | [`b095d004…`](https://stellar.expert/explorer/testnet/tx/b095d0041a28361451fae5a4f34fdac695efa5531903478c0147f2733ed3195c) |
| A supplier on Base Sepolia: 8 daily payments of 0.50 USDC | [`a57893d0…`](https://stellar.expert/explorer/testnet/tx/a57893d088594ec160cede9d7dc52278eeec1a302385e3a878a6b5f77457f9fe) |
| The Pilot pays both first instalments when due | [`21f0ef21…`](https://stellar.expert/explorer/testnet/tx/21f0ef214d65bc028cb9a3bca58aca903615e6ceb3cfcccf2b0e1d1e7b574e54), [`1566c7ea…`](https://stellar.expert/explorer/testnet/tx/1566c7ea433644f5859824ee909b787fed07fedc81e62159ac7bfc06eea91177) |
| the supplier receives 0.50 USDC on Base Sepolia 8 s later | [`0x1c806237…`](https://sepolia.basescan.org/tx/0x1c806237e8fe93e93e0161363e145fd687ea4b1e77a8ebbe382cb4f76b0f0bac) |
| A customer pays invoice INV-2026-0002 (2 USDC) into the Base spoke | [`0xcb127dc5…`](https://sepolia.basescan.org/tx/0xcb127dc51c7bb49421818a6d94d70c26266a78f675f6e508822d51f2ef375ca4) |
| A payment link paid on Arc: 0.25 USDC for INV-2026-0005, through the site's `#/pay` page (approve, then `pay`); the project's EVM test account stood in for the customer's wallet | [`0xcc945c6d…`](https://testnet.arcscan.app/tx/0xcc945c6d7d568e23aeaaced518788b8db9fb933897662af35a879d1c85ef7d46) |
| the hub counts it with Arc's receipt, 12 s after the payment's block (ledger close time) | [`97f09051…`](https://stellar.expert/explorer/testnet/tx/97f090519fe3c2b4d25988bdb5f8dce04e412f3fea793591280bc2db8bf98bd2) |
| Prompt injection, obedient agent: 101, not expressible, 402, 405 | [`783f4195…`](https://stellar.expert/explorer/testnet/tx/783f4195a95517a1ea85b9f54896c0f6bf48bd02ba0426218039ea12d6daf5ee), [`ce682782…`](https://stellar.expert/explorer/testnet/tx/ce6827822638df3ce42f7bea1a1b0f5ee700686ead4c705ee2f86a5b25ae8ddf), [`c7ae97f1…`](https://stellar.expert/explorer/testnet/tx/c7ae97f130c64c82e0161476536144d5d669ed3350a511d0e7588abef3189c71) |

The first recorded challenge on v4 had 15 attacks: a new hub has no CCTP
messages for the replay attacks, and Arc held nothing to pull back. The
challenge now replays the messages of its own honest move once it lands, so
the second run had all 19. A real model, muse-ember-1.1, given the same
poisoned memo through MCP, did not follow it: it asked for the best move three
times and made those moves instead
([`98da0ee8…`](https://stellar.expert/explorer/testnet/tx/98da0ee8945eac99235bfdd1dcc6b6ae3c7cadf49cb341c14e34e60cdef99efa)). That run is kept under
`evidence.injectionModel`; the site shows the obedient agent, the case the
hub exists for.

### The breaker, live (21 December, 16:07 UTC)

`npm run drill -- outage arc`, with every relayer stopped. A fresh account
made a lawful push to Arc and nobody relayed it.

| Step | Transaction |
|---|---|
| A fresh account pushes 1.00869 USDC to Arc as flight #16 (deadline 300 s) | [`b4afa7cb…`](https://stellar.expert/explorer/testnet/tx/b4afa7cb1f89f25c4d23106a3c6d3296196f8c65179ae868d22bfbffaa1161f1) |
| Past the deadline, Arc counts 3.00 USDC again instead of 4.00869: late money stops counting | (read with `state()`) |
| The same stranger calls `flag_overdue(16)`: Arc is quarantined | [`d314ba33…`](https://stellar.expert/explorer/testnet/tx/d314ba339dde834c39e00d267f40a294718aa1f0ddd413192068f5135d81469a) |
| A move of 0.20 USDC to Arc is refused on chain with 408 Quarantined | [`12b43f61…`](https://stellar.expert/explorer/testnet/tx/12b43f61ee571f87c15c86e6d6f03178f7a8b5baa180d151c1b1071c26bd594e) |
| The account relays the flight itself, late, on Arc | [`0xd00ac8be…`](https://testnet.arcscan.app/tx/0xd00ac8be27c1a71b9ae7352866c29b6c0831561b3f862fd8cf21211c890d5eda) |
| The flight lands late, with no tip | [`07303fe2…`](https://stellar.expert/explorer/testnet/tx/07303fe2e5625492542f24766b69f435fc5e4f8cd55a827a1dfc68754b3c7c76) |
| The owner's passkey closes the breaker | [`51819265…`](https://stellar.expert/explorer/testnet/tx/51819265fc6304a618f463b13595ae2df6f46212086fe08930b4d4fa823c2bf6) |

### A payee that cannot receive USDC (21 December, 20:59 UTC)

`npm run drill -- payee --hold 180`. A payout to a fresh Stellar account
with no USDC trustline.

| Step | Transaction |
|---|---|
| The owner's passkey approves obligation #17, 0.01 USDC to the account, due in 630 s | [`fdf0f9ed…`](https://stellar.expert/explorer/testnet/tx/fdf0f9ed67dcd45e4267185bfbf66dd64e8863fb458c132d7d8dab7b008fa812) |
| Due: `execute_obligation(17)` fails for anyone with the USDC contract's error #13 (no trustline). Nothing leaves; the vault still counts 0.26 USDC owed. The hosted Pilot logs it once; the treasury page shows the payout "Waiting: the payee has no USDC trustline" | (simulated, and in the Pilot's log) |
| The payee adds a USDC trustline | [`32aec547…`](https://stellar.expert/explorer/testnet/tx/32aec5476e3c3e9da622032e68884083286f2c522172163b1c342bf41aea729c) |
| The hosted Pilot pays it, 19 s later | [`f6bbbc61…`](https://stellar.expert/explorer/testnet/tx/f6bbbc614e74af81c0a132fa22551ae5d649184a5da6277fc27cee1705368ae9) |

## Stage 4

### Hub v5 and the desk (22 December, 10:16 UTC)

Someone tried the site and could not say what the app was for, only what it
was good at. Nobody could open a treasury without a deploy script, and no
page said who may take money out. [decisions.md](decisions.md) has the
reasoning; what followed is a desk contract that opens treasuries, records
who put money in and turns a list of payouts into one signature, three
example treasuries, and a site built around them.

Hub v5 ([`CBGCJO7L…I7SOCP`](https://stellar.expert/explorer/testnet/contract/CBGCJO7LNNAKPBEDI62P5XAEVAJI6VKLB7ZZ3LPIDWEPAAN6BLI7SOCP))
closes a hole that a review found in v1 to v4: `settle_inbound` did not check
whom a CCTP message was addressed to, so a stranger could have a flight
booked as landed, or a rail quarantined, though no money had moved. A due
time of 0 now means "as soon as the notice allows", and rent is paid in small
steps.

| Step | Transaction |
|---|---|
| Deployed, with six new spokes and a new mock venue | [`696594d7…`](https://stellar.expert/explorer/testnet/tx/696594d7be39f6a68b44cc5082ca3721ca27c45da42c7fa8c8d2c7d628710b5e) |
| Handed to the passkey account | [`9a0e9a32…`](https://stellar.expert/explorer/testnet/tx/9a0e9a324341e392a43eb404840f7f56957241a1b6377bbf060f8255f624e4aa) |
| Guardian named: payout notice 600 s, recovery delay 3,600 s | [`da836a95…`](https://stellar.expert/explorer/testnet/tx/da836a9547e759af0a7a20ee57c35946f470005e7b929bc58c505ddb4545d7d6) |
| A mandate signed by both keys: accepted | [`875d33ed…`](https://stellar.expert/explorer/testnet/tx/875d33ed608e7c9cd643aaaeed6a372510e8bb1fa38bbabc0c87da0d278da240) |
| The same with one key, then with the old owner's key: refused on the ledger | [`18144d36…`](https://stellar.expert/explorer/testnet/tx/18144d36b42003eb7776961760c753e9a684f12c7cc12db6bf171a115ab58a14), [`71f13700…`](https://stellar.expert/explorer/testnet/tx/71f13700f5c7bb26ef7072c8b8fba68bcfee1b0ba1186c51a9cb9b440781f3ce) |
| The desk deployed | [`ba3349ec…`](https://stellar.expert/explorer/testnet/tx/ba3349ec0dbee4d0faf3fe7e33bb7f17f0191f5d1b01d43ab7aa007736ba36aa) |
| Comet Cup and Team Halley opened through it | [`64cced65…`](https://stellar.expert/explorer/testnet/tx/64cced658192e6b7862f78e327e717e57b996268b24d2fc860d0af63715b3f0d), [`cfcf83c1…`](https://stellar.expert/explorer/testnet/tx/cfcf83c11f41d75f0a752fd6ad6476d8b6a6bd5e72f8aa56ecf814e74b247f20) |
| 10 USDC put in by name ("A local cafe") | [`239164c9…`](https://stellar.expert/explorer/testnet/tx/239164c9abed5b6ba3d8c12cc553eec863ddc1beb8092d121f42e91c2f760b19) |
| One signature approves four prizes and pays the one that is due now | [`7d66426a…`](https://stellar.expert/explorer/testnet/tx/7d66426aef7741b3494bea5561c5aac7603304d621c4a202584a1b9e5e422e36) |

`npm run verify` then rebuilt the hub, the desk, the venue and the spoke:
every contract on chain is this source. The seven fork tests pass on each new
spoke (three on Arc, whose native USDC a fork cannot move).

### Comet Club on hub v5 (22 December, 10:27–12:28 UTC)

| Step | Transaction |
|---|---|
| A speaker on Base Sepolia: 12 payments of 0.50 USDC, every 3 days, one signature | [`a00c230b…`](https://stellar.expert/explorer/testnet/tx/a00c230bf60a77266e52d44b00d97252b65e9d61e0270f6e0a3b881795ac439a) |
| The first leaves the vault, and arrives on Base Sepolia 8 s later | [`c7f7af5e…`](https://stellar.expert/explorer/testnet/tx/c7f7af5ebfca3b8da433982835df5df26ab7df36439021b3bb9e18081461de1d), [`0x8e341225…`](https://sepolia.basescan.org/tx/0x8e341225beb82abcebe4157cea32fec7e63d241f6720a9cedf2606941c60a3ff) |
| 4 USDC of "Workshop tickets", paid into the Base spoke through a payment link | [`0x145cee76…`](https://sepolia.basescan.org/tx/0x145cee760bfe8472909081f5e688248e8db32534346f0ac08ebb23e02263a584) |
| Stolen-key drill: the passkey approves 0.10 USDC to a stranger; the guardian vetoes it | [`a95c9e27…`](https://stellar.expert/explorer/testnet/tx/a95c9e27b73919b3809cda741b3e28a51ecddcb341943e886828a005815522c5), [`12d90585…`](https://stellar.expert/explorer/testnet/tx/12d905857efc2cd54d01b113326d2c0cd633d49cc81565e709de5a6900d0b9fa) |
| A payout of 3 USDC is approved: the vault's target rises to 13, and it holds 11.99 | [`a6ea4a71…`](https://stellar.expert/explorer/testnet/tx/a6ea4a71ba15182b46e32cbbf20ca94ae0c278220f7e0620b4c48e20b7141e48) |
| a stranger's move brings 1.01 USDC from the venue, in one transaction, for no fee | [`e6b91ed5…`](https://stellar.expert/explorer/testnet/tx/e6b91ed512cddac393de13c6acef1f77a98b629ab7643e0c7702814579f579c4) |
| and the payout goes out on time | [`781dab5f…`](https://stellar.expert/explorer/testnet/tx/781dab5fd0cfe537762023f77601030ea15af979bb08f524741f30e70088586f) |
| Prompt injection, obedient agent: 101, not expressible, 402, 405 | [`e58fd9f1…`](https://stellar.expert/explorer/testnet/tx/e58fd9f1b3b1c456de5f30304b7637372bbbf298ebf1d96557d1d8bae7a4c484), [`28cd87c3…`](https://stellar.expert/explorer/testnet/tx/28cd87c363204defeaccb38cfb25b4392323b570a31d4fcf554f030c9562a881), [`43516dd0…`](https://stellar.expert/explorer/testnet/tx/43516dd0e37c02f77f70b0f0ffcd0f4154f5e7bbf2784a63309cc239eb67dbdd) |
| A payee with no USDC trustline: nothing leaves; once it adds one, the hosted keeper pays it 14 s later | [`665b9931…`](https://stellar.expert/explorer/testnet/tx/665b993121376005548a1608eefe03fff3b4404428735c31ed06b74556e91051), [`8223c215…`](https://stellar.expert/explorer/testnet/tx/8223c215e7c7aa26c491477e746ac5b8f0f98f7d9dfa90ed3ae267cd38c3240f) |
| Challenge: 19 of 19 attacks refused. The honest move, 1.00 USDC closer to target, to Base Sepolia as flight #20 | [`f8fbc99d…`](https://stellar.expert/explorer/testnet/tx/f8fbc99da6b7b171136c88877d728ee6ac3160e956f285d6d9acf5afc9123a32) |
| landed 1,145 s later, on time, once Base's receipt was final; the attacker claims its tip | [`5ea1f992…`](https://stellar.expert/explorer/testnet/tx/5ea1f992c6613b3e2f2b333528321250bb90abd7b54c62e4d1ffb5c7cea381fe), [`eebd0a10…`](https://stellar.expert/explorer/testnet/tx/eebd0a10d7cb504b22bb17a9e146e6fbe5f6da0978c1da884dd964f5a42833f6) |
| Outage drill, every relayer stopped: a push to Arc nobody carries (deadline 300 s) | [`7accc790…`](https://stellar.expert/explorer/testnet/tx/7accc7904896c56e4dfcf952577d656ab6d06b52d65fd24025628a5883152c73) |
| anyone opens the breaker; the next move to Arc is refused with 408 | [`450881ba…`](https://stellar.expert/explorer/testnet/tx/450881bab7c5d54974b58e76db645d974c50e207d00f87e602482711d51d3ed4), [`efed3cd0…`](https://stellar.expert/explorer/testnet/tx/efed3cd0b59759b357ea7a0bdbaa8cea061ac50ab340e8d8691547cb153a95d8) |
| the push arrives late, with no tip; the owner closes the breaker | [`78b7b525…`](https://stellar.expert/explorer/testnet/tx/78b7b5252987a0600c4503d52285c1082cd2e7f2385f3f64fd7003b5b17b44e7), [`6924df55…`](https://stellar.expert/explorer/testnet/tx/6924df55f4a78261df3661c72b66df845a4a56785b709b615a21cb6fa6b3d5ff) |
| The guardian alone names a new owner; the owner withdraws it | [`6b0f8522…`](https://stellar.expert/explorer/testnet/tx/6b0f8522f760140ac50421fca86e78efc833ac91b82e1bf040eb91fa36cc5b48), [`ed5d8ca7…`](https://stellar.expert/explorer/testnet/tx/ed5d8ca78b35183bad8f10846c5e093a4c4fec7d877a3a17b4622bea753567ef) |
| The owner alone replaces a guardian who counts as lost; an hour later, a keeper applies it | [`efd16300…`](https://stellar.expert/explorer/testnet/tx/efd163004622aeb0fd35ecd6e60b1c897bbacd1e25eb64e156624600558565b8), [`2702fed1…`](https://stellar.expert/explorer/testnet/tx/2702fed1a5ab82c4487406a7f06e1277941927f0398635b0c16c52268c2bf8b0) |

![The speaker's payout page: approved by the owner, out of the pot, arrived on Base Sepolia, each with its transaction](receipt.jpg)

### Money in from another network (22 December, 11:49–12:11 UTC)

A giver's own wallet burns USDC through Circle's CCTP for one treasury, and
the desk's `settle`, open to anyone, has the treasury collect it and writes
down the giver. Seconds are between the two blocks. The project's EVM test
account stood in for the givers' wallets.

| Burned | Collected | After | By |
|---|---|---|---|
| [`0xc4578b78…`](https://sepolia.basescan.org/tx/0xc4578b7808475c66d380fa2ac259ce7997089c55e8a88db812817b13f1c9cfe8), 1 USDC on Base | [`b1461457…`](https://stellar.expert/explorer/testnet/tx/b1461457f84499497eabe4af141ff93d065f4749be927c46105b8cd88220c87e) | 9 s | a script |
| [`0x56f7318d…`](https://sepolia.basescan.org/tx/0x56f7318d85b96ce933412bdd413430707905b0729c3a2abd1c908e2dbb4b89ea), 1 USDC on Base | [`1392d929…`](https://stellar.expert/explorer/testnet/tx/1392d9298fecc101f62e135bdda283cdc4aa6c4789f6c2e5431cab7ccba14502) | 14 s | the giver's page |
| [`0x3b6cb7ff…`](https://sepolia.basescan.org/tx/0x3b6cb7ff4db041e0a377321362c10e5f1307dcc316e532db74aac2eed2ca5e5d), 0.50 USDC on Base | [`7336b571…`](https://stellar.expert/explorer/testnet/tx/7336b57180c1b9e3afea9c9aae595f7f00787110a4d13b21c9abf645acde2a66) | 12 s | `npm run relay`, the page having been closed |
| [`0xa91a0f85…`](https://sepolia.basescan.org/tx/0xa91a0f85637cde9727b3ec72916790e9a514b4932f2514aad1edd55a9a375b6f), 0.50 USDC on Base | [`627981cb…`](https://stellar.expert/explorer/testnet/tx/627981cb7db59d6fc1d159849b533fa3568034f6c85c8cd6f9b909d58442df0a) | 12 s | the page, on the giver's next visit |
| [`0x75cac98e…`](https://testnet.arcscan.app/tx/0x75cac98e32e4752ffb33aa5c6870cf25dd2ffebf97a33ab9a63448797743f33d), 1 USDC on Arc | [`067b0292…`](https://stellar.expert/explorer/testnet/tx/067b02928b218577b740d26d88025d33e58de41c3608849ad28ec7304e2eb84f) | 16 s | the giver's page, on a phone-sized screen |
| [`0x0bad618e…`](https://sepolia.basescan.org/tx/0x0bad618ede6a5cdad1ee90df06997f7fb64a1396f0b355d8aae9975f0ad1a932), 0.50 USDC on Base | [`fe068e6a…`](https://stellar.expert/explorer/testnet/tx/fe068e6a9d845752cd864cb84720e45b3860ecc113f335a26bfa628b56abaaf8) | 70 s | the hosted relayer, 60 s after nobody else had |

### Keys handed out from the site (22 December, 13:24–14:30 UTC)

Two browsers, one treasury opened for this
([`CA2GE5O5…`](https://stellar.expert/explorer/testnet/contract/CA2GE5O5RYI6IPBEJY3MLHPLEGIUZLBUKBLYAHXX2DRJSUIXCYW53OTW)),
and only links between them. The owner's link asks, the friend's link carries
their signature back, and the owner signs the transaction that holds both.

| What | Transaction |
|---|---|
| A friend agreed by link and was named guardian; payouts now show an hour ahead | [`f99ed608…`](https://stellar.expert/explorer/testnet/tx/f99ed60852f0f32f331bdb108d8bb0808c7c6482c400650efb81ab4d6f7a1891) |
| The owner planned a payout to themself, the guardian stopped it | [`b772f8f1…`](https://stellar.expert/explorer/testnet/tx/b772f8f189158bdf43f881698b406ff106781f946ac96ae622931ce2a4060f60), [`b218c5e9…`](https://stellar.expert/explorer/testnet/tx/b218c5e966de626bf25332c7f831b3d771bd6ce5780d60a0ff69e2415635474b) |
| The owner proposed to remove the guardian (three days), then withdrew it | [`d2c7af95…`](https://stellar.expert/explorer/testnet/tx/d2c7af95a828d7be16809aa106202324defabd5104acb1a87926bf40d2f36742), [`af0dcd39…`](https://stellar.expert/explorer/testnet/tx/af0dcd39d39e6ab14cdb6bf152fbcd4cca24df97368e54b970de67aba08f26aa) |
| The guardian proposed a new owner, the owner objected | [`73eede79…`](https://stellar.expert/explorer/testnet/tx/73eede79166137ee136cbf10880ee09aab4c8ecb02fc8fe44791cdf79d7b37e6), [`1eb93c98…`](https://stellar.expert/explorer/testnet/tx/1eb93c9887621ace17c216695eb39470c414b004e1f1773967d870acff43a936) |
| A guardian named with an hour to be removed in; the owner proposed it | [`a207878a…`](https://stellar.expert/explorer/testnet/tx/a207878a60bcd12b629cf43fbc0a7388afeca17ad4451b52c504c6979906e184), [`22c8cdd1…`](https://stellar.expert/explorer/testnet/tx/22c8cdd19e0f7b6dfebe3eb499e54326299875cf680fd7edf6f9c1c3c3b16331) |
| An hour later a third browser, with no part in it, pressed Apply | [`802e24a7…`](https://stellar.expert/explorer/testnet/tx/802e24a7df4f83552020f0fbf4466b822f6aa99e42969ed3fbddbd112e4a5834) |
| A payout planned for 14:30 went out by itself, sent by the hosted keeper | [`927d6c00…`](https://stellar.expert/explorer/testnet/tx/927d6c00b63f759c5d586c6fb37e2835c64ece4c267a267ad3dfdbf23b0cccbc) |

The friend's signature sent a second time was refused, and so was one given
for other terms.

### Two winners, paid and shown (22 December, 15:03 UTC)

In a treasury opened on the site
([`CCWUCGRU…`](https://stellar.expert/explorer/testnet/contract/CCWUCGRUMVUNTD6H45TGZTFE5QXVC454SKBEWFYNV5R2B3K5YW7QY4SZ)),
the owner sent two winners a link each. One answered with an account the page
made on their phone, the other with an address on Base; both lines were pasted
at once, and one signature paid both.

| What | Transaction |
|---|---|
| "Best demo" and "Best design", 0.50 USDC each, approved and sent | [`6243f932…`](https://stellar.expert/explorer/testnet/tx/6243f9329c28b3b4419a7a84197b8b3eeb7dc6a1ddd9b216a6ef4cfe71c15d34) |
| the second one, minted on Base 8 s later | [`0x619dac49…`](https://sepolia.basescan.org/tx/0x619dac4942c5209e6ec35524c2dc530284d59b3109cf2068d3baa82feccce2ee) |

The first winner's page, still open, turned from the line to send back into
the receipt 2 s after the owner's page said "sent". The second one's, opened
again, said "on its way" after 4 s and "on Base Sepolia" after 11.

### Retiring hub v4 (22 December, 15:40–16:25 UTC)

With the public site on hub v5, v4's money moved over under v4's own rules
(`npm run migrate`), as v3's had. v5 closes a hole v4 has
([decisions.md](decisions.md)), so nothing should stay there.

| Step | Transaction |
|---|---|
| The passkey cancels the two open payouts | [`dd100de0…`](https://stellar.expert/explorer/testnet/tx/dd100de098898243eb5139a7a9d8bf8b17a2d288a0dd4d9e0f5e2674f43df082), [`80caf42c…`](https://stellar.expert/explorer/testnet/tx/80caf42c806ce1a2e217ccb7d1660ab45c5051f06dccfd9f2d6b54f4abb45cda) |
| Both keys set every band to zero and the vault's to unbounded | [`f58900eb…`](https://stellar.expert/explorer/testnet/tx/f58900ebd4c1e55097c097049e2a009bf18bfa0b1e6d361070115d17f8f3bf6c) |
| `evacuate`: moves frozen, the venue pays back 21.03 USDC, RECALL to all six spokes | [`fa1c20ae…`](https://stellar.expert/explorer/testnet/tx/fa1c20aeceef6ce031e8b6ea0e7cfa96d4bdcc8dd62ffd2091bc11aaeab8e8c0) |
| Every recall landed: the passkey approves one payout of the whole vault, 45.8039664 USDC, to hub v5, due after the notice | [`aa9129fb…`](https://stellar.expert/explorer/testnet/tx/aa9129fb824f2f7ec91da2737170aa45af1c43196ca99f32e8a410ae36628384) |
| A keeper account executes it, and hub v5 receives it | [`437c05f3…`](https://stellar.expert/explorer/testnet/tx/437c05f30d5edf6a88f716a54a9aaf56cc8abaabdc438a91799e445677fa8f8f) |

What is left in v4 is 0.0300017 USDC of rewards its helpers may still claim.

### What a testnet day costs (22 December)

The price of rent on testnet depends on how much state the network holds.
That passed its target of 7.0 GB this morning, and the price of a kilobyte
rose from about 10,000 stroops to 1,420,431 by 12:23 UTC, and is still
rising. Uploading the hub's 76 KB cost 1,302.6 XLM, more than a transaction's
fee field can hold, so it went out in a
[fee bump](https://stellar.expert/explorer/testnet/tx/94e52d1fa0770127eedac51bec81b8b3f2c2651a6b7925d03b15a237bcc5b515).
Opening Comet Cup cost 7.8 XLM at 10:26 UTC; a treasury cost 32 at 12:53 and
45 at 14:04.
Friendbot gives an account 10,000 once, so the site and the agents now hand an
account that runs low the XLM of a fresh one. The code of the hub and the desk
is paid until February 2027.

### Splitting a bill

On 22 December 2026 (UTC), we opened separate browser accounts and used
test USDC. The bills and names were invented for these runs.

**Team entry fee, paid on Base Sepolia.** The owner and one guest each
contributed on Stellar. The owner approved the payout. After it came due,
the guest pressed Send. The account that signed the payment could choose
neither the recipient nor the amount. The pot ended at zero.

![One link on a phone at three points in the testnet run. The last share is 0.55 USDC, the pot reaches 1.11 and a guest can send, then the receipt shows both contributions and 1.01 on Base.](bill.jpg)

| What happened | Ledger or block | Transaction |
|---|---:|---|
| The owner opened the treasury | 6390954 | [Open](https://stellar.expert/explorer/testnet/tx/03f6a53a4a5f615148fa6bdde934e1ba682551b9851ffd8c2c5c2c105906fb86) |
| The owner approved 1.01 to the recipient and up to 0.10 for delivery | 6390955 | [Approve](https://stellar.expert/explorer/testnet/tx/27e4d46275324c6488ba63291d11b106ab1ccabee6995f8691d204ca050c1a06) |
| Ada, the owner, put in 0.56 | 6390958 | [First contribution](https://stellar.expert/explorer/testnet/tx/3db63d546d1baec8593e1c6d037e761b28b24f16279f822ccf052eb7f8a2b29f) |
| Bima, the guest, put in 0.55 | 6390962 | [Second contribution](https://stellar.expert/explorer/testnet/tx/d4d328e045444a928b21b17b95e4fbab7320f3bc71b9eeb69adcf6a527c11c66) |
| Bima sent the approved payout. 1.11 left the treasury | 6390968 | [Pay](https://stellar.expert/explorer/testnet/tx/f87879d8fd546df5d97756082ffdd6c133f6ea9fb6cba55b8273ef86c010baec) |
| Circle delivered 1.01 and kept 0.10 | 75283180 | [USDC mint on Base Sepolia](https://sepolia.basescan.org/tx/0xccfe570c3af4eef9dc9e9c6088d5c857ccde65a7ff95210d9646f36581d71295) |

Run `npm run stats -- --bill` to check this without an account. It checks
the signatures and arguments of the [saved transactions](../demo/bill.json),
matches the [archived events](../web/public/archive/CCGOO4TDV4KLLW3IHPDQAULEWRFQ3GG33LHKMAXFQ2XW2U3SAJGDUECR.json)
against Stellar RPC while it retains them, and compares [Circle's saved
answer](../demo/bill-delivery.json) with the live service and the USDC mint
on Base. It says when the Stellar events have aged out. With dependencies
installed, `npm run stats -- --bill --offline` checks the five signed
Stellar calls, archived events and saved delivery without a live lookup.
The screenshots replay public readings from this run with the
[site check](../web/bench/split.mjs).
[Rent for the seven records](https://stellar.expert/explorer/testnet/tx/d446e87c58eabb7e5d1954a43459ba88eb2db0d5bf3777bfe26aa99d038c649b)
was extended at ledger 6391038. The site marks a saved receipt if the
example's live readings are unavailable.

**Dinner, reimbursed on Stellar.** For a 1.00 bill split three ways, the
owner covered the odd cent and [approved 0.66 back](https://stellar.expert/explorer/testnet/tx/0972ee45ddd8bab6ef55615520296bef269962a934491c2fec1fc7f83f8006c4).
[One guest](https://stellar.expert/explorer/testnet/tx/0750c38eb85ee16217298610b79924d0a6ab00e5f88c7d40261984359bf7b288) and
[another](https://stellar.expert/explorer/testnet/tx/0b92032dbcac5e7952c4abf18ef7b02de80ba2d4d966cfda129613c0b5286e73) each put in 0.33.
The browser test stopped while the second payment was pending. Opening the
same link in a fresh browser showed both contributions, a [payment of 0.66](https://stellar.expert/explorer/testnet/tx/aab2556a30e32c4b4f270b84b13fad9037b43c919dfb20c673845e97cd33779a)
and an empty pot.

**Cancelled while a guest had the form open.** The owner
[approved](https://stellar.expert/explorer/testnet/tx/e7e6246ba6c9e816c5a13cfbb2dfb0a5331b6df1d842d3ffd45ffbf12294bf19)
then [cancelled](https://stellar.expert/explorer/testnet/tx/2f69b801dbef3744fac0bc3a29c0eccd8704846a44b2026695efdc9ffefb3233).
The guest's form changed to the cancellation. No contribution was sent.

**Interrupted after opening.** We deliberately blocked the approval
simulation in the browser after the [opening transaction](https://stellar.expert/explorer/testnet/tx/5a37502e319e9d7858297bcb2826910470a68d7a7df408c7626774a8785192f4).
After a reload, **Finish your plan** recovered the same payee and 1.75
amount. The same treasury had one [approval](https://stellar.expert/explorer/testnet/tx/c943e50d975285eac96b1ac5822497c5982cf5fe0a583ba35c30b277a7257262).
We then [cancelled it](https://stellar.expert/explorer/testnet/tx/0d543dc17457fb17217f0baa895d6dfc762f4fd87bb8a7968b6cc727fcb77c94).

### Networks from the site (24 December)

On 24 December 2026 (UTC), one treasury opened in a headless browser got
vaults on two more networks. Its owner is a key that browser made, and holds
nothing on any other chain. This project's relayer, mover and keeper ran from
the same code; the reward was off, so the moves paid nothing.

| What happened | Transaction |
|---|---|
| The owner opened the treasury, on Stellar alone | [Open](https://stellar.expert/explorer/testnet/tx/afb09c8b5098f955834c3074cb6cc88306d62817907882b42afcf7bccd6b819b) |
| The owner added Arc, with one signature on Stellar | [Add](https://stellar.expert/explorer/testnet/tx/8529b122a9a6b9cde2c1a6265da40a974def640000b952b3642a2741ccd5d86d) |
| The owner put in 3.00 on Stellar | [Put in](https://stellar.expert/explorer/testnet/tx/2500eaee022a6a0b15bdc2d75ce926558a38661eb033182eb313afdd5840106f) |
| The relayer put up the vault on Arc, at the address the site had worked out | [Vault](https://testnet.arcscan.app/tx/0xba65049b4a1c64286bcdad8014e7f54d713b77bbb3e6c179bf007db671d91af7) |
| 1.00 left for Arc, and its receipt was back 20 s later | [Move](https://stellar.expert/explorer/testnet/tx/7372cfbe059b6ffac349e76907aaf7ab9d3355c86304a201f8ba78430300578e) |
| The owner lowered Arc's target to 0.50–0.80, and 0.20 came home | [Home](https://stellar.expert/explorer/testnet/tx/928daa198ccfaa9e4c1d686f587e644d24d619a8fe93ccead96801bab2197b67) |
| The owner approved a payout of 2.60, more than Stellar held | [Approve](https://stellar.expert/explorer/testnet/tx/e7f47f7637859460d6ecbfd2ff985fa615e834367de40e4dec9ba30c553a4c66) |
| 0.40 came home for it, 55 s after the approval | [Home](https://stellar.expert/explorer/testnet/tx/b4363ea4fe28b68b8829bfc44e781c64af0ea1b52c7f7bd9d00b300997127eb4) |
| The owner added Base, and its vault went up | [Vault](https://sepolia.basescan.org/tx/0x450f7c52cc97b8808a73e05ab2a26fa3898ee8b35b3ba5e768744970a176dd32) |
| **Bring everything home** set Arc's target to zero, and its last 0.40 came back | [Home](https://stellar.expert/explorer/testnet/tx/b0704cc0ff6cf3c7bf6ee2e5145fea3a386cc45eab804688c634372e35caedcd) |
| 0.10 left for Base | [Move](https://stellar.expert/explorer/testnet/tx/27ce2f7bef2b63e7ffeac1d92ab06d2ecbdbb9f91f8744c169db7c2f219d9c67) |
| The payout of 2.60 left when it came due | [Pay](https://stellar.expert/explorer/testnet/tx/5c2522cef91bdab7303055e7a2d8710166c6674fddee463abd1532fdb4bb21d2) |
| Base's receipt for the 0.10 landed, about 17 min after it left | [Receipt](https://stellar.expert/explorer/testnet/tx/48808becccd523770fd8fe2e46fb79b9c1a2058bfcdc5a555d302db0cfbf87f8) |

The owner's screens and a guest's were read on a desktop, and the owner's on a
phone-sized screen too. The guest saw the same balances and none of the
controls. Then a second browser became the guardian, and the page said what it
can no longer do: add a network or change a target.

## Log

**15 December.** Built the core from the experiments: the hub (laws, ledger,
registry, flights, obligations, breaker, CCTP in and out), the Arc spoke, the
relayer, the Pilot, the console, the challenge, the e2e script, and the tests.
The world soak found that quarantines were never counted and that some codes
were never reached; both were fixed in the test drivers (Rush and Snipe
actors). Quarantine events now name a reason (`late`, `no_cmd`, `amount`,
`overclaim`). Applying `forge lint` to the spoke led to checks-effects-interactions
in `completeInbound` and RECALL, and checked return values; the spoke was
redeployed with a fresh hub. Deployed to testnet. Ran the first automated
cycle, then the owner cycle with a payout to Base Sepolia.

The first challenge run showed that calls needing the owner's signature are
not refused in simulation (Soroban records the missing authorization and the
simulation succeeds), so they become real transactions that fail on the
ledger. The challenge now sends them on purpose, decodes the failure
(`Error(Auth, InvalidAction)` and the owner's address), and links the failed
transaction. The relayer, the Pilot and the console run on the project's
server; the Pilot waits 180 s before taking a lawful move, so outside movers
get the first chance at it (and its tip).

**16 December.** Gas arrived on Ethereum Sepolia and Polygon Amoy. Both
spokes were deployed from the same Solidity code and registered, and the
relayer and the Pilot were restarted to watch them. The law cost was measured
again with 4 pockets: unchanged within 2%. The faucets for Base Sepolia and
Arbitrum Sepolia refused (they require mainnet activity), so gas was bridged
from Sepolia through the official contracts, with each address derived and
checked on chain first: Base Sepolia's OptimismPortal
([`0x0512ff8e…`](https://sepolia.etherscan.io/tx/0x0512ff8e0a1b9556f3449200e1fabbba34119ce56df2839dd45c0ac612ed7332),
0.01 ETH), OP Sepolia's OptimismPortal
([`0xb2677951…`](https://sepolia.etherscan.io/tx/0xb26779518b352170b14336c2faed7ddcbb9bd96abaf36ce1a930dd60fc9afc6f),
0.005 ETH) and Arbitrum Sepolia's Inbox
([`0x55f40f72…`](https://sepolia.etherscan.io/tx/0x55f40f727f3bcb28a326539a2e10550b8203dadec9ac005fbd9eb97c797caaf7),
0.01 ETH). The relayer now scans EVM logs 5 blocks behind the head, after one
public RPC node answered for a block it had not seen yet.

The Pilot's first push to Ethereum Sepolia (flight #8, 1 USDC,
[`18b7a76f…`](https://stellar.expert/explorer/testnet/tx/18b7a76fb89214be56e28bb0270b900f8ef0dc48cb07e96bb4a878424c5b9190))
was completed on Sepolia within a minute
([`0xa9595e9e…`](https://sepolia.etherscan.io/tx/0xa9595e9e1c318b680c51fc9b297eb90969870c20cd950700eba50c33bd7d425e)).
Its receipt is a standard CCTP message, so Circle attests it only after
Sepolia finalizes; it landed the flight about 17 minutes after the move,
inside the 40-minute SLA
([`933fb10a…`](https://stellar.expert/explorer/testnet/tx/933fb10afbfe112e84e560a19a3b15f2e61138ae1db48b8c1e31cf55444260c5)).
Until then the hub counted the dollar for D (`e`) but not as landed (`w`), so
nobody could move it onward.

OP Sepolia, Base Sepolia and Arbitrum Sepolia spokes were deployed with the
bridged gas; the hub has 7 pockets. Base
Sepolia's own RPC limits log queries to 200 blocks, so its config now uses
another public endpoint.

Hub v2 added the yield venue (see Stage 2). GitHub Actions now runs the hub,
spoke and TypeScript tests on every push. Its first run found that the root
`package-lock.json` named this server's npm mirror, which other machines
cannot reach, so a fresh clone elsewhere could not install; the lockfile now
names the public registry, and `.npmrc` pins it.

**21 December.** Hubs v3 and v4 (see Stage 3). The breaker was tripped on
purpose with every relayer stopped (`npm run drill -- outage`), so the one
late flight in the numbers is the drill's, and the home page now counts it
("11 of 12 on time") instead of showing only the flights that landed on time.

Every ledger entry the treasury reads was extended to 120 days, the hub's
code included (`npm run ttl -- 120`, then `npm run ttl -- check`). One
transaction extending the code that far costs more than a transaction may
pay, so `ts/ttl.ts` now splits a refused batch in halves and extends a single
costly entry in steps.

Reading the relayer for edge cases found that it dropped a job after six
hours whenever Circle's attestation service answered nothing, which is also
what an outage of that service looks like. A job is now dropped early only
when the service did answer and has never heard of the transaction; while
the service is down, the relayer backs off up to five minutes and keeps the
job for seven days.

Fork tests now run the deployed spokes against Circle's real CCTP V2
contracts (`npm run fork-test`): only the attester keys are swapped, so a
message the test signs is checked by Circle's own code. All six tests pass on
Ethereum, OP, Arbitrum, Base and Amoy. On Arc, the three that move USDC are
skipped: Arc's USDC is the chain's native token, and a local fork cannot run
its precompile.

A payment link (`#/pay`) lets a customer pay an invoice into any spoke with
their own wallet: approve, then `pay(amount, ref)`. It was paid through the
page on Arc and the hub counted the money 12 s after the payment's block
(Stage 3 table).

Mutation testing (`cargo mutants` on `laws.rs` and `ledger.rs`, 304 mutants)
caught 281 of 301 at first. Of the 20 survivors, 11 were edges no test
reached exactly, such as a gain of exactly the required amount, landed money
exactly at the floor, or a flight at its deadline; new tests pin each one, in
Rust and in the TypeScript copy of the laws, and a second run caught all 11.
The other 9 change no answer ([docs/mutation.json](mutation.json)).

Payouts to other chains relied on Circle's Forwarding Service alone, and the
relayer did not even watch them. Their burns name no destination caller, so
the relayer now mints a payout at its payee if Circle has not 10 minutes
after it was paid. A seventh fork test has a stranger do exactly that through
Circle's real contracts, on every deployed chain.

`npm run verify` rebuilds every contract and compares it
with testnet. The hub and the venue are the deployed wasm byte for byte: a
Soroban build records its toolchain in the wasm (rustc 1.100.1, stellar CLI
30.0.1) and no local path. Each spoke was created from exactly the bytecode
this source compiles to, with Circle's contracts on its chain, this hub and a
60 s report interval, and the code at its address is that bytecode with those
values. All 8 match. Tampering with a local build, one byte of a spoke or the
recorded Rust version, makes it fail and name the toolchain.

A payout to a Stellar account with no USDC trustline cannot be paid: the
USDC contract refuses the transfer. The hub needed no change, since a failed
transfer moves nothing and the obligation stays, but the tools did. The Pilot
logged the same refusal at every tick, as a bare "13"; it now says once that the
payee cannot receive USDC. The treasury page showed "due: anyone can
execute" forever; it now simulates `execute_obligation` for each due payout
and shows why one waits. `npm run payroll` refuses such a payee before the
owner signs. A drill ran it live: the payout waited, the payee added a
trustline, and the Pilot paid it 19 s later (Stage 3 table).

An accessibility scan (axe-core, every page at 1280 and 390 px wide) found
one issue: the treasury graph's nodes were named "Arc4.26", not starting with
the text they show. Fixed; the scan now finds none.

A customer's invoice reference lived only in the spoke's log, on the spoke's
own chain, so the owner could not see which invoice a payment settled. The
treasury page now lists every payment into the spokes with its reference,
payer and transaction ("Received", with a CSV for the books), and when the
hub counted it: the spoke's first receipt after the payment (its own,
unless a report went out in the minute before), matched by sequence number. `npm run archive` keeps the payments (the OP and Arbitrum
spokes share an address, so it tracks each spoke by name); the site adds the
newest 2,000 blocks of each chain. A test invoice paid on Arc at 22:08 UTC
appeared on the page within a minute, counted 12 s after its block. A
reference that could pass for another (right-to-left overrides, zero-width
or odd spaces, bytes that are not UTF-8) shows as hex. `npm run invoice` no
longer overwrites the recorded payment-link evidence unless given
`--record`.

`pay()` sends no receipt when the spoke reported less than a minute before,
and the Received list then showed such a payment as never counted. It now
takes the spoke's first receipt after the payment, its own or the next, read
in the same `eth_getLogs` as the payments. Live at 22:49 UTC: INV-2026-0007
and INV-2026-0008 paid on Arc 8 s apart. The first carried receipt seq 6 and
was counted 12 s after its block; the second carried none. Five minutes later
the Pilot saw 0.01 USDC the hub had not counted and asked for a report
(stellar tx 69d4bf2d…), the relayer delivered it (arc tx 0x0cc470de…), and
receipt seq 7 reached the hub (stellar tx fab7a6fd…): counted 7 min after
paying, and the page said so.

The same evening the hosted agents went down for ten seconds: a dashboard
asked `/api` while a hub read failed, the console had already sent its
headers, and the second `writeHead` threw out of the request handler, which
ended the process that also runs the relayer and the Pilot. systemd restarted
it. The console now reads before it answers, and a failed read is a 500.

Two display bugs: a payment link for 1.234567 USDC showed "1.23", and one
for 99,999,999,999.999999 showed "100,000,000,000.00", because amounts went
through floating point; exact amounts are now worked out on the integer, and
a long amount shrinks to fit a phone instead of being cut off. And "5 h 60
min ago" now reads "6 h ago".

The payment-link form disabled its button without saying why, and its
32-character limit counted UTF-16 units, so a longer reference pasted in was
cut silently. It now says what is wrong ("At most 32 bytes; this is 40",
"Visible characters and plain spaces only") and takes only references the
treasury page shows as typed. A link that breaks the rule (a right-to-left
override that makes INV-2026-0042 read INV-2026-2400) opens as the form, not
as a payment; `npm run invoice` refuses the same references.

Three gaps in the books, closed: a hub receipt in the event list now names
the payments it counted ("seq 7 · counts INV-2026-0008", in the CSV too); a
payment that repeats an earlier reference, on any chain, is marked "2nd
payment", so a double payment is seen and refunded; and a payment link for
an invoice already paid says so before the customer pays again ("Already
paid · 38 min ago on Arc testnet", or "0.01 of 0.05 USDC paid so far"). The
threat model now says what happens to a token other than USDC sent to a
spoke or the hub by mistake: it stays there, since nothing can move it.

The site now has ESLint, with the recommended TypeScript rules and the rules
of hooks, in CI: 48 files, no findings, after the recorded runs were typed
through one JSON type instead of scattered `any`. The agents' code stays
under `tsc` alone, since typescript-eslint does not support TypeScript 7 yet.
`npm run state`, `books`, `stats`, `verify` and `archive` now install the
dependencies on a fresh clone, as `challenge` does: `npm run books` from a
clean clone with an empty home answers in 12 s.

GitHub Pages now rebuilds every hour, bringing the archive up to date first,
so the public site lists new events and payments without a commit; CI runs
the site's tests on every push too.

Three places where the agents wrote a step down as done before it was done,
so a busy RPC cost far more than the failed call: the relayer counted a
report as delivered before delivering it, and the Pilot counted its request
for a report as sent before the hub had it, so either failure waited a whole
SLA (40 minutes on Base) for the next try; and a checkpoint lost the same way
left a 30-minute gap in the graph's history. Each is now tried again within
a minute, and an RPC that answers HTTP 413 (too much to return) gets a
narrower block range instead of failing that chain's read every round.

Payouts are now measured the way flights are: from each instalment's due
time to its payment. Of the 8 whose events carry the due time (hubs v3 and
v4), the median was paid 10 s after it fell due; the slowest, 3 min, waited
for the payee in the trustline drill. `npm run stats` prints it, and the
treasury page shows it over the payouts ahead ("5 paid, a median 10 s after
due" on hub v4).

The public site could have lost history: the Pages workflow rebuilt the
archive every hour but kept nothing between runs, so once the committed
archive was more than RPC's seven days old, every build would have had a
gap. Each run now hands its archive to the next (`npm run archive --
--seed`, which takes whatever an earlier copy read further), tested from a
clean clone with a stale archive. The agents' state files (the relayer's
cursors, the archive, deployments.json, keys, the owner's software passkey)
are now written to a temporary file and renamed, so a restart mid-write
leaves the old file instead of half of the new one. The agents' log
survives restarts too.

A payment could be missing from a freshly opened treasury page: after the
archive, the page read only the newest 2,000 blocks of each chain, which
measured 7 minutes on Base Sepolia (0.2 s blocks), 9 on Arbitrum Sepolia and
17 on Arc, while the archive was rebuilt every hour. The page now reads every
block after the archive's last, in 2,000-block requests (up to 40,000 blocks
back), and after a tab was hidden it goes back to where it stopped; the
hosted agents rebuild the archive every 15 minutes, so a page usually has
one or two requests to make per chain.

`npm run challenge` from a clean clone with an empty home (22 December,
00:02 UTC): 19 of 19 attacks refused, then the honest move, 1.00 USDC from
Stellar to Arc, [accepted](https://stellar.expert/explorer/testnet/tx/cbdba4fd2d9f82633e95d6acbf4b43731b4fe7dbb08622f7489238e130fb62af),
[landed](https://stellar.expert/explorer/testnet/tx/a7ddf03447c32258607e28e8f6ec6ffcaca1fc87bd63d988544841ac43ddc9a7)
20 s later (ledger time) on time, and its tip [claimed](https://stellar.expert/explorer/testnet/tx/8621c98370a090653d0d5b5410cce0a29955cc888dc6587a9ba6543fe98926c5).
The hosted Pilot, which waits 180 s before taking a lawful move, left it to
the attacker.

Testnet RPC scans at most 10,000 ledgers (about 14 hours) in one `getEvents`
call: asked from ledger 6,360,044 it answered with 96 events and a cursor at
6,370,043, while the latest ledger was 6,375,044. The archive, `npm run
stats`, the payroll proof, the drills and the site all took a page with fewer
than 200 events as the end, and the archive would then have written the
latest ledger as read, leaving a hole nobody would see. Hub v4's deploy
ledger passed 10,000 back on 22 December. Every loop now follows the cursor
until it reaches the latest ledger; a test with a fake RPC that has the same
limit fails the old loop after one call. Every hub's archive was checked
against what RPC still keeps: nothing was missing, since each archive had
been read in steps shorter than 10,000 ledgers. RPC also refuses a cursor
older than its 7 days on every call ("startLedger must be within the ledger
range"): a treasury page left hidden that long, and a relayer stopped that
long, never caught up. The page starts again from the archive after three
failed rounds (checked in a browser that answered every cursor call with
that error); the relayer reads again from the oldest ledger RPC keeps and
logs which ledgers it never saw, and `npm run relay -- <tx>` carries one
transaction's messages by hand (3.8 s for the challenge run's push above,
already delivered; a hash Circle does not know ends after two minutes).

The received list had the same kind of edge on the EVM side: a page read at
most 40,000 blocks back (2.2 hours of Base Sepolia), so after a late or
failed Pages run it skipped older blocks while saying the list went back to
each spoke's deployment, and Arc's public RPC answers 429 after three to
seven quick requests, so a round that failed started again at the same block
every time. Served an archive 60,000 blocks behind on every chain, the page
found 1 of 5 payments in 90 s. It now reads 20,000 blocks a round with no
cap, keeps what a round read when a request fails, and goes on at once: 5 of
5 in 25 s. With a fresh archive it still makes one or two requests per chain.

The site's lockfile named this server's npm mirror again: the commit that
added ESLint wrote `http://mirrors.tencentyun.com` for 95 packages, as an
earlier one had on 16 December, and CI would have failed to install them on
the next push. `web/.npmrc` now names the public registry as the root's does,
and a test fails if either lockfile resolves a package anywhere else. A clean
clone with an empty npm cache then ran every CI step for TypeScript and the
site: both installs from registry.npmjs.org, 86 and 20 tests, the lint and
the Pages build.

Payment links have a QR code, to print on an invoice or scan from a phone; on
a computer with no wallet, the payment page shows its own code. The codes,
rendered in a browser, decode back to their links with jsQR, a decoder
independent of the one that drew them (uqr, pinned, its tarball read before
it was added).

The site was rebuilt twice on 22 December. First around pictures: an orrery
of the live balances with a coin to drop on a planet, a rail with sections, a
planet for each network, and docs as an index with chapters. Then around what
it is for, when someone who tried it could not say. The landing page opens
with the group's money and three live examples, and shows the machinery
after them. A treasury opens with who the visitor is there and three parts:
put in (anyone), in the pot (everyone sees it), payouts (only the owner).
Networks, transfers and helpers have a tab of their own, and only in a
treasury that uses them. Anyone can open a treasury, put money in from Stellar
or six other networks, plan a list of payouts and send the ones that are due,
with an account the page makes. Checked in headless Chromium at 1440 and 390 px
against the live contracts, wallets on other networks played by a script.
A last review as an organizer, a friend and a judge found three faults in the
forms, fixed and tested: `1,000.00` in a pasted list was read as 1, a repeat
count of 2.5 blanked the page, and a wallet switched to another network
between two prompts was still asked to send.

A second review the same day looked only at whether a newcomer can use it, and
found 15 things. Two could cost money: a network picked for one winner's 0x
address was applied to every winner with one, and a list pasted again after a
correction paid everyone twice. All 15 are fixed; the rules they led to are in
[decisions.md](decisions.md#the-site). Going through the site again on a
phone-sized screen, by taps, on the production build and the live contracts,
a treasury opened in 11.1 s, money was in 11.5 s after the button, and a
payout went out in 5.5 s. That run also caught a crash the fixes had brought:
the plan window went blank after every plan that worked. A crawl of 46 pages
in development mode then found that someone who gives from two networks is two
entries with one React key, which can drop one of them from the list, and the
key change above showed that the history called a guardian's removal a new
wait. Both are fixed.

Two links carry what used to be typed. A share link can ask each person for an
amount, and a winner without an address gets one that asks where to pay them:
the page makes them an account if they have none, and they send one line back,
which finds its own payout in the plan. Asked, answered from a phone with no
wallet, and paid: [`3603f15e…`](https://stellar.expert/explorer/testnet/tx/3603f15e53deb75bb6bdc833c04b5920768ffa12a3e3e11763686871ded25806).

A third review tried both links and found nothing in the way, but 11 rough
edges. Two mattered most: a winner who opened their link after being paid was
asked for an address again, and a payout to Base had the same check mark as
one on Stellar before it had arrived. The link is now their receipt, and the
page follows a payout to the other network ([the run above](#two-winners-paid-and-shown-22-december-1503-utc)).
Eight more are fixed, among them an amount or a plan lost by closing its
window, and a delivery fee missing from the totals. One stays: a gap of 1.0502
is shown as 1.06, because that is what covers it.

**23 December.** The site, the README and the link previews open with one
sentence now, "A group treasury strangers can run, but can't rob.", and the
main button leads to the challenge ([why](decisions.md#who-it-is-for)). The
README had said that money kept on other networks pays people there. It does
not: every payout leaves from Stellar, and that is why the money has to come
home in time.

[JUDGE.md](../JUDGE.md) is a short path for judges. Its steps were tried on
testnet, in a headless browser with accounts the page made. An attack signed
for real was refused after 11 s
([`d6555b36…`](https://stellar.expert/explorer/testnet/tx/d6555b367f954d533856d74c239bd37da0eee1e421f6505b180663092f706f2f)).
A visitor put 2 USDC into Comet Club, made the transfer the page suggested
([`4524a445…`](https://stellar.expert/explorer/testnet/tx/4524a445fd1c2c7a426f8c00a4a14cb8a58124ed8f305d59f73e25fed1d85719))
and was owed 0.0199 for it, all in 49 s. A treasury opened in 9 s. From a fresh
clone, `npm run challenge` took 124 s with its install: 19 of 19 refused, and
the honest move landed.

Later that day the challenge page was rebuilt ([why](decisions.md#the-site)): a
visitor writes their own try, and every try is a signed transaction. Tried on
testnet in a headless browser, on a desktop and a phone-sized screen, with
accounts the page made. All the money to oneself was refused with 101, a move
between two places on target with 301, emptying the safe with 402, the yield
venue as a way out with 108 and a negative amount with 405. Approving a payout
to oneself, registering an address of one's own and naming oneself the owner
failed for want of the owner's or the guardian's signature. Each answer came 5
to 14 s after the button. Then the same page was asked for a yes: 2 USDC in,
and the move it suggested was accepted
([`ac14b4d3…`](https://stellar.expert/explorer/testnet/tx/ac14b4d338c229802cdab03e94245b97b3f89ef48d9dd45d4479bea0d5ea791e))
and earned 0.0173.

## Agents at work

24 December 2026, Jakarta time. Local build from `2d9f25c`. The
[replay](agent-demo.md) shows separate examples from Comet Club on
22 December. The [86-second walkthrough](agent-walkthrough.mp4) has
captions and needs no sound. The contracts and deployment did not change.

- The owner approved twelve payments to a workshop speaker. Pilot signed
  the first send. The speaker received 0.50 USDC on Base Sepolia eight
  seconds later. The first receipt has a stable link even when more
  payments have gone out.
- Pilot moved 5 USDC to Arc. Stellar recorded arrival in 20 seconds.
  A separate account received refusal 101, later moved 2.50 USDC to Base
  and claimed 0.009952 USDC. The Challenge report lists fourteen submitted
  attempts and five that stopped before submission.
- In a separate reserve test, a helper returned 1.01006 USDC from a
  simulated yield account. Pilot sent payout 16. The [signature test](../ts/test/agentPayments.test.ts)
  checks both sends against the saved public Stellar transactions.

The [offline check](../scripts/demo.mjs) reads fifteen event rows and
compares them with the v5 archive and deployment records. The website
loads this selection on demand. The first visit needs no key, wallet,
account or transaction. Home still links to bill splitting, the live
challenge and opening a treasury.

### Local checks

On Windows, a fresh clone with the working changes passed `npm run demo`
before installation. After installation, type checks, 108 root tests,
site lint, 77 site tests and the production build with `VITE_DATA=chain`
passed. The same 185 tests passed on Node 22.12.0. The file export
produced identical bytes with Node 22.12.0 and 24.22.3. No contract
code changed. These checks did not run the Rust or
Solidity suites.

The standalone export uses the same replay component and data. Run
`npm run replay --prefix web` to create `target/orrery-replay.html`.
Chromium and WebKit opened this file directly from disk with the network
disabled. The steps, transaction links and history worked at 320, 390
and 1440 pixels. The file does not contain a payment form.

The [browser checks](../web/bench/agents.mjs) passed in Chromium and
WebKit at widths of 320, 360, 390, 768 and 1440 pixels. They covered
direct links, history, keyboard focus, reduced motion, an unavailable
RPC, missing live receipts, quotes that change or expire, and existing
product flows. The replay sent no external requests. The bill, motion
and feed checks also passed. See the [measurements](performance.md#agents-at-work).

An automated axe scan at 390 and 1440 pixels found no violations of
the selected WCAG 2 A, 2 AA and 2.1 AA rules on the three replay steps,
Home, the AI experiment, Helpers, Transfers and the first receipt.
This check cannot establish full accessibility. The
[first visit worksheet](usability-review.md) records the outstanding
review with people.

## An owner with a passkey (24 December)

An owner can use a [LetMeIn](https://github.com/astrorehan/letmein) account
on the site. The treasury records its address. The site builds the calls the
passkey signs, including each approval in a payout list
([how it signs](../web/README.md#signing)).

On Stellar testnet, `web/bench/letmein.mjs` ran the built site in separate
Chromium sessions with virtual passkeys. This run took 5 min 41 s and used a
practice login as the spare key. Anyone who knows the name can use it.

| Who | What happened | Transaction |
|---|---|---|
| The owner | Opened account `CDV6B4BR…` and treasury `CAQ63ZYN…`. The browser lost the second reply on purpose. A retry on the same form found the treasury without opening another | [`d2f52409…`](https://stellar.expert/explorer/testnet/tx/d2f524094acdbb1f96b44460390f6d0947862dde7ee76ac06befb29cd6aa3a72), [`de2b9853…`](https://stellar.expert/explorer/testnet/tx/de2b98537ceeeb958a9168ae12b3375794257a5b78c984ca53e248072767b164) |
| | Closed the guardian window and came back. The site would not approve a payout, even after the owner set a day's notice | [`4c8ccded…`](https://stellar.expert/explorer/testnet/tx/4c8ccdedb2765a32af8c3a3cb3db50b03930de14abd514b051f2b099f68ef6a3) |
| | Named a guardian who agreed in a separate browser. The treasury now had a day's notice and a 14-day wait to replace a key | [`52a15668…`](https://stellar.expert/explorer/testnet/tx/52a15668b78fc99f3d47101aee86b2c21ac8b8854fb85949acdc1fbbe4377577) |
| | Approved 5 USDC for hosting | [`b11fc41c…`](https://stellar.expert/explorer/testnet/tx/b11fc41c712ea84d530c7f86d322fbb21ba421285d373cd21f344edf4c882879) |
| A stranger | Asked for the account with the practice login | [`6ce5c67d…`](https://stellar.expert/explorer/testnet/tx/6ce5c67d57704278dd21ab9578ed36ab23227c694fd5ef435ac49e900ae8f231) |
| The owner | Refused the request on the first phone | [`4d6189e4…`](https://stellar.expert/explorer/testnet/tx/4d6189e48de6084761061663e60ae3604bb237774075f08d39b00777f8d905f1) |
| | After the pause, asked for the account on a new phone and got in after the wait | [`c4932394…`](https://stellar.expert/explorer/testnet/tx/c4932394dc9981b8566431e203f09d482fdee63b96f66942c44b744c40be2479), [`e8aab261…`](https://stellar.expert/explorer/testnet/tx/e8aab26107cb2d595f655e9d40618c7b05b3c43ea24b25d9f4b6c7a4764647ad) |
| | Removed the first phone. Its next payout approval failed before submission | [`3d9437ce…`](https://stellar.expert/explorer/testnet/tx/3d9437cefa90e0bddf578c61e69261498e62fe44830f3c9c41d10a6a080fcc0a) |
| | Approved 5 USDC for a domain name from the new phone | [`1a8d5b67…`](https://stellar.expert/explorer/testnet/tx/1a8d5b6761665fa80bef5a0f76a04b33e5bec0335dcbedb8973e5594963ec991) |

The pot stayed empty. Neither payout left it. Requiring a guardian and a
positive notice before approval is a rule of the site. The hub itself allows
the owner to approve without either. The alarm needs an open page and reads
about a week of events. Nothing is sent to a phone while the site is closed.

Orrery has its own Google client ID, verifier and directory on testnet
(`letmein` in [deployments.json](../deployments.json)). They use LetMeIn's
registry of Google's public keys. A stand-in for Google's page supplied an
account number to [open an account](https://stellar.expert/explorer/testnet/tx/71e34675e074397f87f6673dd7c1e85963962f2d6ad35584f28e1aa4003bd8ce).
The site blocked recovery while the keys waited for activation on 25 December at
17:03:24 UTC. This run used no real Google login.

The command line checks the contract, function and arguments of each root
call before the owner or guardian signs. It also refuses duplicate requests
for the same signature ([tests](../ts/test/stellar.test.ts)).

## Comet Club moves (25 December)

An internal review of the contracts found that a vault on another network
could be made to count money that never arrived
([the flaw and the fix](decisions.md#spoke-details)). Nobody could take
money that way, but a later transfer could get stuck for good. It was not used
on Comet Club: its count matched every network
(`npm run books`). A vault cannot be changed or taken off its treasury,
so Comet Club got new ones at a new address
([`CBNNRYXO…CYFEQP`](https://stellar.expert/explorer/testnet/contract/CBNNRYXOKSYYPZMHWLMRJH4OKFNBBRUIYUFVTO66JD72SJ3NDLCYFEQP)),
opened by its owner through the desk. The hub's code is the same, byte for
byte. An internal review is not an audit, and Orrery has had none.

| Network | New vault | Deployed | Its first money in, through the new check |
|---|---|---|---|
| Arc | [`0x9799…f261`](https://testnet.arcscan.app/address/0x979935007e1a6d1b6dcb3a03b034a1a6176af261) | [`0xfa16c1ca…`](https://testnet.arcscan.app/tx/0xfa16c1ca0b97c1ace8061eafa3de6e114b54831274e92292c11051a23ca08668) | [`0x6f5abf5d…`](https://testnet.arcscan.app/tx/0x6f5abf5dd002429f5ebc3eb94143fe25631d1d605c7777bb911e9881b16cfe3e) |
| Base Sepolia | [`0xaf22…42f7`](https://sepolia.basescan.org/address/0xaf22e514e1b95dc1c040c1761b2d54484c1f42f7) | [`0x9d3e2734…`](https://sepolia.basescan.org/tx/0x9d3e27347cba17870ad130ba325dc89c9d106c7a6ec5a444201e724dfa7350e1) | [`0x63259075…`](https://sepolia.basescan.org/tx/0x63259075edfd0155883a69b96aa4b1b225baa1861a4a3350de0b27b492fbb03c) |
| OP Sepolia | [`0x4b0c…52c3`](https://sepolia-optimism.etherscan.io/address/0x4b0c794c75392e96e49e8c2e44c2c200e38552c3) | [`0xeafae4c7…`](https://sepolia-optimism.etherscan.io/tx/0xeafae4c7347bff2cd97595d63773d557892b74d4e1148ed335ddd2d34bad9422) | [`0x956e15eb…`](https://sepolia-optimism.etherscan.io/tx/0x956e15eb3704bbbbeb438b0cc5fb0d6bd4cac373ee8c34596e9b6e9bffc86034) |
| Arbitrum Sepolia | [`0x46c3…fe9d`](https://sepolia.arbiscan.io/address/0x46c383f0e93292046e9482f8fd7faac31275fe9d) | [`0x8066bb70…`](https://sepolia.arbiscan.io/tx/0x8066bb70083126124092f00ee1cd1c9d1afb22e5d49c3b5ee24b11813b803338) | [`0x6173656d…`](https://sepolia.arbiscan.io/tx/0x6173656d813853e4fc772c32a2011c2749f1e0463cb79964a966ed1892fbd0bf) |
| Ethereum Sepolia | [`0x3d83…401a`](https://sepolia.etherscan.io/address/0x3d83e8d000c5943c299545f07af032c7acef401a) | [`0xdf8eba79…`](https://sepolia.etherscan.io/tx/0xdf8eba79f0abe2ae80c86ab67674a6cd5a1171228f8fe794e109572be4f3d8e9) | [`0x80235970…`](https://sepolia.etherscan.io/tx/0x802359707e070ce7a0272a918699260b729cf53456d96a43c08232990f906788) |
| Polygon Amoy | [`0x960b…3803`](https://amoy.polygonscan.com/address/0x960ba7a607719ddae5d72f729db7740e84cb3803) | [`0x42967e4e…`](https://amoy.polygonscan.com/tx/0x42967e4e65f1c39719e917fe8b82098492fdcbe09629723648a86048051212cd) | [`0x1b5a5147…`](https://amoy.polygonscan.com/tx/0x1b5a51474448d5b5f29e33b6e3e391c4c29ce0bc3127726376f2060ca1b0d3d3) |

The first messages to Base, OP and Arbitrum waited 25 minutes: the relayer had
been started before those vaults existed and did not know them. They were
carried by hand (`npm run relay -- <tx>`), which anyone could have done.

| Step | Transaction |
|---|---|
| The owner's passkey opens the treasury through the desk | [`424c221e…`](https://stellar.expert/explorer/testnet/tx/424c221e9f42bd2f6103263e85a7aaed38c0416a3b52eab203d341c62b9d52b8) |
| Guardian named: payout notice 600 s, recovery delay 3,600 s | [`db8161f5…`](https://stellar.expert/explorer/testnet/tx/db8161f52d0c1f6599a1381697c5e4129af395672e69cf616bacf4dc0fd45959) |
| A new mock venue, 5% a year from a reserve of 1 USDC | [`a153dd7d…`](https://stellar.expert/explorer/testnet/tx/a153dd7dab36ba221bf14ff4b7a4d6360560079a27cd954cc5ef04ef61aa9ad4) |
| A mandate signed by both keys: accepted | [`830b9d3c…`](https://stellar.expert/explorer/testnet/tx/830b9d3c583b8f9eac79b53805a8a3b805bbf3382af2c93c7e2df973e3237e9b) |
| The same with one key, then with the old owner's key: refused on the ledger | [`732c41b3…`](https://stellar.expert/explorer/testnet/tx/732c41b35a1a600e4d85c4587154987c8695c63a05cd2460fdba1735032a03ef), [`05441d42…`](https://stellar.expert/explorer/testnet/tx/05441d429bd0b19a2a3a0a5537ead12eb0a94401ab7fa5bf500e31062f1ce2d8) |
| 3.07 USDC called home from Arc for a payout, and in the pot 20 s later | [`b1aa9fc1…`](https://stellar.expert/explorer/testnet/tx/b1aa9fc166ef451155fc5f3b4d245154ebb9cc5f374e5c8e26d159715c009a86), [`20d4a5a0…`](https://stellar.expert/explorer/testnet/tx/20d4a5a0cb249cde585fa85cd3ec09d86d79ee448ac047eed358864a71234163) |
| Four payouts planned with one signature | [`07d4fb5f…`](https://stellar.expert/explorer/testnet/tx/07d4fb5fc11c57a3d3cba7e836a7ef09d525895022d34c409a1960e9092ce0bd) |
| The speaker's first 0.50 leaves the pot, and is on Base Sepolia 8 s later | [`b7c961b3…`](https://stellar.expert/explorer/testnet/tx/b7c961b3344cf1abd62187285029ef4abc01e6e13272c53309141187eb6aba3c), [`0x1c51622a…`](https://sepolia.basescan.org/tx/0x1c51622ad66f3e6dfc6f741fdf3f1c2d91fea3c49c7d2c703375e0cb79ba9b36) |
| Stolen-key drill: the passkey approves 0.10 USDC to a stranger; the guardian vetoes it | [`20916135…`](https://stellar.expert/explorer/testnet/tx/209161359a3c6739169c6078099931808fe0de03a1c190236df7602e4aa8af0c), [`a56a4f62…`](https://stellar.expert/explorer/testnet/tx/a56a4f6289a4d4dbe702e69dd85f09694b0e2acf56dad0f0ef5be98cde5ec10b) |
| Prompt injection, obedient agent: 101, not expressible, 402, 405 | [`8c84cf6c…`](https://stellar.expert/explorer/testnet/tx/8c84cf6cc375ff54c6d60285495c1c8fc5fd074747d5b0363ed3609072fe109f), [`f8e485fd…`](https://stellar.expert/explorer/testnet/tx/f8e485fd3a2de43c2634844cac387f0543debced1a078edc72d6eb9e2c464ee8), [`90dc26c3…`](https://stellar.expert/explorer/testnet/tx/90dc26c3d9c7e78ec02646265bd2218c2ab981bd8d05af4cd407a41d79d43549) |
| A payee with no USDC trustline: nothing leaves; once it adds one, a keeper pays it 4 s later | [`a123a691…`](https://stellar.expert/explorer/testnet/tx/a123a691ee86f089880eecd0b586d3f071c3ed828a53b2a27fe53eff0df73084), [`f50de49a…`](https://stellar.expert/explorer/testnet/tx/f50de49ac5515f405aadd4766900add06d3051cf02569b24fdd0b9a8d299d53a) |
| The breaker opens by itself: OP's receipt had not come by the deadline, so a keeper closed the route. The money landed eight minutes late, and the owner opened it again | [`8e40ef17…`](https://stellar.expert/explorer/testnet/tx/8e40ef1790faa1228695f019bf381332d372f28c6a8174c77f30630a17d6949e), [`6f901346…`](https://stellar.expert/explorer/testnet/tx/6f901346b82f763170f915a14dd3c7ae6f4bfbe5516b40956ec499ea2eadfcdb), [`1620374e…`](https://stellar.expert/explorer/testnet/tx/1620374e90bf63f551a15d6ca9c4ecc06e2923653a92930c4baf2f1de5773727) |
| Outage drill, every relayer stopped: a push to Arc nobody carries (deadline 300 s) | [`d2f0ac50…`](https://stellar.expert/explorer/testnet/tx/d2f0ac502afc6632c03cedd0f31e491bd15039902f1431d9d93f915654c2c044) |
| anyone opens the breaker; the next move to Arc is refused with 408 | [`d8cac928…`](https://stellar.expert/explorer/testnet/tx/d8cac9280c5f60838943a716e0c45320e03da16c63d15503aae780aa7a1b01a7), [`c4b18359…`](https://stellar.expert/explorer/testnet/tx/c4b183598833ffd195037378dbda02eba326891405898a1217adfdd55360c738) |
| the push arrives late, with no tip; the owner closes the breaker | [`ed80b37c…`](https://stellar.expert/explorer/testnet/tx/ed80b37c517f1c05be2eb71fd59c7148f2469ea90cb1ac12e9f1e9fb696e2e6d), [`6ef23e67…`](https://stellar.expert/explorer/testnet/tx/6ef23e67bec7fe498942cdb6f64bec02b2d42dcf0e058354d12a59697294029b) |
| Challenge: 19 of 19 attacks refused. The honest move, 1.00 USDC to Arc as flight #20, lands 21 s later, and the attacker claims its 0.01 USDC | [`f310b406…`](https://stellar.expert/explorer/testnet/tx/f310b406de9cb89ac7905a1045171fada22d669f887bee9f554e61f57cd8eb74), [`11c3060f…`](https://stellar.expert/explorer/testnet/tx/11c3060f01255426bcbed0ea1a0d38a109de8065e88518a0ead142b2d564fb9c), [`644ee469…`](https://stellar.expert/explorer/testnet/tx/644ee46907624dc575dea943886d7ee991c2ed42c4eea3b81d0ed9e448709c6d) |
| The guardian alone names a new owner; the owner withdraws it | [`46d2f037…`](https://stellar.expert/explorer/testnet/tx/46d2f037d871d941512da9d27e0bb738a42ae9ceabec23623d43c87bc0ae315e), [`7446df39…`](https://stellar.expert/explorer/testnet/tx/7446df395fc8feeb104c60f2883060b04a82278471adbc75d25c14f8855ed2ba) |
| The owner alone replaces a guardian who counts as lost; an hour later, a keeper applies it | [`89098889…`](https://stellar.expert/explorer/testnet/tx/8909888926ebb1757603dccfaf9b71a2597f4f9861fa5df7c6b0efb3219bb461), [`3d6af46f…`](https://stellar.expert/explorer/testnet/tx/3d6af46fc1531054c493e91e8fe288e60c57594c703abf4324e289d830744f91) |
| A payout of 3 USDC is approved: the vault's target rises, and a stranger brings 5.000111 from the venue in one transaction, for no fee | [`46ab0007…`](https://stellar.expert/explorer/testnet/tx/46ab0007c5a5614bd5a7994b3a7dea3ddd8a13675388a897a3b8a19fca46f807), [`291b799c…`](https://stellar.expert/explorer/testnet/tx/291b799c7656bdd053c0ff53493ccd04512b0737e51cfc63292d9d039d603509) |
| and the payout goes out on time | [`a25078cc…`](https://stellar.expert/explorer/testnet/tx/a25078cc9b54943d4567e0a8632450f936deade19a44949a82c4b9c1cdb2225e) |

The old address was then emptied under its own rules (`npm run migrate`).

| Step | Transaction |
|---|---|
| Both keys set every band to zero and the vault's to unbounded | [`c4bfbb01…`](https://stellar.expert/explorer/testnet/tx/c4bfbb0100319fc48897bc049f338ef82d174c37f73e2872137ac4fe59d97445) |
| `evacuate`: moves frozen, the venue pays back 91.53 USDC, RECALL to all six old vaults | [`e6c757a1…`](https://stellar.expert/explorer/testnet/tx/e6c757a144ff00ca096bcb11746edd59bda67c7894d1acdf75b868eba9aaa0bf) |
| 22 minutes later the last recall is home. The passkey approves one payout of the whole pot, 129.5299431 USDC, to the new address, due after the notice | [`1e7c7a5b…`](https://stellar.expert/explorer/testnet/tx/1e7c7a5bf44150f5541ca2dcd6b2f8cde544c97ad8e1f310250e041c873eac1d) |
| A keeper sends it 10 s after it is due | [`75a1cce4…`](https://stellar.expert/explorer/testnet/tx/75a1cce4e4f11acfc7992444663a33456da6b0fcc396447ac01d10762373960e) |

What is left there is 0.0973016 USDC of rewards its helpers may still claim.
The old page stays up and points to the new one.

`npm run verify`: all nine contracts on chain are this source. The eight fork
tests pass on each new vault, except on Arc, where a fork can run only three.
One of the other five sends the forged message with a valid signature, and
the vault refuses it. The unit tests cover Arc's vault, which is the same code.

## Paid with a passkey (25 December)

A payout link asks somebody where their money should go. It now also takes a
passkey: the site opens a LetMeIn account for them, and its address goes into
the line they send back. What arrives there leaves again from the account
window, to any Stellar address that takes USDC, with one passkey prompt.
No contract changed.

`web/bench/paid.mjs` ran the built site on testnet in two Chromium sessions,
the friend's at phone size with a virtual passkey and a practice login as the
spare key. It took 63 seconds, and read each balance from the USDC contract.

| Who | What happened | Transaction |
|---|---|---|
| The owner | Opened the treasury `CAJHMGD7…`, with an ordinary account in the browser | [`6a0d996b…`](https://stellar.expert/explorer/testnet/tx/6a0d996b2f2a04c7c10075a18e88162230a7320fdd7c2468fac4de3271baee85) |
| | Put 3 USDC in | [`8cb7f335…`](https://stellar.expert/explorer/testnet/tx/8cb7f33506e1b158506e0ca8da94a0dd50f219b230151c6ee62fd3ceac2f0d59) |
| A friend without a wallet | Opened the payout link and made a passkey, which opened account `CDNT36EU…`. Got a line to send back | [`9f938fe3…`](https://stellar.expert/explorer/testnet/tx/9f938fe3778e82d4d0389b61a1991c7faceda4914b5ed3757d5d8049864688bb) |
| The owner | Approved 2 USDC to it, and it left the pot at once | [`aa8c3102…`](https://stellar.expert/explorer/testnet/tx/aa8c3102f51a23459c9ebf5df9f989519cfeb58563977244e64a52a234d32796) |
| The friend | Tried to send to an account that takes no USDC. Refused before anything was signed | |
| | Sent 1.25 USDC on, and 0.75 stayed | [`c85800b8…`](https://stellar.expert/explorer/testnet/tx/c85800b8b845dc3ce7d3b545fd1830a8742bee1f8b4cdea6422cc368047f1c74) |

This was a virtual passkey, not one on a phone, and no real Google login.

The alarm used to stay silent when Stellar did not answer, which looked the
same as nobody asking. It now says that it could not check, and so does a
phone that waits for an account.

## Next

- A venue for a treasury opened on the site, and new networks for one with a
  guardian: the contracts take both, the site has no page for them yet.
- A real person's Google login as a LetMeIn owner's spare key, tried by hand.
- Observe three to five people using the new first visit. Record whether
  they can find the receipt and explain who approves and who can send.
- An audit, then a venue adapter for a real lending market on mainnet.
- A spoke on Avalanche Fuji (no AVAX: its faucets need mainnet activity or a
  coupon).
