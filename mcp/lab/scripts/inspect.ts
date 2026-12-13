// `npm run inspect`: starts the server in test mode (in-memory store, fake
// Lab apps, fake SMTP), gets an access token through the real OAuth flow
// (DCR -> /authorize with PKCE -> code emailed to the fake SMTP server -> code
// page -> consent -> /token), then drives the MCP Inspector CLI against /mcp
// with that token.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Browser, startHarness } from "../test/helpers/harness.js";
import { pkceChallenge, randomToken } from "../src/oauth/crypto.js";

const INSPECTOR = "@modelcontextprotocol/inspector@2.19.0";

function run(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn("npx", ["-y", INSPECTOR, "--cli", ...args], { stdio: ["ignore", "inherit", "inherit"], env });
    child.on("close", (code) => resolve(code ?? 1));
  });
}

async function main(): Promise<void> {
  const h = await startHarness();
  const dir = mkdtempSync(path.join(tmpdir(), "inspect-"));
  try {
    const redirectUri = "http://localhost:33418/callback";
    const reg = await fetch(`${h.baseUrl}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [redirectUri], token_endpoint_auth_method: "none", client_name: "inspect" }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const verifier = randomToken(48);
    const authorize = new URL(`${h.baseUrl}/authorize`);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id,
      redirect_uri: redirectUri,
      code_challenge: pkceChallenge(verifier),
      code_challenge_method: "S256",
      resource: h.mcpUrl,
      state: randomToken(8),
    }).toString();
    const back = await new Browser().authorize(authorize.toString(), h);
    const code = back?.searchParams.get("code");
    if (!code) throw new Error("OAuth flow did not return a code");
    const tok = await fetch(`${h.baseUrl}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, client_id, redirect_uri: redirectUri, code_verifier: verifier }),
    });
    const { access_token } = (await tok.json()) as { access_token: string };
    console.log(`# server ${h.mcpUrl} (test mode); token obtained through DCR + PKCE + emailed code (fake SMTP) + consent\n`);

    const env = { ...process.env, MCP_CATALOG_PATH: path.join(dir, "mcp.json") };
    const common = [h.mcpUrl, "--transport", "http", "--header", `Authorization: Bearer ${access_token}`];
    const calls: [string, string[]][] = [
      ["tools/list", ["--method", "tools/list"]],
      ["tools/call lab_apps limit=2", ["--method", "tools/call", "--tool-name", "lab_apps", "--tool-arg", "limit=2"]],
      ["tools/call football_board", ["--method", "tools/call", "--tool-name", "football_board"]],
    ];
    let failed = 0;
    for (const [label, args] of calls) {
      console.log(`\n## ${label}`);
      const code = await run([...common, ...args], env);
      console.log(`# exit ${code}`);
      if (code !== 0) failed++;
    }
    process.exitCode = failed ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await h.close();
  }
}

void main();
