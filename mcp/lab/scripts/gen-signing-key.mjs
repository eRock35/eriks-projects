#!/usr/bin/env node
// Prints a fresh ES256 (EC P-256) private key as PKCS#8 PEM to stdout.
// It never touches the disk; pipe it straight into Secret Manager, e.g.
//   node scripts/gen-signing-key.mjs | gcloud secrets versions add mcp-signing-key --data-file=-
import { generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
process.stdout.write(privateKey.export({ type: "pkcs8", format: "pem" }));
