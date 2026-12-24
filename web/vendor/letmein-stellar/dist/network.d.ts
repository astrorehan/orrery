import { xdr } from "@stellar/stellar-sdk";
/** One lumen, in the units the token contract uses. */
export declare const XLM = 10000000n;
/** The contracts for one Google: the real one, or the practice one whose key everybody has. */
export interface Realm {
    clientId: string;
    directory: string;
    verifier: string;
    keys: string;
    /** The shortest wait an account may have, in ledgers. */
    shortestWait: number;
    /** The most a Google login may ever spend in a day. */
    highestLimit: string;
}
/** The code our contracts are made from, by its hash. Known here, so that no node can slip in code of its own. */
export interface Code {
    account: string;
    guardian: string;
    verifier: string;
    directory: string;
}
/** What `deployments/testnet.json` holds. */
export interface Network {
    rpc: string;
    passphrase: string;
    explorer: string;
    token: string;
    passkeyVerifier: string;
    recoveryPolicy: string;
    limitPolicy: string;
    code: Code;
    google: Realm;
    practice: Realm;
}
export declare const bytes: (b: Uint8Array | string) => xdr.ScValBytes;
export declare const u32: (n: number) => xdr.ScValU32;
export declare const symbol: (s: string) => xdr.ScValSymbol;
export declare const list: (items: xdr.ScVal[]) => xdr.ScValVec;
export declare const address: (a: string) => xdr.ScVal;
export declare const amount: (n: bigint) => xdr.ScVal;
/** A contract struct: a map whose names are in alphabetical order. */
export declare const struct: (fields: Record<string, xdr.ScVal>) => xdr.ScValMap;
