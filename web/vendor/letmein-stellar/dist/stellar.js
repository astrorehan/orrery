import { Account, Address, BASE_FEE, Operation, StrKey, TransactionBuilder, authorizeInvocation, hash, rpc, scValToNative, xdr, } from "@stellar/stellar-sdk";
/** How many ledgers an approval stays usable, about five minutes. Signing in with Google takes a while. */
const APPROVAL_LEDGERS = 60;
/** How often a transaction goes out when a node doesn't take it for a reason that passes, about ten seconds in all. */
const SENDS = 5;
/** After this many milliseconds a request won't be answered any more. */
const PATIENCE = 20_000;
const contractCall = ({ contract, name, args }) => new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: name, args });
/** What an address agrees to: a call, and every call inside it that needs the same address. */
const agreement = (call) => new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(contractCall(call)),
    subInvocations: (call.inside ?? []).map(agreement),
});
const count = ({ inside = [] }) => inside.reduce((sum, call) => sum + count(call), 1);
/**
 * The address of a contract that `deployer` makes. It follows from the network, the deployer and the salt, so nobody has
 * to be asked for it.
 */
export function contractAddress(passphrase, deployer, salt) {
    const made = xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt }));
    const whole = new xdr.HashIdPreimageContractId({ networkId: hash(passphrase), contractIdPreimage: made });
    return StrKey.encodeContract(hash(xdr.HashIdPreimage.envelopeTypeContractId(whole).toXdr()));
}
/** The network refused, or would have refused. */
export class Refused extends Error {
    /** Which contract failed, and its error number, in the order it happened. The same number means other things elsewhere. */
    failures;
    constructor(message, events = []) {
        super(message);
        this.failures = events.flatMap(({ event }) => {
            const { contract_id, body } = JSON.parse(JSON.stringify(event));
            const code = body.v0.topics.find((topic) => topic.error)?.error.contract;
            return code === undefined ? [] : [{ contract: contract_id, code }];
        });
    }
    has(contract, code) {
        return this.failures.some((f) => f.contract === contract && f.code === code);
    }
}
/**
 * The node would have to look at too many ledgers to answer. Asking again won't help, asking for less will. The SDK
 * throws what the node said just as it came, and that isn't an `Error`.
 */
export const tooBig = (error) => error?.code === -32001;
/**
 * Asks again when the network itself fails: a timeout, a busy node, a dropped connection. A refusal is an answer, so it
 * is never asked again.
 */
