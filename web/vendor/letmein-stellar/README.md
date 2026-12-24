# letmein-stellar

Stellar accounts that open with a passkey, and have a Google login as their spare key. The contract checks Google's
signature itself, so your app needs no server for it, and neither do we.

- **Every day, the phone.** Its passkey does everything.
- **Phone gone: a Google login on any other one.** It may spend a small sum a day right away, and ask for the whole
  account. The new phone gets in after a wait.
- **Google login stolen: little to take.** During the wait the owner's phone can say no.

It works in browsers and in Node 22.12 or newer, and draws nothing, so it fits any UI framework.

> **Testnet only.** Nobody has audited the contracts or this package. Don't put real money in it.

## Install

```sh
npm install letmein-stellar @stellar/stellar-sdk
```

If npm doesn't know it yet, pack it yourself and install the file:

```sh
git clone https://github.com/astrorehan/letmein && cd letmein && npm ci && npm pack -w client
npm install ./path/to/letmein-stellar-0.1.0.tgz @stellar/stellar-sdk      # in your project
```

Or look at it working first. The [example](../examples/first-account) is one page without a framework, about 200 lines:

```sh
npm ci && npm run example      # in the letmein folder
```

## An account in your app

```ts
import { Keypair } from "@stellar/stellar-sdk";
import { DAY, LetMeIn, Stellar, XLM, identityOf, testnet } from "letmein-stellar";
import { createPasskey, googleAccount, googleLogin, phoneWith } from "letmein-stellar/browser";

const network = { ...testnet, google: myRealm };      // see "Google logins"
const payer = Keypair.random();                       // pays the fees, and has no power over any account
const stellar = new Stellar(network.rpc, network.passphrase, payer);
const letmein = new LetMeIn(stellar, network);
await stellar.fundPayer();                            // play money, on testnet
```

**Open one.** The person signs in with Google once, makes a passkey, and signs the opening with it.

```ts
const google = { clientId: network.google.clientId };
const identity = identityOf(google.clientId, await googleAccount(google));
const passkey = await createPasskey("ada", identity, { app: "Notes" });
const { home } = await letmein.open("ada", phoneWith(passkey), {
  realm: "google",
  identity,
  dailyLimit: 10n * XLM,      // what the Google login may spend in a day
  wait: 3 * DAY,              // how long a new phone waits
});
```

Keep `home`, `passkey` and `rule: 0` in the browser's storage. None of it is secret. `key` and `identity` are bytes, so
turn them into text with `base64url` and back with `fromBase64url`.

**Use it.** `me` approves with the passkey, and every signature asks for a face, a finger or a PIN.

```ts
const me = letmein.withPhone(home, 0, phoneWith(passkey));
await letmein.pay(home, shop, 5n * XLM, me);
await stellar.send(contract, "vote", [address(home.account), u32(7)], me);      // any call to any contract
```

If the contract makes other calls that need the account too, list them, as in
`send(contract, name, args, me, [{ contract, name, args }])`. Only what you write there gets signed. What the Stellar
node suggests is never signed, because it could suggest another payee.

**The phone is gone.** On a new one, the person remembers the name.

```ts
const home = (await letmein.find("google", "ada"))!;
const login = googleLogin(google);
await letmein.pay(home, shop, 5n * XLM, letmein.withGoogle(home, login));      // now, up to the daily limit

const passkey = await createPasskey("ada", home.identity, { app: "Notes" });
const claim = await letmein.askForAccount(home, passkey.key, login);           // the wait starts
const now = await letmein.progress(home, passkey.key, claim);                  // "waiting", "ready", "refused"…
if (now.state === "ready") {
  const { rule } = await letmein.finish(home, passkey.key);                    // the new phone is in
}
```

**The alarm.** Show it wherever the owner's phone is in. This is what makes the wait worth something.

```ts
const { waiting } = await letmein.requests(home);
if (waiting.length) await letmein.cancel(home, me);
```

