/** What a Google login token says. */
export interface LoginToken {
    /** Google's number for the account. */
    sub: string;
    nonce: string;
    /** The name of the key Google signed it with. */
    kid: string;
}
/** Reads a login token without checking it. The contract does the checking. */
export declare function readLogin(token: string): LoginToken;
/** What has to be a login's `nonce`, so that it approves this action and nothing else. */
export declare const nonceFor: (action: Uint8Array) => string;
