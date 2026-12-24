import { base64url, fromBase64url } from "./bytes.js";
/** Reads a login token without checking it. The contract does the checking. */
export function readLogin(token) {
    const [header, content] = token.split(".").map((part) => new TextDecoder().decode(fromBase64url(part)));
    return { kid: JSON.parse(header).kid, sub: JSON.parse(content).sub, nonce: JSON.parse(content).nonce };
}
/** What has to be a login's `nonce`, so that it approves this action and nothing else. */
export const nonceFor = (action) => base64url(action);
