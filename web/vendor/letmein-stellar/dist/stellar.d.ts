import { type Keypair, rpc, xdr } from "@stellar/stellar-sdk";
/** Agrees to one call. */
export interface Approve {
    /** The address that has to agree. */
    as: string;
    /**
     * Turns the hash of the call into the signature that address needs for it. `calls` counts the call itself and the
     * calls inside it, because an account agrees to each of them by a rule.
     */
    sign(payload: Uint8Array, calls?: number): Promise<xdr.ScVal>;
}
/** A call that another call makes, and that needs the same address to agree. */
export interface Call {
    contract: string;
    name: string;
    args: xdr.ScVal[];
    inside?: Call[];
}
/**
 * The address of a contract that `deployer` makes. It follows from the network, the deployer and the salt, so nobody has
 * to be asked for it.
 */
export declare function contractAddress(passphrase: string, deployer: string, salt: Uint8Array): string;
/** The network refused, or would have refused. */
export declare class Refused extends Error {
    /** Which contract failed, and its error number, in the order it happened. The same number means other things elsewhere. */
    failures: {
        contract: string;
        code: number;
    }[];
    constructor(message: string, events?: xdr.DiagnosticEvent[]);
    has(contract: string, code: number): boolean;
}
/**
 * The node would have to look at too many ledgers to answer. Asking again won't help, asking for less will. The SDK
 * throws what the node said just as it came, and that isn't an `Error`.
 */
export declare const tooBig: (error: unknown) => boolean;
/**
 * Asks again when the network itself fails: a timeout, a busy node, a dropped connection. A refusal is an answer, so it
 * is never asked again.
 */
export declare function patiently<T>(ask: () => Promise<T>, tries?: number): Promise<T>;
/** Sends contract calls. `payer` pays the fees. What an account agrees to is up to its own signers. */
export declare class Stellar {
    #private;
    server: rpc.Server;
    passphrase: string;
    payer: Keypair;
    constructor(rpcUrl: string, passphrase: string, payer: Keypair);
    /** On testnet: gets the payer its play money from the faucet, unless it has some. */
    fundPayer(): Promise<void>;
    /**
     * Sends a call. `approve` is for the one address that has to agree to it, if that isn't the payer. If the contract
     * makes other calls that need the same address, say which in `inside`: only what is written here gets signed.
     */
    send(contract: string, name: string, args: xdr.ScVal[], approve?: Approve, inside?: Call[]): Promise<{
        hash: string;
        value: any;
    }>;
    /** Makes a contract from code that is on the network already, and returns its address. */
    deploy(code: Uint8Array, args: xdr.ScVal[]): Promise<string>;
    /** Runs a call against the live contracts without sending it. The payer doesn't even have to exist. */
    read(contract: string, name: string, args?: xdr.ScVal[], approve?: Approve, inside?: Call[]): Promise<any>;
}
