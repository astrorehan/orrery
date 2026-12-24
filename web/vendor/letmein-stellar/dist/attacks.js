import { PASSKEY_RULE } from "./account.js";
import { base64url, utf8 } from "./bytes.js";
import { PRACTICE_KEY, signToken, tokenContent } from "./google.js";
import { softwarePhone } from "./passkey.js";
/** The account on testnet that everyone is invited to break into. No real Google account has an ID like its owner's. */
export const VAULT = { name: "vault", owner: "letmein-vault" };
/** Takes everything with a Google login. A real one is stopped with error 10: it is somebody else's. */
export const takeWith = (app, { home, money }, login, code = 10) => ({
    stoppedBy: { contract: app.realm(home).verifier, code },
    go: () => app.tryToPay(home, app.stellar.payer.publicKey(), money, app.withGoogle(home, login)),
});
/** Every way in we know that needs nobody's help. The seventh, a real Google login, has to come from a person. */
export function attacksOn(app, target) {
    const { home, money, owner } = target;
    const claims = (action) => tokenContent(app.realm(home).clientId, owner, action);
    const withLogin = (login, code) => takeWith(app, target, login, code);
    return {
        forged: withLogin(async (action) => {
            return signToken(await freshKey(), { alg: "RS256", kid: await googleKid(), typ: "JWT" }, claims(action));
        }, 4),
        unsigned: withLogin(async (action) => {
            const part = (o) => base64url(utf8(JSON.stringify(o)));
            return `${part({ alg: "none", kid: await googleKid(), typ: "JWT" })}.${part(claims(action))}.AAAA`;
        }, 2),
        "own-key": withLogin(async (action) => {
            const { n, e, kty } = PRACTICE_KEY;
            return signToken(PRACTICE_KEY, { alg: "RS256", kid: await googleKid(), jwk: { n, e, kty } }, claims(action));
        }, 2),
        "strange-key": withLogin(async (action) => {
            return signToken(PRACTICE_KEY, { alg: "RS256", kid: "definitely-google", typ: "JWT" }, claims(action));
        }, 3),
        passkey: {
            stoppedBy: { contract: home.account, code: 3002 },
            go: async () => {
                const mine = app.withPhone(home, PASSKEY_RULE, await softwarePhone());
                return app.tryToPay(home, app.stellar.payer.publicKey(), money, mine);
            },
        },
        "skip-the-wait": {
            stoppedBy: { contract: app.network.recoveryPolicy, code: 3238 },
            because: "This phone never asked, so it never waited.",
            go: async () => app.tryToFinish(home, (await softwarePhone()).key),
        },
    };
}
/** The name of a key Google uses today, so a forgery looks right. */
async function googleKid() {
    const { keys } = await (await fetch("https://www.googleapis.com/oauth2/v3/certs")).json();
    return keys[0].kid;
}
/** A key as good as Google's, except that it isn't Google's. */
async function freshKey() {
    const kind = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256", modulusLength: 2048 };
    const algorithm = { ...kind, publicExponent: new Uint8Array([1, 0, 1]) };
    const pair = await crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]);
    return crypto.subtle.exportKey("jwk", pair.privateKey);
}
