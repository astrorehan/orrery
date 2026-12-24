import { type Home, type LetMeIn, type Login } from "./account.ts";
import type { Fake } from "./fakes.ts";
/** The account on testnet that everyone is invited to break into. No real Google account has an ID like its owner's. */
export declare const VAULT: {
    name: string;
    owner: string;
};
/** An account to break into, and what a thief may know about it. */
export interface Target {
    home: Home;
    /** Everything that is in it. */
    money: bigint;
    /** The Google ID of its owner. */
    owner: string;
}
export interface Attack {
    /** The contract that has to stop it, and the error number we expect from it. */
    stoppedBy: {
        contract: string;
        code: number;
    };
    /** What the refusal means here, where the error number alone leaves it open. */
    because?: string;
    /** Asks the contracts what they would say, and sends nothing. Resolves if they would allow it. */
    go(): Promise<unknown>;
}
/** Takes everything with a Google login. A real one is stopped with error 10: it is somebody else's. */
export declare const takeWith: (app: LetMeIn, { home, money }: Target, login: Login, code?: number) => Attack;
/** Every way in we know that needs nobody's help. The seventh, a real Google login, has to come from a person. */
export declare function attacksOn(app: LetMeIn, target: Target): Record<Exclude<Fake, "my-login">, Attack>;
