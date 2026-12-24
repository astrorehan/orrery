import { nonceFor, readLogin } from "../login.js";
const CHANNEL = "letmein/google";
/**
 * Call this first on the page Google sends people back to. In the window that comes back from Google it passes the login
 * to the page that asked, closes the window and returns true. Anywhere else it returns false, and does nothing.
 *
 * The login is in the part of the address after `#`, which browsers never send to a server.
 */
export function returnFromGoogle() {
    const answer = new URLSearchParams(location.hash.slice(1));
    const state = answer.get("state");
    if (!state || !(answer.has("id_token") || answer.has("error")))
        return false;
    history.replaceState(null, "", location.pathname);
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({
        state,
        token: answer.get("id_token") ?? undefined,
        error: answer.get("error") ?? undefined,
    });
    channel.close();
    window.close();
    return true;
}
/**
 * Opens Google's sign-in in a small window, and returns the login token. Call it from a click, or the browser will block
 * the window. Google learns nothing about the action: the `nonce` is a hash.
 */
export function signInWithGoogle(nonce, { clientId, returnTo, signal }) {
    if (signal?.aborted)
        return Promise.reject(signal.reason);
    const state = crypto.randomUUID();
    const query = new URLSearchParams({
        client_id: clientId,
        redirect_uri: returnTo ?? `${location.origin}/`,
        response_type: "id_token",
        // Nothing but the account's ID. No name, no email address.
        scope: "openid",
        prompt: "select_account",
        nonce,
        state,
    });
    const url = `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
    const opened = window.open(url, "letmein-google", "popup,width=480,height=680");
    if (!opened)
        return Promise.reject(new Error("The browser blocked Google's window. Allow pop-ups and try again."));
    return new Promise((resolve, reject) => {
        const channel = new BroadcastChannel(CHANNEL);
        const stop = () => {
            channel.close();
            reject(signal?.reason);
        };
        signal?.addEventListener("abort", stop, { once: true });
        channel.onmessage = ({ data }) => {
            if (data.state !== state)
                return;
            signal?.removeEventListener("abort", stop);
            channel.close();
            if (!data.token)
                return reject(new Error("Google did not sign you in."));
            if (nonceIn(data.token) !== nonce)
                return reject(new Error("Google answered a different request."));
            resolve(data.token);
        };
    });
}
/** The nonce in a login. Undefined if it isn't one: a page that only waits must hear about that too. */
function nonceIn(token) {
    try {
        return readLogin(token).nonce;
    }
    catch {
        return undefined;
    }
}
/** Google's number for whoever signs in. With it, `identityOf` makes the spare key. This login approves nothing. */
export const googleAccount = async (settings) => readLogin(await signInWithGoogle(nonceFor(crypto.getRandomValues(new Uint8Array(32))), settings)).sub;
/**
 * Approves an action with a Google login. LetMeIn calls it after a few questions to the network, and by then the browser
 * may have forgotten the click. So wait for one more before you call it: show what the login approves, and a button.
 */
export const googleLogin = (settings) => (action) => signInWithGoogle(nonceFor(action), settings);
