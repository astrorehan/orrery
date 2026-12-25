// The treasuries the agents serve: their own hub, and every treasury of the
// desk that keeps money on other networks. Such a vault lives at the address
// that follows from its treasury and its network (web/src/data/vault.ts), so
// it can be registered before it exists, and anyone may put it up. The agents
// only ever touch vaults at that address: a contract somebody wrote themself
// is never sent gas.

import { Address, StrKey, type rpc } from "@stellar/stellar-sdk";
import type { PrivateKeyAccount } from "viem/accounts";
import spokeCode from "../contracts/spoke/OrrerySpoke.json" with { type: "json" };
import spokeCodeV1 from "../contracts/spoke/OrrerySpoke.v1.json" with { type: "json" };
import { PROXY, vaultAddress, vaultDeployData } from "../web/src/data/vault.ts";
import { chainByDomain, deployedSpokes, hubId, loadDeployments, type EvmChain } from "./config.ts";
import { hex } from "./cctp.ts";
import { publicClient, walletClient } from "./evm.ts";
import { contract32, native, server, xdr } from "./stellar.ts";

type Hex = `0x${string}`;

export const VAULT_CODE = spokeCode.creationCode as Hex;
/** What vaults were put up from before 25 December 2026. A registered vault cannot be exchanged, so it is still served. */
export const VAULT_CODE_V1 = spokeCodeV1.creationCode as Hex;
const CODES = [VAULT_CODE, VAULT_CODE_V1];

export interface Vault {
  hub: string;
  hub32: Hex;
  /** The pocket it is registered as. */
  name: string;
  chain: EvmChain;
  address: Hex;
  /** What it is, or will be, put up from. */
  code?: Hex;
}

const known = new Map<string, Hex>();

/** Where a treasury's vault on a network lives, whether or not it is up yet. */
export function vaultAt(chain: EvmChain, hub: string, code = VAULT_CODE): Hex {
  const key = `${chain.name}:${hub}:${CODES.indexOf(code)}`;
  let address = known.get(key);
  if (!address) known.set(key, (address = vaultAddress(code, chain, StrKey.decodeContract(hub))));
  return address;
}

export async function isUp(v: Vault): Promise<boolean> {
  return ((await publicClient(v.chain).getCode({ address: v.address })) ?? "0x") !== "0x";
}

/** Gas a vault costs to put up, and gas an account keeps for its own deliveries before it puts up another. */
const PUT_UP_GAS = 1_200_000n;
const KEEP_GAS = 1_500_000n;

/** Whether the account can put a vault up here and still carry messages after it. */
export async function affordable(chain: EvmChain, account: Hex): Promise<boolean> {
  const client = publicClient(chain);
  const [balance, price] = await Promise.all([client.getBalance({ address: account }), client.getGasPrice()]);
  return balance >= price * (PUT_UP_GAS + KEEP_GAS);
}

/** Put a vault up. Returns the transaction, or nothing if somebody else was first. */
export async function putUp(v: Vault, account: PrivateKeyAccount): Promise<Hex | undefined> {
  if (await isUp(v)) return undefined;
  const wallet = walletClient(v.chain, account);
  const data = vaultDeployData(v.code ?? VAULT_CODE, v.chain, StrKey.decodeContract(v.hub));
  const hash = await wallet.sendTransaction({ to: PROXY, data, chain: wallet.chain, account });
  const receipt = await publicClient(v.chain).waitForTransactionReceipt({ hash, pollingInterval: 1000, timeout: 180_000 });
  if (receipt.status === "success") return hash;
  if (await isUp(v)) return undefined;
  throw new Error(`${v.chain.name} tx ${hash} did not put the vault up`);
}

/** A treasury's registered spokes: the names of its pockets, and which contract each is. */
export interface Registered { name: string; domain: number; address: Hex }

/**
 * The vaults among a treasury's registered spokes that the agents may touch.
 * An owner may register any contract, so only the address this code would
 * have there counts.
 */
export function vaultsOf(hub: string, spokes: Registered[]): Vault[] {
  return spokes.flatMap(({ name, domain, address }) => {
    const chain = chainByDomain(domain);
    const code = chain && CODES.find((c) => address === vaultAt(chain, hub, c));
    return code ? [{ hub, hub32: contract32(hub), name, chain, address, code }] : [];
  });
}

export interface FleetClient {
  /** Treasuries of the desk, from the nth on. */
  treasuries(from: number, limit: number): Promise<string[]>;
  /** The registered spokes of each of these treasuries. */
  registered(hubs: string[]): Promise<Map<string, Registered[]>>;
}

type Entry = { key: xdr.ScVal; val: xdr.ScVal };
const entriesOf = (map: unknown) => ((map as { map?: Entry[] | null })?.map ?? []) as Entry[];

