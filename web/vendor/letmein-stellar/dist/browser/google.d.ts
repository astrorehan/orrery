import type { Login } from "../account.ts";
export interface GoogleSettings {
    /** Your app's client ID at Google. The accounts' verifier has to be for the same one. */
    clientId: string;
    /** Where Google sends the window back to: a page that calls `returnFromGoogle`. The front page, if you don't say. */
    returnTo?: string;
    /** Stops waiting. Nobody tells a page that the person closed Google's window. */
    signal?: AbortSignal;
}
/**
 * Call this first on the page Google sends people back to. In the window that comes back from Google it passes the login
 * to the page that asked, closes the window and returns true. Anywhere else it returns false, and does nothing.
 *
 * The login is in the part of the address after `#`, which browsers never send to a server.
 */
export declare function returnFromGoogle(): boolean;
/**
 * Opens Google's sign-in in a small window, and returns the login token. Call it from a click, or the browser will block
 * the window. Google learns nothing about the action: the `nonce` is a hash.
 */
export declare function signInWithGoogle(nonce: string, { clientId, returnTo, signal }: GoogleSettings): Promise<string>;
/** Google's number for whoever signs in. With it, `identityOf` makes the spare key. This login approves nothing. */
export declare const googleAccount: (settings: GoogleSettings) => Promise<string>;
/**
 * Approves an action with a Google login. LetMeIn calls it after a few questions to the network, and by then the browser
 * may have forgotten the click. So wait for one more before you call it: show what the login approves, and a button.
 */
export declare const googleLogin: (settings: GoogleSettings) => Login;
