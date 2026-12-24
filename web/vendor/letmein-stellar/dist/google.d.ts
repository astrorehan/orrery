import { PRACTICE_KEY } from "./practice-key.ts";
/** The hash an account knows a person by. The same as the verifier's `identity`, computed here so `sub` stays here. */
export declare function identityOf(clientId: string, sub: string): Uint8Array<ArrayBufferLike>;
/**
 * The practice Google signs in anyone as anyone, because its private key is right here for everybody to use. It exists
 * so that people can try LetMeIn without making their Google account ID public. Accounts opened with it are toys.
 */
export { PRACTICE_KEY };
export declare const PRACTICE_KID = "practice-everyone-has-this-key";
export declare const PRACTICE_CLIENT_ID = "letmein-practice";
/** A login token signed with any key. Attacks use it too, to show that forged tokens don't work. */
export declare function signToken(key: JsonWebKey, header: object, content: object): Promise<string>;
export declare function tokenContent(clientId: string, sub: string, action: Uint8Array): {
    nonce: string;
    iat: number;
    exp: number;
    iss: string;
    azp: string;
    aud: string;
    sub: string;
};
export declare const practiceLogin: (sub: string, action: Uint8Array) => Promise<string>;
