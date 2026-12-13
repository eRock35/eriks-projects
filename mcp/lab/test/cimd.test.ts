import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CimdResolver, parseCimdUrl, CIMD_MAX_BYTES, CIMD_TIMEOUT_MS } from "../src/oauth/cimd.js";
import { guardedHttpsGet, guardedLookup, isPublicAddress, type SmallFetch } from "../src/oauth/netguard.js";

const URL1 = "https://client.example.com/oauth/metadata.json";
const doc = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    client_id: URL1,
    client_name: "Example",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    token_endpoint_auth_method: "none",
    ...over,
  });

function fakeFetch(responses: Record<string, { status?: number; contentType?: string; body: string }>) {
  const calls: { url: string; maxBytes: number; timeoutMs: number }[] = [];
  const f: SmallFetch = async (url, opts) => {
    calls.push({ url: url.toString(), ...opts });
    const r = responses[url.toString()];
    if (!r) throw new Error("ENOTFOUND");
    return { status: r.status ?? 200, contentType: r.contentType ?? "application/json", body: r.body };
  };
  return { f, calls };
}

describe("CIMD client_id URLs", () => {
  it("accepts https URLs with a path on a public-looking host", () => {
    assert.ok(parseCimdUrl(URL1));
    assert.ok(parseCimdUrl("https://claude.ai/oauth/claude-code-client-metadata"));
  });
  it("rejects SSRF-prone or malformed client_ids", () => {
    for (const bad of [
      "http://client.example.com/meta.json",
      "https://client.example.com/",
      "https://client.example.com",
      "https://127.0.0.1/meta.json",
      "https://[::1]/meta.json",
      "https://169.254.169.254/latest/meta-data",
      "https://2130706433/meta.json",
      "https://0x7f000001/meta.json",
      "https://localhost/meta.json",
      "https://foo.localhost/meta.json",
      "https://metadata/computeMetadata",
      "https://user:pass@client.example.com/meta.json",
      "https://client.example.com:8443/meta.json",
      "https://client.example.com/meta.json#frag",
      "https://client.example.com/a/../meta.json",
      "https://CLIENT.example.com/meta.json",
      "dcr_abc",
    ]) {
      assert.equal(parseCimdUrl(bad), null, bad);
    }
  });
});

describe("CIMD resolver", () => {
  it("fetches with a size cap and short timeout, validates and caches", async () => {
    let t = 0;
    const { f, calls } = fakeFetch({ [URL1]: { body: doc() } });
    const r = new CimdResolver(f, () => t);
    const c = await r.resolve(URL1);
    assert.deepEqual(c.redirectUris, ["https://claude.ai/api/mcp/auth_callback"]);
    assert.equal(calls[0]?.maxBytes, CIMD_MAX_BYTES);
    assert.ok(CIMD_TIMEOUT_MS <= 5000);
    await r.resolve(URL1);
    assert.equal(calls.length, 1, "cached");
    t += 6 * 60 * 1000;
    await r.resolve(URL1);
    assert.equal(calls.length, 2, "cache expires");
  });

  it("rejects mismatched client_id, secrets, confidential clients, bad redirect URIs, non-JSON and errors", async () => {
    const cases: [string, { status?: number; contentType?: string; body: string }][] = [
      ["client_id mismatch", { body: doc({ client_id: "https://evil.example.com/meta.json" }) }],
      ["confidential", { body: doc({ token_endpoint_auth_method: "client_secret_basic" }) }],
      ["secret", { body: doc({ client_secret: "x" }) }],
      ["no redirect", { body: doc({ redirect_uris: [] }) }],
      ["only evil redirect", { body: doc({ redirect_uris: ["https://evil.example.com/cb"] }) }],
      ["html", { contentType: "text/html", body: "<html></html>" }],
      ["bad json", { body: "{nope" }],
      ["404", { status: 404, body: "" }],
      ["redirect", { status: 302, body: "" }],
      ["array", { body: "[]" }],
    ];
    for (const [name, resp] of cases) {
      const { f } = fakeFetch({ [URL1]: resp });
      await assert.rejects(new CimdResolver(f).resolve(URL1), /./, name);
    }
    const { f, calls } = fakeFetch({});
    await assert.rejects(new CimdResolver(f).resolve("https://127.0.0.1/meta.json"));
    assert.equal(calls.length, 0, "IP literal never fetched");
    await assert.rejects(new CimdResolver(f).resolve(URL1), /could not be fetched/);
  });

  it("keeps only allowed redirect URIs from the document", async () => {
    const { f } = fakeFetch({
      [URL1]: { body: doc({ redirect_uris: ["https://evil.example.com/cb", "http://localhost/callback"] }) },
    });
    assert.deepEqual((await new CimdResolver(f).resolve(URL1)).redirectUris, ["http://localhost/callback"]);
  });
});

describe("network guard", () => {
  it("classifies addresses", () => {
    for (const a of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "142.250.1.1"]) assert.ok(isPublicAddress(a), a);
    for (const a of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12:3456::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "64:ff9b::a9fe:a9fe",
      "not-an-ip",
    ]) {
      assert.equal(isPublicAddress(a), false, a);
    }
  });

  it("fails the connection when DNS returns any private address (rebinding)", async () => {
    const resolveTo = (addrs: string[]) =>
      guardedLookup((_h, _o, cb) => cb(null, addrs.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))));
    const run = (lookup: ReturnType<typeof guardedLookup>) =>
      new Promise<{ err: NodeJS.ErrnoException | null; addr: unknown }>((resolve) =>
        lookup("x.example.com", {}, (err, addr) => resolve({ err, addr })),
      );
    assert.equal((await run(resolveTo(["93.184.215.14"]))).err, null);
    assert.equal((await run(resolveTo(["93.184.215.14", "10.0.0.1"]))).err?.code, "EADDRNOTALLOWED");
    assert.equal((await run(resolveTo(["169.254.169.254"]))).err?.code, "EADDRNOTALLOWED");
    assert.equal((await run(resolveTo([]))).err?.code, "EADDRNOTALLOWED");
  });

  it("guardedHttpsGet refuses http and IP literals before any network use", async () => {
    const opts = { maxBytes: 1024, timeoutMs: 1000 };
    await assert.rejects(guardedHttpsGet(new URL("http://example.com/x"), opts), /https only/);
    await assert.rejects(guardedHttpsGet(new URL("https://127.0.0.1/x"), opts), /IP literals/);
    await assert.rejects(guardedHttpsGet(new URL("https://[::1]/x"), opts), /IP literals/);
  });
});
