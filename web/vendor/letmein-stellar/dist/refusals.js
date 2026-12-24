/** What the contracts' error numbers mean, in words. */
const LOGIN = {
    1: "That is not a Google login.",
    2: "Google never signs a login that way.",
    3: "Google has no key with that name.",
    4: "Google did not sign that.",
    5: "That login can be read in more than one way.",
    6: "That login is not from Google.",
    7: "That login was made for another app.",
    8: "That login has expired.",
    9: "That login approves something else.",
    10: "That is a different Google account.",
};
const DIRECTORY = {
    1: "Someone has that name already.",
    2: "A name is 3 to 20 letters, numbers or single hyphens.",
    3: "That wait is too short or too long.",
    4: "That daily limit is too high.",
};
/** Every account has a guardian of its own, so these are known by their numbers. An account's start at 3000. */
const GUARDIAN = { 3: "Somebody asked for this account not long ago. The next request has to wait." };
const TOKEN = {
    10: "There is not enough money in the account.",
    14: "That address is new. It needs at least 1 XLM to start.",
};
const LIMIT = { 3221: "That is more than the daily limit." };
const RECOVERY = {
    3236: "This phone has already asked.",
    3238: "The wait is not over, or the owner said no.",
};
const ACCOUNT = {
    3000: "This phone was locked out.",
    3002: "That key does not belong to this account.",
    3003: "That passkey did not sign this.",
    3006: "That key does not belong to this account.",
    3016: "That key does not belong to this account.",
};
/** The first thing the contracts said no to, in words. Undefined if it is none of the refusals we know. */
export function explain({ failures }, network) {
    for (const { contract, code } of failures) {
        const [by, meanings] = meaningsOf(contract, code, network);
        if (meanings[code])
            return { text: meanings[code], contract, by, code };
    }
}
function meaningsOf(contract, code, network) {
    switch (contract) {
        case network.google.verifier:
        case network.practice.verifier:
            return ["google-verifier", LOGIN];
        case network.google.directory:
        case network.practice.directory:
            return ["the directory", DIRECTORY];
        case network.token:
            return ["the token", TOKEN];
        case network.limitPolicy:
            return ["the daily limit", LIMIT];
        case network.recoveryPolicy:
            return ["the recovery policy", RECOVERY];
        default:
            return code < 3000 ? ["the guardian", GUARDIAN] : ["the account", ACCOUNT];
    }
}
