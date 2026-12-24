// A vault's address, worked out by the site and the relayer before the vault exists.

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeDeployData, getContractAddress, keccak256 as viemKeccak, type Hex } from "viem";
import { evmChains } from "../config.ts";
import { spokeAbi } from "../evm.ts";
import { VAULT_CODE, vaultAt } from "../fleet.ts";
import { contract32 } from "../stellar.ts";
import { keccak256 } from "../../web/src/data/keccak.ts";
import { PROXY, vaultDeployData } from "../../web/src/data/vault.ts";
import { fromHex, toHex } from "../../web/src/data/xdr.ts";

const HUB = "CCGJYNGXJK43EG72LYKHHHPMKSQBR24GFPXVVO3QJUHADRNMVP6UQPLK";

test("keccak-256 matches viem, on every length around its block size", () => {
  for (const length of [0, 1, 31, 32, 135, 136, 137, 271, 272, 5000]) {
    const input = Uint8Array.from({ length }, (_, i) => (i * 31 + length) & 0xff);
    assert.equal(`0x${toHex(keccak256(input))}`, viemKeccak(input), `${length} bytes`);
  }
});

test("a vault's address is the one viem gives for the same code, arguments and salt", () => {
  const seen = new Set<string>();
  for (const chain of evmChains) {
    const init = encodeDeployData({ abi: spokeAbi, bytecode: VAULT_CODE, args: [chain.messageTransmitter, chain.tokenMessenger, chain.usdc, contract32(HUB), 60n] });
    const salt: Hex = `0x${"00".repeat(32)}`;
    assert.equal(vaultDeployData(VAULT_CODE, chain, fromHex(contract32(HUB))), `${salt}${init.slice(2)}`);
    const address = vaultAt(chain, HUB);
    assert.equal(address, getContractAddress({ opcode: "CREATE2", from: PROXY, salt, bytecode: init }).toLowerCase());
    seen.add(address);
  }
  // Its network's USDC is part of it, so no two networks share an address.
  assert.equal(seen.size, evmChains.length);
  assert.throws(() => vaultDeployData(VAULT_CODE, evmChains[0], new Uint8Array(31)), /not a treasury/);
});
