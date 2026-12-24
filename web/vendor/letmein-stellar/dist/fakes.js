/**
 * Keys that don't fit, for anyone who wants to try to break in: what each is called, and what it has and hasn't. What
 * they do is in attacks.ts. This file loads nothing, so a page can list them without the Stellar SDK.
 */
export const FAKES = {
    forged: { name: "Forge the owner's login", story: "Everything is right except the signature." },
    unsigned: { name: "Send one nobody signed", story: "It says it needs no signature." },
    "own-key": { name: "Bring my own key", story: "It carries the key to check it with." },
    "strange-key": { name: "Invent a Google key", story: "It names a key Google never had." },
    passkey: { name: "Use my passkey", story: "A real passkey, from a phone the owner never added." },
    "skip-the-wait": { name: "Skip the wait", story: "It asks to be let in as if the wait were over." },
    "my-login": { name: "Use my real Google login", story: "Google signed it. For you, not for the owner." },
};
