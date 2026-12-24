import { type Network, type Realm } from "./network.ts";
import { type Approve, type Stellar } from "./stellar.ts";
/** Rule numbers of an account that the directory opened. */
export declare const PASSKEY_RULE = 0;
export declare const RECOVERY_RULE = 1;
export declare const DAILY_LIMIT_RULE = 2;
/** A day, in ledgers. */
export declare const DAY = 17280;
/** An account with a spare key. */
export interface Account {
    realm: "google" | "practice";
    account: string;
    guardian: string;
    /** The hashed Google account that is the spare key. */
    identity: Uint8Array;
    /** Ledgers between asking for the account and getting it. */
    wait: number;
    /** The numbers of its two rules for the spare key, if the directory didn't open it. */
    rules?: {
        recovery: number;
        dailyLimit: number;
    };
}
/** An account that the directory opened, and finds by name. */
export interface Home extends Account {
    name: string;
}
/** What the spare key is, and what it may do. */
export interface SpareKey {
    realm: Account["realm"];
    /** Whose Google account it is, from `identityOf`. */
    identity: Uint8Array;
    /** What it may spend in a day. */
    dailyLimit: bigint;
    /** Ledgers between asking for the account and getting it. Nobody notices a thief in a minute, so use days. */
    wait: number;
}
/** A phone's passkey: its public key, and a way to sign with it. */
export interface Phone {
    key: Uint8Array;
    sign(digest: Uint8Array): Promise<Uint8Array>;
}
/** Turns the hash of one action into a Google login token for it. */
export type Login = (action: Uint8Array) => Promise<string>;
/** A rule that lets a phone do everything. */
export interface PhoneRule {
    id: number;
    key: Uint8Array;
}
export interface Rules {
    phones: PhoneRule[];
    /** Rules that LetMeIn didn't make, or not like this. Whoever did has held one of the account's phones. */
    strange: number[];
}
/** A phone's request for an account. It can finish from ledger `readyAt` until ledger `expiresAt`. */
export interface Asked {
    epoch: number;
    readyAt: number;
    expiresAt: number;
}
/** What a phone remembers of its own request, to find out later what became of it. */
export interface Claim {
    epoch: number;
    /** The newest phone rule when it asked. */
    newest: number;
}
/** What became of a phone's request, as of `ledger`. */
export type Progress = {
    ledger: number;
} & ({
    state: "waiting" | "ready";
    readyAt: number;
}
/** It is over, and this phone is in. `rule` is its rule. */
 | {
    state: "in";
    rule: number;
} | {
    state: Dead;
});
/**
 * How a request ends without letting its phone in. "refused": the owner said no. "overtaken": another phone got in,
 * which ends every other request. "withdrawn": somebody with the spare key took it back. "late": its time ran out.
 */
