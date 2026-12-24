import type { Home, LetMeIn, Phone } from "../account.ts";
/** This phone's key. It is safe to keep in the browser's storage, except for a practice one. */
export interface Passkey {
    id: string;
    /** The public key. */
    key: Uint8Array;
    /** The domain it belongs to, if that isn't simply the page's own. */
    domain?: string;
    /** Only a practice passkey has this: the key itself. */
    secret?: JsonWebKey;
}
export interface PasskeySettings {
    /** What the passkey prompt calls your app. */
    app: string;
    /** What password managers call the passkey. The account's name, if you don't say. */
    label?: string;
    /** The domain the passkey will belong to: the page's own, if you don't say, or the one above it. */
    domain?: string;
}
/** This browser has no passkeys at all. */
export declare class NoPasskeys extends Error {
    constructor();
}
/**
 * Whether the browser can make a passkey by itself, or with a phone nearby. If not, a password manager may still do it,
 * so nobody should be kept from trying.
 */
export declare function hasPasskeys(): Promise<boolean>;
/**
 * Makes a passkey on this phone, for the account with this name and spare key. The passkey remembers both: the name, so
 * the phone can find the account by itself, and the spare key, because somebody else could open an account with that
 * name and with this passkey, but with their own Google login.
 *
 * A passkey works only on the domain it was made on. An account that is used on two sites needs one for each.
 */
export declare function createPasskey(name: string, identity: Uint8Array, settings: PasskeySettings): Promise<Passkey>;
/**
 * A key for trying things out in a browser without passkeys. It signs without asking anyone, and whoever can read this
 * browser's storage has it, so it is only for play money.
 */
export declare function practicePasskey(): Promise<Passkey>;
/** The phone that signs with this passkey. Every signature asks the person for their face, finger or PIN. */
export declare const phoneWith: ({ id, key, domain, secret }: Passkey) => Phone;
/** An account, and this phone's way into it. */
export interface SignedIn {
    home: Home;
    passkey: Passkey;
    /** The account's rule for this phone, for `withPhone`. */
    rule: number;
}
/**
 * Lets someone pick a passkey they have, because a password manager brought it along, and finds the account it opens.
 * An account that has this passkey, but somebody else's spare key, is a trap, so it is refused.
 */
export declare function signIn(app: LetMeIn, domain?: string): Promise<SignedIn>;
