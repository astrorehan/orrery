import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { utf8 } from "./bytes.js";
/** One lumen, in the units the token contract uses. */
export const XLM = 10000000n;
export const bytes = (b) => xdr.ScVal.scvBytes(typeof b === "string" ? utf8(b) : b);
export const u32 = (n) => xdr.ScVal.scvU32(n);
export const symbol = (s) => xdr.ScVal.scvSymbol(s);
export const list = (items) => xdr.ScVal.scvVec(items);
export const address = (a) => new Address(a).toScVal();
export const amount = (n) => nativeToScVal(n, { type: "i128" });
/** A contract struct: a map whose names are in alphabetical order. */
export const struct = (fields) => xdr.ScVal.scvMap(Object.keys(fields)
    .sort()
    .map((name) => new xdr.ScMapEntry({ key: symbol(name), val: fields[name] })));