export type Dead = "refused" | "overtaken" | "withdrawn" | "late";
export interface Requests {
    waiting: Asked[];
    /** The ledger to look from next time. */
    next: number;
    /** The ledger this answer is about. */
    ledger: number;
}
/** Something that happened to an account, as the network recorded it. */
export type Happening = {
    ledger: number;
    at: string;
    tx: string;
    id: string;
} & ({
    kind: "opened";
}
/** `google` says a Google login approved it, under the daily limit, rather than a phone. */
 | {
    kind: "paid";
    to: string;
    amount: bigint;
    google: boolean;
} | {
    kind: "got";
    from: string;
    amount: bigint;
}
/** A phone asked for the account with a Google login. It gets in at `readyAt` unless the owner says no. */
 | {
    kind: "asked";
    epoch: number;
    readyAt: number;
} | {
    kind: "said-no";
    epoch: number;
} | {
    kind: "phone-added";
    rule: number;
} | {
    kind: "phone-removed";
    rule: number;
});
/** Whether the directory would take this name: 3 to 20 letters and digits, with single dashes between them. */
export declare const isName: (text: string) => boolean;
export declare class LetMeIn {
    #private;
    stellar: Stellar;
    network: Network;
    constructor(stellar: Stellar, network: Network);
    /**
     * Opens an account. The phone signs the name and everything about the spare key, so nobody can take the name with
     * this passkey and a spare key of their own.
     */
    open(name: string, phone: Phone, spareKey: SpareKey): Promise<{
        hash: string;
        home: Home;
    }>;
    /**
     * Makes the two contracts an app needs for a Google client ID of its own: a verifier that takes only logins made for
     * that app, and an empty directory of accounts. They use the same code, the same rules and the same copy of Google's
     * keys as ours, and nobody has power over them. Do it once, keep the answer, and use it as the network's `google`.
     */
    newRealm(clientId: string, { shortestWait, highestLimit }?: Pick<Realm, "shortestWait" | "highestLimit">): Promise<Realm>;
    find(realm: Home["realm"], name: string): Promise<Home | undefined>;
    /**
     * Every account with this name: the real one first, then the practice one. Each realm has names of its own, and
     * anyone can sign in as the owner of a practice account. So this is for finding your own, never for paying someone.
     */
    findAll(name: string): Promise<Home[]>;
    /**
     * Gives a spare key to an account that LetMeIn didn't open: any account built on OpenZeppelin's, such as those of
     * Stellar's Smart Account Kit. The keys it has stay as they are. `approve` is from a key that may change the account.
     * It is asked twice, once for each rule.
     */
    addSpareKey(account: string, approve: Approve, spareKey: SpareKey): Promise<Account>;
    /** Reads an account's spare key from the network. So a new phone needs only the account's address, and no backup. */
    spareKeyOf(account: string): Promise<Account | undefined>;
    /**
     * The ledger in which the directory wrote the account down, which is when it was opened. The directory never writes
     * that entry again, and keeping it alive doesn't count as writing.
     */
    openedAt(home: Home): Promise<number | undefined>;
    realm(home: Account): Realm;
    /** Whether the registry has Google's key with this name, and it is in use. */
    knowsKey(realm: Home["realm"], kid: string): Promise<boolean>;
    balance(of: string): Promise<bigint>;
    /** Pays `value` of the token to another address. */
    pay(home: Account, to: string, value: bigint, approve: Approve): Promise<{
        hash: string;
        value: any;
    }>;
    /** The same as `pay`, but only asks the contracts what they would say. Resolves if they would allow it. */
    tryToPay(home: Account, to: string, value: bigint, approve: Approve): Promise<any>;
    /** What a Google login may still spend, and the limit itself. The day is a rolling one. */
    allowance(home: Account): Promise<{
        left: bigint;
        limit: bigint;
    }>;
    /** Approves as the account, with a phone. */
    withPhone(home: Pick<Account, "account">, rule: number, phone: Phone): Approve;
    /** Approves as the account, with a Google login. */
    withGoogle(home: Account, login: Login): Approve;
    /**
     * Asks for the account on a new phone. The wait starts now, and the owner can stop it. There is no transaction if this
     * phone had asked already, and only forgot.
     */
    askForAccount(home: Account, phone: Uint8Array, login: Login): Promise<Claim & {
        hash?: string;
    }>;
    /**
     * The first ledger in which a phone can ask for the account. After a request was cancelled or finished there is a
     * pause: the guardian refuses with error 3, so a thief can't ask again and again until the owner misses one.
     */
    asksFrom(home: Account): Promise<{
        readyAt: number;
        ledger: number;
    }>;
    /** Goes up by one when a recovery is cancelled or finished. Every request made before that is void. */
    epoch(home: Account): Promise<number>;
    /** What became of the request that `phone` made. */
    progress(home: Account, phone: Uint8Array, { epoch, newest }: Claim): Promise<Progress>;
    /**
     * Requests by any phone that the owner can still stop. Pass the last answer to look only at what is new since then.
     * The network remembers events for about a week, so an account's owner should look more often than that.
     */
    requests(home: Account, before?: Requests): Promise<Requests>;
    /**
     * What happened to an account from ledger `start` up to, but not including, `end`: payments in and out, which of them
     * a Google login approved, phones asking, the owner saying no, phones added and removed. Oldest first.
     *
     * The native token is busy, so a node may refuse to look at many ledgers at once. Then this looks at halves, down to
     * a few hundred ledgers. `missed` counts the ledgers it couldn't look at.
     */
    history(home: Account, start: number, end: number): Promise<{
        happened: Happening[];
        missed: number;
    }>;
    /** After the wait: lets the new phone in. Nobody signs, because the policy already holds the approval. */
    finish(home: Account, phone: Uint8Array): Promise<{
        hash: string;
        rule: number;
    }>;
    /** The same as `finish`, but only asks the contracts what they would say. */
    tryToFinish(home: Account, phone: Uint8Array): Promise<any>;
    /** The owner's phone stops every request that is waiting. */
    cancel(home: Account, approve: Approve): Promise<{
        hash: string;
        value: any;
    }>;
    /** Everything that can use the account, apart from its spare key. It fails rather than leave something out. */
    rules(home: Account): Promise<Rules>;
    /** Takes a phone, or a strange rule, out of the account. */
    removeRule(home: Account, rule: number, approve: Approve): Promise<{
        hash: string;
        value: any;
    }>;
}
