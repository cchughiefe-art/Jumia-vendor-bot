import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { sealData, unsealData } from "../src/persistence/data-crypto.js";

 test("authenticated data codec round-trips UTF-8 text", () => {
  const key = randomBytes(32);
  const plaintext = "vendor order · ₦25,000 · محفوظ";
  const sealed = sealData(key, plaintext);
  assert.notEqual(sealed, plaintext);
  assert.equal(unsealData(key, sealed), plaintext);
});

test("authenticated data codec rejects modified ciphertext", () => {
  const key = randomBytes(32);
  const sealed = Buffer.from(sealData(key, "billing record"), "base64");
  sealed[13] ^= 1;
  assert.throws(() => unsealData(key, sealed.toString("base64")));
});

test("authenticated data codec rejects wrong keys and truncated input", () => {
  const key = randomBytes(32);
  const sealed = sealData(key, "private data");
  assert.throws(() => unsealData(randomBytes(32), sealed));
  assert.throws(() => unsealData(key, "AA=="));
  assert.throws(() => sealData(Buffer.alloc(16), "invalid key"));
});
