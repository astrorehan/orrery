/**
 * Keys that don't fit, for anyone who wants to try to break in: what each is called, and what it has and hasn't. What
 * they do is in attacks.ts. This file loads nothing, so a page can list them without the Stellar SDK.
 */
export declare const FAKES: {
    readonly forged: {
        readonly name: "Forge the owner's login";
        readonly story: "Everything is right except the signature.";
    };
    readonly unsigned: {
        readonly name: "Send one nobody signed";
        readonly story: "It says it needs no signature.";
    };
    readonly "own-key": {
        readonly name: "Bring my own key";
        readonly story: "It carries the key to check it with.";
    };
    readonly "strange-key": {
        readonly name: "Invent a Google key";
        readonly story: "It names a key Google never had.";
    };
    readonly passkey: {
        readonly name: "Use my passkey";
        readonly story: "A real passkey, from a phone the owner never added.";
    };
    readonly "skip-the-wait": {
        readonly name: "Skip the wait";
        readonly story: "It asks to be let in as if the wait were over.";
    };
    readonly "my-login": {
        readonly name: "Use my real Google login";
        readonly story: "Google signed it. For you, not for the owner.";
    };
};
export type Fake = keyof typeof FAKES;
