import { base64url, concat, fromBase64url, utf8 } from "../bytes.js";
import { fromDer, passkeySignature, softwarePhone } from "../passkey.js";
const ES256 = -7;
/** This browser has no passkeys at all. */
export class NoPasskeys extends Error {
    constructor() {
        super("This browser has no passkeys.");
    }
}
const bytesOf = (b) => new Uint8Array(b);
const random = (n) => crypto.getRandomValues(new Uint8Array(n));
/** Half of a spare key's hash. A passkey's user ID holds 64 bytes, and this is plenty to tell two people apart. */
const mark = (identity) => base64url(identity.subarray(0, 16));
/**
 * Whether the browser can make a passkey by itself, or with a phone nearby. If not, a password manager may still do it,
 * so nobody should be kept from trying.
 */
export async function hasPasskeys() {
    if (!globalThis.PublicKeyCredential)
        return false;
    const can = await PublicKeyCredential.getClientCapabilities?.();
    if (!can)
        return PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return !!(can.passkeyPlatformAuthenticator || can.hybridTransport);
}
/**
 * Makes a passkey on this phone, for the account with this name and spare key. The passkey remembers both: the name, so
 * the phone can find the account by itself, and the spare key, because somebody else could open an account with that
 * name and with this passkey, but with their own Google login.
 *
 * A passkey works only on the domain it was made on. An account that is used on two sites needs one for each.
 */
export async function createPasskey(name, identity, settings) {
    if (!globalThis.PublicKeyCredential)
        throw new NoPasskeys();
    const { app, label = name, domain } = settings;
    const made = (await navigator.credentials.create({
        publicKey: {
            challenge: random(32),
            rp: { name: app, ...(domain && { id: domain }) },
            // A second passkey with the same ID would replace the first, so every one gets its own.
            user: { id: utf8(`${name}/${random(4).join("")}/${mark(identity)}`), name: label, displayName: label },
            pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
            authenticatorSelection: { residentKey: "required", userVerification: "required" },
        },
    }));
    const spki = made.response.getPublicKey();
    if (!spki)
        throw new Error("This browser can't make the kind of passkey Stellar needs.");
    // The last 65 bytes are the key itself: 4, then x and y.
    return { id: made.id, key: bytesOf(spki).slice(-65), ...(domain && { domain }) };
}
/**
 * A key for trying things out in a browser without passkeys. It signs without asking anyone, and whoever can read this
 * browser's storage has it, so it is only for play money.
 */
export async function practicePasskey() {
    const { key, secret } = await softwarePhone();
    return { id: base64url(random(16)), key, secret };
}
async function assert(challenge, domain, id) {
    if (!globalThis.PublicKeyCredential)
        throw new NoPasskeys();
    const credential = (await navigator.credentials.get({
        publicKey: {
            challenge: challenge,
            userVerification: "required",
            allowCredentials: id ? [{ type: "public-key", id: fromBase64url(id) }] : [],
            ...(domain && { rpId: domain }),
        },
    }));
    const response = credential.response;
    return {
        id: credential.id,
        user: response.userHandle ? new TextDecoder().decode(response.userHandle) : "",
        authenticatorData: bytesOf(response.authenticatorData),
        clientDataJSON: bytesOf(response.clientDataJSON),
        signature: bytesOf(response.signature),
    };
}
/** The phone that signs with this passkey. Every signature asks the person for their face, finger or PIN. */
export const phoneWith = ({ id, key, domain, secret }) => ({
    key,
    sign: async (digest) => secret ? (await softwarePhone(secret)).sign(digest) : passkeySignature(await assert(digest, domain, id)),
});
/** Lets someone pick a passkey they already have. Returns the account's name, and ways to recognise the account. */
async function pick(domain) {
    const proof = await assert(random(32), domain);
    const signed = concat(proof.authenticatorData, bytesOf(await crypto.subtle.digest("SHA-256", proof.clientDataJSON)));
    const signature = fromDer(proof.signature);
    const madeBy = async (key) => {
        const curve = { name: "ECDSA", namedCurve: "P-256" };
        const imported = await crypto.subtle.importKey("raw", key, curve, false, ["verify"]);
        return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, imported, signature, signed);
    };
    const [name, , spare] = proof.user.split("/");
    /** Whether this is the spare key the passkey was made with. Passkeys from before 25 December 2026 don't say. */
    const knows = (identity) => !spare || spare === mark(identity);
    return { id: proof.id, name, madeBy, knows };
}
/**
 * Lets someone pick a passkey they have, because a password manager brought it along, and finds the account it opens.
 * An account that has this passkey, but somebody else's spare key, is a trap, so it is refused.
 */
export async function signIn(app, domain) {
    const { id, name, madeBy, knows } = await pick(domain);
    const homes = name ? await app.findAll(name) : [];
    const mine = homes.filter((home) => knows(home.identity));
    if (homes.length && !mine.length) {
        throw new Error(`Somebody else has the spare key of ${name}. Don't use that account.`);
    }
    for (const home of mine) {
        for (const { id: rule, key } of (await app.rules(home)).phones) {
            if (await madeBy(key))
                return { home, passkey: { id, key, ...(domain && { domain }) }, rule };
        }
    }
    throw new Error("That passkey does not open an account here.");
}
