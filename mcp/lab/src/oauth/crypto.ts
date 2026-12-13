import { createHash, createHmac, hkdfSync, randomBytes, randomInt, timingSafeEqual, type KeyObject } from "node:crypto";

/** 256-bit random value, base64url. */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // compare against itself so timing does not depend on where they differ
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

// RFC 7636: code_verifier is 43-128 chars of [A-Z a-z 0-9 - . _ ~]
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
// S256 challenge is base64url(sha256) = 43 chars without padding
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;

export function isValidCodeChallenge(challenge: string): boolean {
  return CHALLENGE_RE.test(challenge);
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function verifyPkce(verifier: string | undefined, challenge: string): boolean {
  if (!verifier || !VERIFIER_RE.test(verifier)) return false;
  return safeEqual(pkceChallenge(verifier), challenge);
}

/** A 6-digit sign-in code from the CSPRNG. randomInt rejects out-of-range draws, so every code is equally likely. */
export function generateSignInCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function isSignInCodeShape(value: string): boolean {
  return /^[0-9]{6}$/.test(value);
}

/** HMAC key for sign-in codes, derived from the signing key so a store dump alone cannot test guesses. */
export function deriveCodeKey(privateKey: KeyObject): Buffer {
  const der = privateKey.export({ type: "pkcs8", format: "der" });
  return Buffer.from(hkdfSync("sha256", der, "lab-mcp", "sign-in code v1", 32));
}

/** The stored form of a sign-in code, bound to its pending authorization. */
export function hashSignInCode(key: Buffer, pendingId: string, code: string): string {
  return createHmac("sha256", key).update(`${pendingId}\n${code}`, "utf8").digest("hex");
}