/** Read from each hub's instance entry (`Names` and `Spokes` in storage.rs), a hundred treasuries to a call. */
async function registered(hubs: string[]): Promise<Map<string, Registered[]>> {
  const out = new Map<string, Registered[]>();
  for (let i = 0; i < hubs.length; i += 100) {
    const keys = hubs.slice(i, i + 100).map((hub) =>
      xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
        contract: Address.fromString(hub).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      })));
    const { entries } = (await server.getLedgerEntries(...keys)) as rpc.Api.GetLedgerEntriesResponse;
    for (const e of entries) {
      const data = (e.val as any).contractData;
      const storage = new Map((data.val.instance.storage as Entry[]).map((x) => [String(native(x.key)), x.val]));
      const names = new Map(entriesOf(storage.get("Names")).map((x) => [Number(native(x.val)), String(native(x.key))]));
      out.set(
        Address.fromScAddress(data.contract).toString(),
        entriesOf(storage.get("Spokes")).map((x) => {
          const spoke = native(x.key) as { domain: number; address: Uint8Array };
          return { name: names.get(Number(native(x.val))) ?? "", domain: Number(spoke.domain), address: hex(spoke.address.slice(12)) };
        }),
      );
    }
  }
  return out;
}

/** No other treasury: a drill or a demo that carries one treasury's messages. */
export const NOBODY: FleetClient = { treasuries: async () => [], registered };

const LIST = 32;
/** Treasuries with networks the agents serve at once, besides their own. */
const MOST = 100;

export class Fleet {
  private readonly served = new Map<string, Vault[]>();
  private readonly listed: string[] = [];
  /** How far into the desk's list it has read; the list only grows. */
  private offset = 0;

  constructor(
    readonly home = hubId(),
    /** Where to read treasuries from: the desk, or `NOBODY` to serve only `home`. */
    private readonly client?: FleetClient,
  ) {
    const recorded = loadDeployments().hub?.contractId === home;
    this.served.set(home, recorded ? deployedSpokes().map((s) => ({ ...s, hub: home, hub32: contract32(home) })) : []);
    // Another treasury named by hand (ORRERY_HUB): its networks are read from the ledger.
    if (!recorded) this.listed.push(home);
  }

  /** Every treasury served, their own hub first. */
  get hubs(): string[] {
    return [...this.served.keys()];
  }

  get vaults(): Vault[] {
    return [...this.served.values()].flat();
  }

  /** The treasury with this CCTP address, if it is one of them. */
  byHub32(hub32: string): string | undefined {
    return this.hubs.find((hub) => contract32(hub) === hub32);
  }

  of(hub: string): Vault[] {
    return this.served.get(hub) ?? [];
  }

  /** Look for new treasuries and new networks. Returns the vaults not seen before. */
  async refresh(): Promise<Vault[]> {
    const client = this.client ?? (await deskClient());
    if (client) {
      for (let more = LIST; more === LIST; ) {
        const page = await client.treasuries(this.offset, LIST);
        this.offset += more = page.length;
        for (const hub of page) if (!this.served.has(hub) && !this.listed.includes(hub)) this.listed.push(hub);
      }
    }
    if (!this.listed.length) return [];
    const fresh: Vault[] = [];
    for (const [hub, spokes] of await (client?.registered ?? registered)(this.listed)) {
      const before = this.served.get(hub);
      if (!spokes.length || (!before && this.served.size > MOST)) continue;
      const vaults = vaultsOf(hub, spokes);
      if (!vaults.length) continue;
      fresh.push(...vaults.filter((v) => !before?.some((b) => b.address === v.address)));
      this.served.set(hub, vaults);
    }
    return fresh;
  }
}

async function deskClient(): Promise<FleetClient | undefined> {
  const { configured, treasuries } = await import("./desk.ts");
  return configured() ? { treasuries, registered } : undefined;
}

/**
 * What the agents spend on treasuries that are not theirs, a day at a time,
 * so a stranger cannot empty the account that pays the gas.
 */
export interface Spent { day: number; [what: string]: number }

export class Allowance {
  constructor(private readonly spent: Spent) {}

  /** Whether `what` may happen once more today. */
  left(what: string, most: number, now = Date.now()): boolean {
    const day = Math.floor(now / 86_400_000);
    if (this.spent.day !== day) {
      for (const key of Object.keys(this.spent)) delete this.spent[key];
      this.spent.day = day;
    }
    return (this.spent[what] ?? 0) < most;
  }

  /** It happened, and it cost gas. */
  count(what: string): void {
    this.spent[what] = (this.spent[what] ?? 0) + 1;
  }
}
