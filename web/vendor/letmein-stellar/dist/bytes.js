/** Texts and bytes. This file loads nothing, so a page can use it without the Stellar SDK. */
export const utf8 = (s) => new TextEncoder().encode(s);
export const concat = (...parts) => {
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.length;
    }
    return all;
};
export const same = (a, b) => !!a && !!b && a.length === b.length && a.every((byte, i) => byte === b[i]);
export const base64url = (b) => btoa(String.fromCharCode(...b))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
export const fromBase64url = (s) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
