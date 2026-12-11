import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function sealData(key, text) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error("Encryption key must be a 32-byte buffer");
  }
  if (typeof text !== "string") throw new TypeError("Encrypted data must be text");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([
    iv,
    cipher.update(text, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}

export function unsealData(key, value) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new Error("Encryption key must be a 32-byte buffer");
  }
  if (typeof value !== "string") throw new TypeError("Encrypted data must be text");
  const bytes = Buffer.from(value, "base64");
  if (bytes.length < 28) throw new Error("Encrypted data is truncated");
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    decipher.update(bytes.subarray(12, -16)),
    decipher.final(),
  ]).toString("utf8");
}
