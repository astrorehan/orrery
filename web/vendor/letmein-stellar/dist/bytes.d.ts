/** Texts and bytes. This file loads nothing, so a page can use it without the Stellar SDK. */
export declare const utf8: (s: string) => Uint8Array<ArrayBuffer>;
export declare const concat: (...parts: Uint8Array[]) => Uint8Array<ArrayBuffer>;
export declare const same: (a?: Uint8Array, b?: Uint8Array) => boolean;
export declare const base64url: (b: Uint8Array) => string;
export declare const fromBase64url: (s: string) => Uint8Array<ArrayBuffer>;
