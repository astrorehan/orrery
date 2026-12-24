import { hash } from "@stellar/stellar-sdk";
import { base64url, concat, utf8 } from "./bytes.js";
import { nonceFor } from "./login.js";
import { PRACTICE_KEY } from "./practice-key.js";
/** The hash an account knows a person by. The same as the verifier's `identity`, computed here so `sub` stays here. */
export function identityOf(clientId, sub) {
    const parts = [clientId, sub].map(utf8).flatMap((part) => [new Uint8Array([0, 0, 0, part.length]), part]);
    return hash(concat(utf8("letmein/google/v1"), ...parts));
}
/**
 * The practice Google signs in anyone as anyone, because its private key is right here for everybody to use. It exists
 * so that people can try LetMeIn without making their Google account ID public. Accounts opened with it are toys.
 */
export { PRACTICE_KEY };
export const PRACTICE_KID = "practice-everyone-has-this-key";
export const PRACTICE_CLIENT_ID = "letmein-practice";
/** A login token signed with any key. Attacks use it too, to show that forged tokens don't work. */
export async function signToken(key, header, content) {
    const part = (o) => base64url(utf8(JSON.stringify(o)));
    const signed = `${part(header)}.${part(content)}`;
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const imported = await crypto.subtle.importKey("jwk", key, algorithm, false, ["sign"]);
    const signature = await crypto.subtle.sign(algorithm.name, imported, utf8(signed));
    return `${signed}.${base64url(new Uint8Array(signature))}`;
}
export function tokenContent(clientId, sub, action) {
    const now = Math.floor(Date.now() / 1000);
    const content = { iss: "https://accounts.google.com", azp: clientId, aud: clientId, sub };
    return { ...content, nonce: nonceFor(action), iat: now, exp: now + 3600 };
}
export const practiceLogin = (sub, action) => signToken(PRACTICE_KEY, { alg: "RS256", kid: PRACTICE_KID, typ: "JWT" }, tokenContent(PRACTICE_CLIENT_ID, sub, action));
