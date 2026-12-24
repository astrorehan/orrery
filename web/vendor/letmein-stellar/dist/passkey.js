import { hash } from "@stellar/stellar-sdk";
import { base64url, concat, fromBase64url, utf8 } from "./bytes.js";
import { bytes, struct } from "./network.js";
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** Turns what a passkey returns into what the contract reads. */
export const passkeySignature = (made) => forContract({ ...made, signature: fromDer(made.signature) });
const forContract = ({ authenticatorData, clientDataJSON, signature }) => struct({
    authenticator_data: bytes(authenticatorData),
    client_data: bytes(clientDataJSON),
    signature: bytes(withSmallS(signature)),
}).toXdr();
/** A signature in DER as 64 bytes: r, then s. */
export function fromDer(der) {
    const raw = new Uint8Array(64);
    for (let part = 0, at = 2; part < 2; part++) {
        const end = at + 2 + der[at + 1];
        // DER puts a zero in front of a number that would look negative, and leaves out zeros it doesn't need.
        const number = der.subarray(Math.max(at + 2, end - 32), end);
        raw.set(number, 32 * (part + 1) - number.length);
        at = end;
    }
    return raw;
}
/** For every s there is a second one that is just as valid. Stellar accepts only the smaller of the two. */
function withSmallS(raw) {
    const s = BigInt(`0x${Array.from(raw.subarray(32), (b) => b.toString(16).padStart(2, "0")).join("")}`);
    if (s <= P256_ORDER / 2n)
        return raw;
    const small = (P256_ORDER - s).toString(16).padStart(64, "0").match(/../g);
    return concat(raw.subarray(0, 32), Uint8Array.from(small, (byte) => Number.parseInt(byte, 16)));
}
/**
 * Makes a phone that is only a key, or the same one again from its `secret`. It signs the way a browser's passkey does:
 * for scripts, for browsers without passkeys, and for people who try to break in with a passkey of their own.
 */
export async function softwarePhone(kept) {
    const kind = { name: "ECDSA", namedCurve: "P-256" };
    const privateKey = kept
        ? await crypto.subtle.importKey("jwk", kept, kind, true, ["sign"])
        : (await crypto.subtle.generateKey(kind, true, ["sign", "verify"])).privateKey;
    const secret = await crypto.subtle.exportKey("jwk", privateKey);
    return {
        secret,
        key: concat(Uint8Array.of(4), fromBase64url(secret.x), fromBase64url(secret.y)),
        async sign(digest) {
            const content = { type: "webauthn.get", challenge: base64url(digest), origin: "http://localhost" };
            const clientDataJSON = utf8(JSON.stringify(content));
            const authenticatorData = new Uint8Array(37);
            authenticatorData[32] = 0x05; // the person is there, and the phone checked it is them
            const signed = concat(authenticatorData, hash(clientDataJSON));
            const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, signed);
            return forContract({ authenticatorData, clientDataJSON, signature: new Uint8Array(signature) });
        },
    };
}
