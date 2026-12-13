import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_CALLBACK, isAllowedRedirectUri, matchRedirectUri } from "../src/oauth/redirect.js";

describe("redirect URI policy", () => {
  it("accepts exactly the claude.ai callback and loopback URIs", () => {
    for (const ok of [
      CLAUDE_CALLBACK,
      "http://localhost/callback",
      "http://localhost:3118/callback",
      "http://127.0.0.1/callback",
      "http://127.0.0.1:65535/callback",
      "http://localhost:8080",
      "http://localhost:1/a/b-c_d.e~f",
    ]) {
      assert.equal(isAllowedRedirectUri(ok), true, ok);
    }
  });

  it("rejects lookalikes and tricks", () => {
    for (const bad of [
      "https://claude.ai.evil.com/api/mcp/auth_callback",
      "https://claude.ai/api/mcp/auth_callback/",
      "https://claude.ai/api/mcp/auth_callback?x=1",
      "https://claude.ai/api/mcp/auth_callback#frag",
      "https://CLAUDE.ai/api/mcp/auth_callback",
      "https://claude.ai:443/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback", // not listed by the docs page
      "http://claude.ai/api/mcp/auth_callback",
      "https://evil.com@claude.ai/api/mcp/auth_callback",
      "https://claude.ai@evil.com/api/mcp/auth_callback",
      "http://localhost.evil.com/callback",
      "http://localhost:80@evil.com/callback",
      "http://user@localhost/callback",
      "http://localhost:3000/callback#frag",
      "http://localhost:3000/callback?next=https://evil.com",
      "http://localhost:0/callback",
      "http://localhost:70000/callback",
      "http://localhost:3000/../evil",
      "http://localhost:3000/a/%2e%2e/b",
      "http://localhost:3000/a%2fb",
      "http://127.0.0.2/callback",
      "http://[::1]/callback",
      "http://0x7f.0.0.1/callback",
      "https://localhost/callback",
      "http://LOCALHOST/callback",
      "http://localhost\\@evil.com/",
      "javascript:alert(1)",
      " http://localhost/callback",
      "http://localhost/callback ",
      "",
      42,
      null,
    ]) {
      assert.equal(isAllowedRedirectUri(bad), false, String(bad));
    }
  });

  it("matches exactly, except the port of loopback URIs", () => {
    const reg = ["http://localhost/callback", CLAUDE_CALLBACK];
    assert.ok(matchRedirectUri("http://localhost:54321/callback", reg));
    assert.ok(matchRedirectUri("http://localhost/callback", reg));
    assert.ok(matchRedirectUri(CLAUDE_CALLBACK, reg));
    assert.ok(!matchRedirectUri("http://localhost:54321/other", reg), "path must match");
    assert.ok(!matchRedirectUri("http://127.0.0.1:54321/callback", reg), "host must match");
    assert.ok(!matchRedirectUri(CLAUDE_CALLBACK, ["http://localhost/callback"]), "claude.ai must be registered");
    assert.ok(!matchRedirectUri("http://localhost:1/callback", ["https://evil.com/callback"]), "unsafe registered URIs never match");
    assert.ok(matchRedirectUri("http://127.0.0.1:9/cb", ["http://127.0.0.1:1234/cb"]));
  });
});
