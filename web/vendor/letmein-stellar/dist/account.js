import { Address, hash, scValToNative, xdr } from "@stellar/stellar-sdk";
import { same, utf8 } from "./bytes.js";
import { address, amount, bytes, list, struct, symbol, u32 } from "./network.js";
import { Refused, contractAddress, patiently, tooBig } from "./stellar.js";
/** Rule numbers of an account that the directory opened. */
export const PASSKEY_RULE = 0;
export const RECOVERY_RULE = 1;
export const DAILY_LIMIT_RULE = 2;
/** A day, in ledgers. */
export const DAY = 17_280;
/** The name OpenZeppelin's recovery policy requires for the rule a recovery adds. */
const RECOVERED_RULE_NAME = "recovered";
/** Whether the directory would take this name: 3 to 20 letters and digits, with single dashes between them. */
export const isName = (text) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(text) && text.length >= 3 && text.length <= 20;
export class LetMeIn {
    stellar;
    network;
    /** What the recovery policy calls a phone's request. It never changes, so it is asked once. */
    #requestIds = new Map();
    constructor(stellar, network) {
        this.stellar = stellar;
        this.network = network;
    }
    /**
     * Opens an account. The phone signs the name and everything about the spare key, so nobody can take the name with
     * this passkey and a spare key of their own.
     */
    async open(name, phone, spareKey) {
        const { realm, identity, dailyLimit, wait } = spareKey;
        const { directory } = this.network[realm];
        const choices = { name: bytes(name), identity: bytes(identity), daily_limit: amount(dailyLimit), wait: u32(wait) };
        const proof = await phone.sign(hash(struct({ ...choices, directory: address(directory) }).toXdr()));
        const args = [choices.name, bytes(phone.key), choices.identity, choices.daily_limit, choices.wait, bytes(proof)];
        const { hash: tx, value } = await this.stellar.send(directory, "open", args);
        return { hash: tx, home: this.#home(realm, name, { ...value, identity, wait }) };
    }
    /**
     * An answer of the directory, if it can be true. The addresses of an account and its guardian follow from the directory
     * and the name. So a dishonest node can't name an account of its own, for somebody to put their money in.
     */
    #home(realm, name, entry) {
        const { directory } = this.network[realm];
        const made = (role) => contractAddress(this.network.passphrase, directory, hash(utf8(`${role}/${name}`)));
        if (entry.account !== made("account") || entry.guardian !== made("guardian")) {
            throw new Error(`The network node gave a false address for ${name}. Use another node.`);
        }
        return { ...entry, name, realm };
    }
    /**
     * Makes the two contracts an app needs for a Google client ID of its own: a verifier that takes only logins made for
     * that app, and an empty directory of accounts. They use the same code, the same rules and the same copy of Google's
     * keys as ours, and nobody has power over them. Do it once, keep the answer, and use it as the network's `google`.
     */
    async newRealm(clientId, { shortestWait, highestLimit } = this.network.google) {
        const { code, passkeyVerifier, recoveryPolicy, limitPolicy, token } = this.network;
        const { keys } = this.network.google;
        const verifier = await this.stellar.deploy(fromHex(code.verifier), [address(keys), bytes(clientId)]);
        const setup = struct({
            account_code: bytes(fromHex(code.account)),
            guardian_code: bytes(fromHex(code.guardian)),
            google_verifier: address(verifier),
            passkey_verifier: address(passkeyVerifier),
            recovery_policy: address(recoveryPolicy),
            limit_policy: address(limitPolicy),
            token: address(token),
            shortest_wait: u32(shortestWait),
            highest_limit: amount(BigInt(highestLimit)),
        });
        const directory = await this.stellar.deploy(fromHex(code.directory), [setup]);
        return { clientId, directory, verifier, keys, shortestWait, highestLimit };
    }
    async find(realm, name) {
        const entry = await this.stellar.read(this.network[realm].directory, "find", [bytes(name)]);
        return entry ? this.#home(realm, name, entry) : undefined;
    }
    /**
     * Every account with this name: the real one first, then the practice one. Each realm has names of its own, and
     * anyone can sign in as the owner of a practice account. So this is for finding your own, never for paying someone.
     */
    async findAll(name) {
        const homes = await Promise.all([this.find("google", name), this.find("practice", name)]);
        return homes.filter((home) => home !== undefined);
    }
    /**
     * Gives a spare key to an account that LetMeIn didn't open: any account built on OpenZeppelin's, such as those of
     * Stellar's Smart Account Kit. The keys it has stay as they are. `approve` is from a key that may change the account.
     * It is asked twice, once for each rule.
     */
    async addSpareKey(account, approve, spareKey) {
        const { realm, identity, dailyLimit, wait } = spareKey;
        const { token, recoveryPolicy, limitPolicy } = this.network;
        const { verifier } = this.network[realm];
        const contracts = { account: address(account), policy: address(recoveryPolicy), verifier: address(verifier) };
        const setup = { ...contracts, identity: bytes(identity), wait: u32(wait) };
        const guardian = await this.stellar.deploy(fromHex(this.network.code.guardian), [struct(setup)]);
        const add = async (name, on, signers, policy, terms) => {
            const policies = xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: address(policy), val: terms })]);
            const scope = list([symbol("CallContract"), address(on)]);
            const args = [scope, xdr.ScVal.scvString(name), xdr.ScVal.scvVoid(), list(signers), policies];
            const { value } = await this.stellar.send(account, "add_context_rule", args, approve);
            return value.id;
        };
        // The same two rules that the directory's accounts start with. See contracts/account and contracts/directory.
        const guardians = { guardians: list([address(guardian)]), threshold: u32(1) };
        const times = { delay_ledgers: u32(wait), expiry_ledgers: u32(TIME_TO_FINISH) };
        const recovery = await add("recovery", account, [], recoveryPolicy, struct({ ...guardians, ...times }));
        const limit = struct({ spending_limit: amount(dailyLimit), period_ledgers: u32(DAY) });
        const rule = await add("daily limit", token, [external(verifier, identity)], limitPolicy, limit);
        return { realm, account, guardian, identity, wait, rules: { recovery, dailyLimit: rule } };
    }
    /** Reads an account's spare key from the network. So a new phone needs only the account's address, and no backup. */
    async spareKeyOf(account) {
        const { recoveryPolicy, limitPolicy, token } = this.network;
        const rules = await this.#everyRule(account);
        const recovery = rules.find((rule) => rule.context_type[1] === account && rule.policies.join() === recoveryPolicy);
        for (const realm of ["google", "practice"]) {
            const { verifier } = this.network[realm];
            const limit = rules.find(({ context_type: [, on], signers: [signer], policies }) => on === token && signer?.[1] === verifier && policies.join() === limitPolicy);
            const identity = limit?.signers[0][2];
            if (!recovery || !limit || !identity)
                continue;
            const terms = await this.stellar.read(recoveryPolicy, "get_config", [u32(recovery.id), address(account)]);
            const { guardians, delay_ledgers: wait } = terms;
            const [guardian] = guardians;
            return { realm, account, guardian, identity, wait, rules: { recovery: recovery.id, dailyLimit: limit.id } };
        }
    }
    /**
     * The ledger in which the directory wrote the account down, which is when it was opened. The directory never writes
     * that entry again, and keeping it alive doesn't count as writing.
     */
    async openedAt(home) {
        const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
            contract: new Address(this.network[home.realm].directory).toScAddress(),
            key: list([symbol("Name"), bytes(home.name)]),
            durability: xdr.ContractDataDurability.persistent,
        }));
        const { entries } = await patiently(() => this.stellar.server.getLedgerEntries(key));
        return entries[0]?.lastModifiedLedgerSeq;
    }
    realm(home) {
        return this.network[home.realm];
    }
    /** Whether the registry has Google's key with this name, and it is in use. */
    async knowsKey(realm, kid) {
        return !!(await this.stellar.read(this.network[realm].keys, "active_key", [bytes(kid)]));
    }
    async balance(of) {
        return this.stellar.read(this.network.token, "balance", [address(of)]);
    }
    /** Pays `value` of the token to another address. */
    pay(home, to, value, approve) {
        const args = [address(home.account), address(to), amount(value)];
        return this.stellar.send(this.network.token, "transfer", args, approve);
    }
    /** The same as `pay`, but only asks the contracts what they would say. Resolves if they would allow it. */
    tryToPay(home, to, value, approve) {
        const args = [address(home.account), address(to), amount(value)];
        return this.stellar.read(this.network.token, "transfer", args, approve);
    }
    /** What a Google login may still spend, and the limit itself. The day is a rolling one. */
    async allowance(home) {
        const args = [u32(rulesOf(home).dailyLimit), address(home.account)];
        const ask = (what) => unlessRefused(this.stellar.read(this.network.limitPolicy, what, args));
        const [data, spent] = await Promise.all([ask("get_spending_limit_data"), ask("get_spent_in_period")]);
        // Without its rule the spare key can't spend anything.
        const limit = data?.spending_limit ?? 0n;
        return { left: limit - (spent ?? 0n), limit };
    }
    /** Approves as the account, with a phone. */
    withPhone(home, rule, phone) {
        return this.#as(home, rule, external(this.network.passkeyVerifier, phone.key), phone.sign);
    }
    /** Approves as the account, with a Google login. */
    withGoogle(home, login) {
        const signer = external(this.realm(home).verifier, home.identity);
        const sign = async (digest) => new TextEncoder().encode(await login(digest));
        return this.#as(home, rulesOf(home).dailyLimit, signer, sign);
    }
    /**
     * An account's signature names the rule it uses and carries the proof of that rule's signer. The signer signs a
     * digest that covers the action, the account and the rule. Without a signer, the rule's policy decides alone.
     */
    #as({ account }, rule, signer, sign) {
        return {
            as: account,
            sign: async (payload, calls = 1) => {
                // One rule for the call, and one for each call inside it.
                const rules = list(Array.from({ length: calls }, () => u32(rule)));
                const message = struct({
                    account: address(account),
                    signature_payload: bytes(payload),
                    context_rule_ids: rules,
                });
                const signers = signer && sign ? [new xdr.ScMapEntry({ key: signer, val: bytes(await sign(hash(message.toXdr()))) })] : [];
                return struct({ signers: xdr.ScVal.scvMap(signers), context_rule_ids: rules });
            },
        };
    }
    /**
     * Asks for the account on a new phone. The wait starts now, and the owner can stop it. There is no transaction if this
     * phone had asked already, and only forgot.
     */
    async askForAccount(home, phone, login) {
        const [epoch, { phones }] = await Promise.all([this.epoch(home), this.rules(home)]);
        const args = [
            address(home.guardian),
            u32(epoch),
            list([external(this.network.passkeyVerifier, phone)]),
            u32(rulesOf(home).recovery),
            address(home.account),
        ];
        const spareKey = { as: home.guardian, sign: async (payload) => bytes(await login(payload)) };
        const { recoveryPolicy } = this.network;
        const sent = await this.stellar.send(recoveryPolicy, "approve", args, spareKey).catch((error) => {
            if (error instanceof Refused && error.has(recoveryPolicy, ASKED_ALREADY))
                return undefined;
            throw error;
        });
        return { hash: sent?.hash, epoch, newest: Math.max(PASSKEY_RULE, ...phones.map((p) => p.id)) };
    }
    /**
     * The first ledger in which a phone can ask for the account. After a request was cancelled or finished there is a
     * pause: the guardian refuses with error 3, so a thief can't ask again and again until the owner misses one.
     */
    async asksFrom(home) {
        const [readyAt, { sequence: ledger }] = await Promise.all([
            this.epoch(home).then((epoch) => this.stellar.read(home.guardian, "asks_from", [u32(epoch)])),
            patiently(() => this.stellar.server.getLatestLedger()),
        ]);
        return { readyAt, ledger };
    }
    /** Goes up by one when a recovery is cancelled or finished. Every request made before that is void. */
    epoch(home) {
        const args = [u32(rulesOf(home).recovery), address(home.account)];
        return this.stellar.read(this.network.recoveryPolicy, "get_epoch", args);
    }
    /** What became of the request that `phone` made. */
    async progress(home, phone, { epoch, newest }) {
        const [round, id, { sequence: ledger }] = await Promise.all([
            this.epoch(home),
            this.#requestId(phone),
            patiently(() => this.stellar.server.getLatestLedger()),
        ]);
        if (round !== epoch) {
            const { phones } = await this.rules(home);
            const mine = phones.find(({ key }) => same(key, phone));
            if (mine)
                return { state: "in", rule: mine.id, ledger };
            return { state: phones.some((p) => p.id > newest) ? "overtaken" : "refused", ledger };
        }
        const args = [u32(epoch), bytes(id), u32(rulesOf(home).recovery), address(home.account)];
        const attempt = await this.stellar.read(this.network.recoveryPolicy, "get_attempt", args);
        const readyAt = attempt?.executable_after ?? undefined;
        if (readyAt === undefined)
            return { state: "withdrawn", ledger };
        if (ledger >= readyAt + TIME_TO_FINISH)
            return { state: "late", ledger };
        return { state: ledger < readyAt ? "waiting" : "ready", readyAt, ledger };
    }
    #requestId(phone) {
        const name = Array.from(phone).join(",");
        let id = this.#requestIds.get(name);
        if (!id) {
            const signers = list([external(this.network.passkeyVerifier, phone)]);
            id = this.stellar.read(this.network.recoveryPolicy, "hash_signers", [signers]);
            id.catch(() => this.#requestIds.delete(name));
            this.#requestIds.set(name, id);
        }
        return id;
    }
    /**
     * Requests by any phone that the owner can still stop. Pass the last answer to look only at what is new since then.
     * The network remembers events for about a week, so an account's owner should look more often than that.
     */
    async requests(home, before) {
        const { latestLedger, oldestLedger } = await patiently(() => this.stellar.server.getHealth());
        const epoch = await this.epoch(home);
        const topics = [symbol("recovery_quorum_reached"), address(home.account), u32(rulesOf(home).recovery)];
        const contractIds = [this.network.recoveryPolicy];
        const filters = [{ type: "contract", contractIds, topics: [topics.map((t) => t.toXdr("base64"))] }];
        const start = Math.max(before?.next ?? 0, oldestLedger + EVENT_MARGIN);
        const events = await inParts(start, latestLedger + 1, EVENT_SPAN, (from, to) => this.#events(filters, from, to));
        const fresh = events.map((event) => {
            const { epoch, executable_after: readyAt, expires_at: expiresAt } = scValToNative(event.value);
            return { epoch, readyAt, expiresAt };
        });
        const waiting = [...(before?.waiting ?? []), ...fresh].filter((asked) => asked.epoch === epoch && asked.expiresAt > latestLedger);
        return { waiting, next: latestLedger + 1, ledger: latestLedger };
    }
    /**
     * What happened to an account from ledger `start` up to, but not including, `end`: payments in and out, which of them
     * a Google login approved, phones asking, the owner saying no, phones added and removed. Oldest first.
     *
     * The native token is busy, so a node may refuse to look at many ledgers at once. Then this looks at halves, down to
     * a few hundred ledgers. `missed` counts the ledgers it couldn't look at.
     */
    async history(home, start, end) {
        const me = address(home.account).toXdr("base64");
        const name = (s) => symbol(s).toXdr("base64");
        const filters = [
            {
                type: "contract",
                contractIds: [this.network.token],
                topics: [
                    [name("transfer"), me, "*", "*"],
                    [name("transfer"), "*", me, "*"],
                ],
            },
            { type: "contract", contractIds: [this.network.limitPolicy, this.network.recoveryPolicy], topics: [["*", me, "*"]] },
            { type: "contract", contractIds: [home.account] },
        ];
        let missed = 0;
        const look = async (from, to) => {
            try {
                return await this.#events(filters, from, to);
            }
            catch (error) {
                if (!tooBig(error))
                    throw error;
                if (to - from <= SMALLEST_LOOK) {
                    missed += to - from;
                    return [];
                }
                const middle = from + Math.floor((to - from) / 2);
                return [...(await look(from, middle)), ...(await look(middle, to))];
            }
        };
        return { happened: happenings(home, await inParts(start, end, HISTORY_SPAN, look)), missed };
    }
    async #events(filters, startLedger, endLedger) {
        const found = [];
        let page = await patiently(() => this.stellar.server.getEvents({ startLedger, endLedger, filters, limit: PAGE }));
        found.push(...page.events);
        while (page.events.length === PAGE) {
            const cursor = page.cursor;
            page = await patiently(() => this.stellar.server.getEvents({ cursor, filters, limit: PAGE }));
            found.push(...page.events.filter((e) => e.ledger < endLedger));
            if (page.events.some((e) => e.ledger >= endLedger))
                break;
        }
        return found;
    }
    /** After the wait: lets the new phone in. Nobody signs, because the policy already holds the approval. */
    async finish(home, phone) {
        const waited = this.#as(home, rulesOf(home).recovery);
        const { hash, value } = await this.stellar.send(home.account, ...this.#completion(phone), waited);
        return { hash, rule: value.id };
    }
    /** The same as `finish`, but only asks the contracts what they would say. */
    tryToFinish(home, phone) {
        return this.stellar.read(home.account, ...this.#completion(phone), this.#as(home, rulesOf(home).recovery));
    }
    #completion(phone) {
        const args = [
            list([symbol("Default")]),
            xdr.ScVal.scvString(RECOVERED_RULE_NAME),
            xdr.ScVal.scvVoid(),
            list([external(this.network.passkeyVerifier, phone)]),
            xdr.ScVal.scvMap([]),
        ];
        return ["add_context_rule", args];
    }
    /** The owner's phone stops every request that is waiting. */
    cancel(home, approve) {
        const args = [u32(rulesOf(home).recovery), address(home.account)];
        return this.stellar.send(this.network.recoveryPolicy, "cancel", args, approve);
    }
    /** Everything that can use the account, apart from its spare key. It fails rather than leave something out. */
    async rules(home) {
        const phones = [];
        const strange = [];
        for (const rule of await this.#everyRule(home.account)) {
            const key = this.#phoneIn(rule);
            if (key)
                phones.push({ id: rule.id, key });
            else if (!this.#isForSpareKey(home, rule))
                strange.push(rule.id);
        }
        return { phones, strange };
    }
    async #everyRule(account) {
        const count = await this.stellar.read(account, "get_context_rules_count");
        const rule = (id) => unlessRefused(this.stellar.read(account, "get_context_rule", [u32(id)]));
        const found = [];
        // Numbers of removed rules are never used again, so there can be gaps. Each round asks for as many rules as are
        // still missing, all at once.
        for (let next = 0; found.length < count && next < MOST_RULES;) {
            const ids = Array.from({ length: Math.min(count - found.length, MOST_RULES - next) }, (_, i) => next + i);
            next += ids.length;
            found.push(...(await Promise.all(ids.map(rule))).filter((told) => told !== undefined));
        }
        // Half a list would say that nothing strange can use the account.
        if (found.length < count) {
            throw new Error(`Only ${found.length} of the ${count} rules of this account were found, so nobody can say who can use it. Try again.`);
        }
        return found;
    }
    /** The passkey, if a rule lets exactly one phone do everything. */
    #phoneIn({ context_type: [kind], signers, policies }) {
        const [signer, ...more] = signers;
        const alone = kind === "Default" && more.length === 0 && policies.length === 0;
        return alone && signer?.[1] === this.network.passkeyVerifier ? signer[2] : undefined;
    }
    /** Whether a rule is one of the two for the spare key, and still as it was. */
    #isForSpareKey(home, { id, context_type: [, contract], signers, policies }) {
        const { recoveryPolicy, limitPolicy, token } = this.network;
        const { recovery, dailyLimit } = rulesOf(home);
        if (id === recovery) {
            return contract === home.account && signers.length === 0 && policies.join() === recoveryPolicy;
        }
        const [signer, ...more] = signers;
        const isOwners = more.length === 0 && signer?.[1] === this.realm(home).verifier && same(signer[2], home.identity);
        return id === dailyLimit && contract === token && isOwners && policies.join() === limitPolicy;
    }
    /** Takes a phone, or a strange rule, out of the account. */
    removeRule(home, rule, approve) {
        return this.stellar.send(home.account, "remove_context_rule", [u32(rule)], approve);
    }
}
/** One question about events may cover 10,000 ledgers. */
const EVENT_SPAN = 9_000;
/** The oldest ledgers are being forgotten while we ask. */
const EVENT_MARGIN = 20;
/** How long a phone has to come in once its wait is over: 7 days. The directory sets it for every account. */
const TIME_TO_FINISH = 7 * DAY;
/** The recovery policy's error for a second request by the same phone. */
const ASKED_ALREADY = 3236;
const MOST_RULES = 200;
/** How many ledgers one look at an account's history covers, about an hour and a half. */
const HISTORY_SPAN = 1_000;
const LOOKS_AT_ONCE = 4;
const SMALLEST_LOOK = 125;
const PAGE = 200;
/** Asks about the ledgers from `start` up to `end` in parts. A node answers a few questions at once as fast as one. */
async function inParts(start, end, span, ask) {
    const parts = [];
    for (let from = start; from < end; from += span)
        parts.push([from, Math.min(from + span, end)]);
    const answers = [];
    const next = async () => {
        const part = parts.shift();
        if (!part)
            return;
        answers.push(...(await ask(...part)));
        return next();
    };
    await Promise.all(Array.from({ length: LOOKS_AT_ONCE }, next));
    return answers;
}
const rulesOf = ({ rules }) => rules ?? { recovery: RECOVERY_RULE, dailyLimit: DAILY_LIMIT_RULE };
const unlessRefused = (answer) => answer.catch((error) => {
    if (error instanceof Refused)
        return undefined;
    throw error;
});
const fromHex = (text) => Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
/** A signer that a contract checks: the contract, and what it knows the signer by. */
const external = (verifier, key) => list([symbol("External"), address(verifier), bytes(key)]);
/** Turns raw events into what they mean for the account. Events in one transaction belong together. */
function happenings(home, events) {
    const sorted = [...events].sort((a, b) => (a.id < b.id ? -1 : 1));
    const byGoogle = new Set(sorted.filter((e) => topic(e, 0) === "spending_limit_enforced").map((e) => e.txHash));
    const seen = new Set();
    const found = [];
    for (const event of sorted) {
        if (seen.has(event.id))
            continue;
        seen.add(event.id);
        const when = { ledger: event.ledger, at: event.ledgerClosedAt, tx: event.txHash, id: event.id };
        const value = () => scValToNative(event.value);
        switch (topic(event, 0)) {
            case "transfer": {
                const [from, to] = [topic(event, 1), topic(event, 2)];
                const sum = BigInt(value());
                if (from === home.account)
                    found.push({ ...when, kind: "paid", to, amount: sum, google: byGoogle.has(event.txHash) });
                else if (to === home.account)
                    found.push({ ...when, kind: "got", from, amount: sum });
                break;
            }
            case "recovery_quorum_reached": {
                const { epoch, executable_after } = value();
                found.push({ ...when, kind: "asked", epoch, readyAt: executable_after });
                break;
            }
            case "recovery_cancelled":
                found.push({ ...when, kind: "said-no", epoch: value().epoch });
                break;
            case "context_rule_added": {
                const { context_type, name } = value();
                if (context_type[0] !== "Default")
                    break;
                const rule = topic(event, 1);
                const first = rule === PASSKEY_RULE && name === "passkey";
                found.push(first ? { ...when, kind: "opened" } : { ...when, kind: "phone-added", rule });
                break;
            }
            case "context_rule_removed":
                found.push({ ...when, kind: "phone-removed", rule: topic(event, 1) });
                break;
        }
    }
    return found;
}
const topic = (event, at) => {
    const value = event.topic[at];
    return value === undefined ? undefined : scValToNative(value);
};
