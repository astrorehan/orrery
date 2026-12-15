// The software authenticator answers WebAuthn requests the way a platform
// authenticator does: the checks below are the ones the smart account's
// WebAuthn verifier makes on chain (challenge, flags, P-256 signature over
// authenticatorData || sha256(clientDataJSON)).

import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { cbor, newPasskey, ORIGIN, RP_ID, SoftAuthenticator } from "../passkey.ts";

const sha256 = (b: Uint8Array | string) => crypto.createHash("sha256").update(b).digest();
const unb64 = (s: string) => Buffer.from(s, "base64url");

test("registration yields a P-256 key and a well-formed attestation", async () => {
  const saved = newPasskey();
  const auth = new SoftAuthenticator(saved, () => {});
  const r = await auth.startRegistration({ optionsJSON: { challenge: "Y2hhbGxlbmdl", user: { id: "dXNlcg" } } });
  const key = crypto.createPublicKey({ key: unb64(r.response.publicKey), format: "der", type: "spki" });
  assert.equal(key.asymmetricKeyDetails?.namedCurve, "prime256v1");
  const client = JSON.parse(unb64(r.response.clientDataJSON).toString());
  assert.deepEqual(client, { type: "webauthn.create", challenge: "Y2hhbGxlbmdl", origin: ORIGIN, crossOrigin: false });
  const authData = unb64(r.response.authenticatorData);
  assert.deepEqual(authData.subarray(0, 32), sha256(RP_ID));
  assert.equal(authData[32], 0x45, "user present, user verified, attested credential data");
  assert.ok(unb64(r.response.attestationObject).includes(authData), "the attestation object carries authData");
  assert.equal(saved.userHandle, "dXNlcg");
});

test("an assertion signs authenticatorData || sha256(clientDataJSON) with the registered key", async () => {
  const saved = newPasskey();
  const auth = new SoftAuthenticator(saved, () => {});
  const reg = await auth.startRegistration({ optionsJSON: { challenge: "AA", user: { id: "dQ" } } });
  const digest = sha256("an auth digest").toString("base64url");
  const a = await auth.startAuthentication({ optionsJSON: { challenge: digest } });
  const client = unb64(a.response.clientDataJSON);
  assert.equal(JSON.parse(client.toString()).type, "webauthn.get");
  assert.equal(JSON.parse(client.toString()).challenge, digest);
  const authData = unb64(a.response.authenticatorData);
  assert.equal(authData[32] & 0x05, 0x05, "user present and verified");
  assert.equal(authData.readUInt32BE(33), 2, "the counter moves on every use");
  const key = crypto.createPublicKey({ key: unb64(reg.response.publicKey), format: "der", type: "spki" });
  assert.ok(crypto.verify("sha256", Buffer.concat([authData, sha256(client)]), key, unb64(a.response.signature)));
  assert.ok(!crypto.verify("sha256", Buffer.concat([authData, sha256("another challenge")]), key, unb64(a.response.signature)));
});

test("CBOR encodes the shapes an attestation needs", () => {
  assert.deepEqual(cbor({ fmt: "none" }), Buffer.from([0xa1, 0x63, 0x66, 0x6d, 0x74, 0x64, 0x6e, 0x6f, 0x6e, 0x65]));
  assert.deepEqual(cbor(-7), Buffer.from([0x26]));
  assert.deepEqual(cbor(new Uint8Array(30)).subarray(0, 2), Buffer.from([0x58, 30]));
  assert.deepEqual(cbor(new Map([[1, 2]])), Buffer.from([0xa1, 0x01, 0x02]));
});
