import type { Phone } from "./account.ts";
/** What a browser gives back when a passkey signs. */
export interface Assertion {
    authenticatorData: Uint8Array;
    clientDataJSON: Uint8Array;
    /** DER, as WebAuthn returns it. */
    signature: Uint8Array;
}
/** Turns what a passkey returns into what the contract reads. */
export declare const passkeySignature: (made: Assertion) => Uint8Array<ArrayBufferLike>;
/** A signature in DER as 64 bytes: r, then s. */
export declare function fromDer(der: Uint8Array): Uint8Array;
/** A phone that is only a key. Whoever has `secret` has the phone. */
export interface SoftwarePhone extends Phone {
    secret: JsonWebKey;
}
/**
 * Makes a phone that is only a key, or the same one again from its `secret`. It signs the way a browser's passkey does:
 * for scripts, for browsers without passkeys, and for people who try to break in with a passkey of their own.
 */
export declare function softwarePhone(kept?: JsonWebKey): Promise<SoftwarePhone>;
