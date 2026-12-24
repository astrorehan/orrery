import type { Network } from "./network.ts";
import type { Refused } from "./stellar.ts";
export interface Refusal {
    /** What went wrong, for the person who tried. */
    text: string;
    contract: string;
    /** What that contract is called. */
    by: string;
    code: number;
}
/** The first thing the contracts said no to, in words. Undefined if it is none of the refusals we know. */
export declare function explain({ failures }: Refused, network: Network): Refusal | undefined;