It looks at what the network remembers, about a week. An owner who opens your app less often needs a message: every
request is an event on chain (`recovery_quorum_reached` of `network.recoveryPolicy`), so your server can watch for it.

**Someone comes back with a passkey** that their password manager brought along:

```ts
import { signIn } from "letmein-stellar/browser";
const { home, passkey, rule } = await signIn(letmein);
```

## A spare key for the accounts you have

Accounts built on OpenZeppelin's `stellar-accounts` 0.8, like those of Stellar's
[Smart Account Kit](https://github.com/stellar/smart-account-kit), can get the spare key without changing anything else:

```ts
const letmein = new LetMeIn(stellar, { ...network, passkeyVerifier });          // the passkey check your accounts use
const owner = letmein.withPhone({ account }, 0, phone);                         // `phone` has the key, and signs 32 bytes
await letmein.addSpareKey(account, owner, { realm: "google", identity, dailyLimit: 10n * XLM, wait: 3 * DAY });

const wallet = (await letmein.spareKeyOf(account))!;                            // later, on a new phone
```

`wallet` then goes wherever `home` goes above. [any-wallet.ts](../scripts/any-wallet.ts) does all of it on testnet.

## Google logins

Google shows people the name of the app they sign in to, and sends them back only to addresses that app registered. So
your app needs a client ID of its own, and two small contracts that belong to it. Nobody has power over them, and they
use our copy of [Google's public keys](../README.md#how-it-works).

1. In [Google's console](https://console.cloud.google.com/auth/clients), make a client of the type "Web application".
   Under "Authorised redirect URIs", add the address of your front page, as in `https://notes.example/`.
2. Make the contracts, once, and keep the answer as `myRealm`:

   ```ts
   const myRealm = await letmein.newRealm("1234-abc.apps.googleusercontent.com");
   ```

3. Google sends people back to your front page in a small window. Before anything else, that page has to run:

   ```ts
   import { returnFromGoogle } from "letmein-stellar/browser";
   if (!returnFromGoogle()) startTheApp();
   ```

`askForAccount` and `pay` ask the network a few things before they call `login`, and by then the browser may have
forgotten the person's click and block Google's window. So wrap `googleLogin`: show a button that says what the login
approves, and open Google when it is pressed.

Using a login on chain writes the person's Google account number on a public ledger, for good. Opening an account
doesn't, and neither does the passkey. Say so before they do it.

**To try it without any of this**, use the practice realm: `realm: "practice"`, `identityOf(PRACTICE_CLIENT_ID, id)` and
`(action) => practiceLogin(id, action)`. Its signing key is public, so anyone can sign in as anyone. The path through
the contracts is the same, and an account may wait as little as a minute.

## Good to know

- **A passkey belongs to a domain.** An account opened on one site can't be used on another with the same passkey. The
  other site can ask for it as a new phone does, if both use the same realm.
- **An account is an address.** Keep `home.account`, and never decide who somebody is by a name. The two realms have
  names of their own, and anyone can take a free one.
- **Before you trust an account someone brings,** look at `(await letmein.rules(home)).strange`. It lists keys that
  LetMeIn didn't add. On an account it opened, it should be empty.
- **Names** are 3 to 20 letters and digits, with single dashes between them. `isName` tells.
- **Which Stellar node you ask matters.** It can't get anything signed that you didn't write, and it can't give a false
  address for a name. But it can keep things from you, such as somebody's request for the account. Use one you trust.
- **When something is refused,** the error is a `Refused`, and `explain(error, network)` says why in words.
- **Fees.** On testnet a payment with the passkey costs about 0.02 XLM, and one with a Google login about 0.05. `payer`
  pays, so in a real app that key belongs on a server or with a service, not in the page.

`letmein-stellar/attacks` and `letmein-stellar/fakes` hold the forged logins that [Break
in](https://useletmein.xyz/#/break-in) throws at an account, to use on yours.

## Licence

[MIT](LICENSE)