export async function patiently(ask, tries = 3) {
    for (let attempt = 1;; attempt++) {
        try {
            return await ask();
        }
        catch (error) {
            if (error instanceof Refused || tooBig(error) || attempt >= tries)
                throw error;
            await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        }
    }
}
/** Sends contract calls. `payer` pays the fees. What an account agrees to is up to its own signers. */
export class Stellar {
    server;
    passphrase;
    payer;
    constructor(rpcUrl, passphrase, payer) {
        this.server = new rpc.Server(rpcUrl, { timeout: PATIENCE });
        this.passphrase = passphrase;
        this.payer = payer;
    }
    /** On testnet: gets the payer its play money from the faucet, unless it has some. */
    async fundPayer() {
        const key = this.payer.publicKey();
        const hasMoney = () => this.server.getAccount(key).then(() => true, () => false);
        // The faucet says no if the money just came, to another tab for example, and its yes can be quicker than the news
        // reaches this node. So every try looks first.
        await patiently(async () => {
            if (!(await hasMoney()))
                await this.server.requestAirdrop(key);
        });
    }
    /**
     * Sends a call. `approve` is for the one address that has to agree to it, if that isn't the payer. If the contract
     * makes other calls that need the same address, say which in `inside`: only what is written here gets signed.
     */
    async send(contract, name, args, approve, inside) {
        return this.#submit(await this.#prepare(await this.#sequence(), { contract, name, args, inside }, approve));
    }
    /** Makes a contract from code that is on the network already, and returns its address. */
    async deploy(code, args) {
        const from = new Address(this.payer.publicKey()).toScAddress();
        const salt = crypto.getRandomValues(new Uint8Array(32));
        const create = new xdr.CreateContractArgsV2({
            contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: from, salt })),
            executable: xdr.ContractExecutable.contractExecutableWasm(code),
            constructorArgs: args,
        });
        const itself = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(create);
        const agreed = new xdr.SorobanAuthorizationEntry({
            credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
            rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: itself, subInvocations: [] }),
        });
        const func = xdr.HostFunction.hostFunctionTypeCreateContractV2(create);
        const operation = Operation.invokeHostFunction({ func, auth: [agreed] });
        const tx = this.#build(await this.#sequence(), operation);
        await this.#submit({ operation, tx, simulated: await this.#simulate(tx) });
        // Not what the node says: an account may be about to trust this address with everything it has.
        return contractAddress(this.passphrase, this.payer.publicKey(), salt);
    }
    async #submit({ operation, tx, simulated }) {
        for (let attempt = 1;; attempt++) {
            const ready = rpc.assembleTransaction(tx, simulated).build();
            ready.sign(this.payer);
            const sent = await patiently(() => this.server.sendTransaction(ready));
            if (sent.status === "PENDING" || sent.status === "DUPLICATE") {
                // It is on its way, whatever happens to the connection now.
                const done = await patiently(() => this.server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 1000 }));
                // It can still land for as long as it is valid, so this is no refusal.
                if (done.status === "NOT_FOUND") {
                    throw new Error(`No answer about transaction ${sent.hash} yet. Look again before you repeat it.`);
                }
                if (done.status !== "SUCCESS")
                    throw new Refused(`Transaction ${sent.hash} failed`);
                return { hash: sent.hash, value: done.returnValue && scValToNative(done.returnValue) };
            }
            // One node may be a ledger behind another, so right after a transaction it can still give out the sequence number
            // that one used. The approvals don't depend on it, so the same operation goes out again, without asking anyone
            // twice.
            const why = sent.errorResult?.result.type ?? sent.status;
            if (why !== "txBadSeq" && why !== "TRY_AGAIN_LATER") {
                throw new Refused(`The network did not take the transaction: ${why}`);
            }
            if (attempt >= SENDS)
                throw new Error("The network is busy. Try again in a moment.");
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
            tx = this.#build(await this.#sequence(), operation);
            simulated = await this.#simulate(tx);
        }
    }
    /** Runs a call against the live contracts without sending it. The payer doesn't even have to exist. */
    async read(contract, name, args = [], approve, inside) {
        const { simulated } = await this.#prepare("0", { contract, name, args, inside }, approve);
        return simulated.result && scValToNative(simulated.result.retval);
    }
    async #prepare(sequence, call, approve) {
        const func = xdr.HostFunction.hostFunctionTypeInvokeContract(contractCall(call));
        let operation = Operation.invokeHostFunction({ func, auth: [] });
        let tx = this.#build(sequence, operation);
        // Most of what can go wrong shows up here, before anyone is asked to sign.
        let simulated = await this.#simulate(tx);
        if (approve) {
            // What gets signed is made here, from the call itself. The node also suggests what to sign, but it is a stranger's
            // computer: it could suggest another payee, and nobody would see that in a passkey prompt or on Google's page.
            const agreed = await authorizeInvocation({
                invocation: agreement(call),
                publicKey: approve.as,
                signer: async (_, payload) => ({ signatureScVal: await approve.sign(payload, count(call)) }),
                validUntilLedgerSeq: simulated.latestLedger + APPROVAL_LEDGERS,
                networkPassphrase: this.passphrase,
            });
            operation = Operation.invokeHostFunction({ func, auth: [agreed] });
            tx = this.#build(sequence, operation);
            // This time the signature is checked, and the cost of checking it is measured.
            simulated = await this.#simulate(tx);
        }
        return { tx, simulated, operation };
    }
    async #sequence() {
        return (await patiently(() => this.server.getAccount(this.payer.publicKey()))).sequenceNumber();
    }
    #build(sequence, operation) {
        return new TransactionBuilder(new Account(this.payer.publicKey(), sequence), {
            fee: String(Number(BASE_FEE) * 10),
            networkPassphrase: this.passphrase,
        })
            .addOperation(operation)
            .setTimeout(120)
            .build();
    }
    async #simulate(tx) {
        const simulated = await patiently(() => this.server.simulateTransaction(tx));
        if (rpc.Api.isSimulationError(simulated))
            throw new Refused(simulated.error, simulated.events);
        return simulated;
    }
}
