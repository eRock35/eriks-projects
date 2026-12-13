import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fitResult, SourceClient, SourceError } from "../src/sources.js";

let server: http.Server;
let origin: string;
let other: string;

before(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "https://example.com/" });
      return res.end();
    }
    if (req.url === "/huge") {
      res.writeHead(200, { "content-type": "application/json" });
      const chunk = "a".repeat(64 * 1024);
      res.write('{"x":"');
      for (let i = 0; i < 80; i++) res.write(chunk); // ~5 MB, no content-length
      return res.end('"}');
    }
    if (req.url === "/declared-huge") {
      res.writeHead(200, { "content-type": "application/json", "content-length": String(10 * 1024 * 1024) });
      return res.end("{}");
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, path: req.url }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${port}`;
  other = `http://localhost:${port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

describe("SourceClient", () => {
  const c = new SourceClient();
  it("reads JSON from the fixed origin", async () => {
    const r = (await c.getJson(origin, "/api/x", { query: { a: "1 2", b: undefined }, label: "T" })) as any;
    assert.equal(r.ok, true);
    assert.equal(r.path, "/api/x?a=1+2");
  });

  it("refuses a path that could leave the route", async () => {
    for (const p of ["api/x", "//evil.example.com/x", "/api/../admin", "/a/%2e%2e/b", "/a%2fb", "/a\\b"]) {
      await assert.rejects(c.getJson(origin, p, { label: "T" }), SourceError, p);
    }
  });

  it("does not follow a redirect", async () => {
    await assert.rejects(c.getJson(origin, "/redirect", { label: "T" }), SourceError);
  });

  it("caps the size of an answer", async () => {
    await assert.rejects(c.getJson(origin, "/huge", { label: "T" }), SourceError);
    await assert.rejects(c.getJson(origin, "/declared-huge", { label: "T" }), SourceError);
  });

  it("checks the origin it was given is the origin it asks", async () => {
    const r = (await c.getJson(other, "/api/y", { label: "T" })) as any;
    assert.equal(r.ok, true);
  });
});

describe("fitResult", () => {
  it("leaves a small answer alone", () => {
    assert.deepEqual(fitResult({ a: [1, 2] }), { data: { a: [1, 2] }, truncated: false });
  });
  it("halves the longest list until the answer fits", () => {
    const big = { items: Array.from({ length: 2000 }, (_, i) => ({ i, pad: "x".repeat(40) })), meta: { n: 1 } };
    const r = fitResult(big, 20000);
    assert.equal(r.truncated, true);
    assert.ok(JSON.stringify(r.data).length <= 20000);
    assert.equal((r.data as any).meta.n, 1);
    assert.ok((r.data as any).items.length > 0);
  });
});
