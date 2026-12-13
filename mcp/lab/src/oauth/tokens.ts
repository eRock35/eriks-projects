// ES256 access tokens. The private key comes from SIGNING_KEY (PKCS#8 PEM or
// a private JWK as JSON); the public half is published at /jwks.json.

import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { SignJWT, calculateJwkThumbprint, exportJWK, jwtVerify, type JWK } from "jose";
import { randomToken } from "./crypto.js";

export const ACCESS_TOKEN_TTL_SEC = 600; // 10 minutes

export interface SigningKeys {
  privateKey: KeyObject;
  publicKey: KeyObject;
  kid: string;
  publicJwk: JWK;
}

export async function loadSigningKey(material: string): Promise<SigningKeys> {
  const text = material.trim();
  let privateKey: KeyObject;
  try {
    privateKey = text.startsWith("{")
      ? createPrivateKey({ key: JSON.parse(text) as import("node:crypto").JsonWebKey, format: "jwk" })
      : createPrivateKey(text.replace(/\\n/g, "\n"));
  } catch {
    // never echo the key material
    throw new Error("SIGNING_KEY is not a valid private key (PKCS#8 PEM or private JWK)");
  }
  if (privateKey.asymmetricKeyType !== "ec" || privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("SIGNING_KEY must be an EC P-256 key for ES256");
  }
  const publicKey = createPublicKey(privateKey);
  const jwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(jwk);
  return { privateKey, publicKey, kid, publicJwk: { ...jwk, kid, alg: "ES256", use: "sig" } };
}

export interface AccessClaims {
  email: string;
  clientId: string;
  familyId: string;
  scope: string;
}

export async function issueAccessToken(
  keys: SigningKeys,
  opts: { issuer: string; audience: string; now: number } & AccessClaims,
): Promise<string> {
  const iat = Math.floor(opts.now / 1000);
  return new SignJWT({
    email: opts.email,
    client_id: opts.clientId,
    scope: opts.scope,
    fid: opts.familyId,
  })
    .setProtectedHeader({ alg: "ES256", kid: keys.kid, typ: "at+jwt" })
    .setIssuer(opts.issuer)
    .setAudience(opts.audience)
    .setSubject(opts.email)
    .setIssuedAt(iat)
    .setExpirationTime(iat + ACCESS_TOKEN_TTL_SEC)
    .setJti(randomToken(16))
    .sign(keys.privateKey);
}

export interface VerifiedAccess extends AccessClaims {
  expiresAt: number; // seconds
  jti: string;
}

/** Verifies signature, alg, typ, issuer, audience and expiry. Throws on any failure. */
export async function verifyAccessToken(
  keys: SigningKeys,
  token: string,
  opts: { issuer: string; audience: string; now: number },
): Promise<VerifiedAccess> {
  const { payload } = await jwtVerify(token, keys.publicKey, {
    issuer: opts.issuer,
    audience: opts.audience,
    algorithms: ["ES256"],
    typ: "at+jwt",
    currentDate: new Date(opts.now),
    requiredClaims: ["exp", "iat", "sub", "jti"],
  });
  const { email, client_id, scope, fid, exp, jti } = payload;
  if (
    typeof email !== "string" ||
    typeof client_id !== "string" ||
    typeof scope !== "string" ||
    typeof fid !== "string" ||
    typeof exp !== "number" ||
    typeof jti !== "string" ||
    payload.sub !== email
  ) {
    throw new Error("access token is missing claims");
  }
  return { email, clientId: client_id, scope, familyId: fid, expiresAt: exp, jti };
}
