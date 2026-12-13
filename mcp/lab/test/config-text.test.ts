import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig, parseOwnerEmail } from "../src/config.js";

const base = {
  PUBLIC_URL: "https://mcp.example.com/",
  OWNER_EMAIL: " Owner@Example.com ",
  SIGNING_KEY: "key",
};

describe("config", () => {
  it("refuses to start without the settings that keep it closed", () => {
    for (const k of Object.keys(base)) {
      const env = { ...base, [k]: "" };
      assert.throws(() => loadConfig(env), (e: Error) => e instanceof ConfigError && e.message.includes(k), k);
    }
    for (const bad of ["a@b.com, c@d.com", "Owner <owner@example.com>", "owner", "owner@", "a@b.com;c@d.com"]) {
      assert.throws(() => loadConfig({ ...base, OWNER_EMAIL: bad }), ConfigError, bad);
    }
    assert.throws(() => loadConfig({ ...base, SMTP_PORT: "0" }), /SMTP_PORT/);
    assert.throws(() => loadConfig({ ...base, PUBLIC_URL: "http://mcp.example.com" }), /https/);
    assert.throws(() => loadConfig({ ...base, PUBLIC_URL: "https://mcp.example.com/?x=1" }), ConfigError);
    assert.throws(() => loadConfig({ ...base, STORE: "redis" }), ConfigError);
    assert.throws(() => loadConfig({ ...base, COLLECTION_PREFIX: "Bad-Prefix" }), /COLLECTION_PREFIX/);
  });

  it("normalises the issuer and the owner address; SMTP defaults to iCloud with the full address", () => {
    const c = loadConfig(base);
    assert.equal(c.publicUrl, "https://mcp.example.com");
    assert.equal(c.resourceUrl, "https://mcp.example.com/mcp");
    assert.equal(c.ownerEmail, "owner@example.com");
    assert.deepEqual(c.smtp, { host: "smtp.mail.me.com", port: 587, user: "owner@example.com", password: undefined });
    assert.equal(c.store, "firestore");
    assert.equal(c.collectionPrefix, "labmcp_");
  });

  it("SMTP takes SMTP_PASSWORD, or the iCloud connector's IMAP_PASSWORD as it is", () => {
    assert.equal(loadConfig({ ...base, IMAP_PASSWORD: "x" }).smtp.password, "x");
    assert.equal(loadConfig({ ...base, IMAP_PASSWORD: "x", SMTP_PASSWORD: "y" }).smtp.password, "y");
    const c = loadConfig({ ...base, SMTP_PASSWORD: "x", SMTP_USER: "other@example.com", SMTP_HOST: "smtp.example.com", SMTP_PORT: "2525" });
    assert.deepEqual(c.smtp, { host: "smtp.example.com", port: 2525, user: "other@example.com", password: "x" });
  });

  it("each app is a fixed origin; nothing else is accepted", () => {
    const c = loadConfig(base);
    assert.equal(c.sources.lab, "https://challenge.strongtechnicalconsulting.com");
    assert.equal(c.sources.trip, "https://trip.strongtechnicalconsulting.com");
    assert.equal(c.sources.football, "https://footballapp.strongtechnicalconsulting.com");
    assert.equal(c.sources.beer, "https://beer.strongtechnicalconsulting.com");
    assert.equal(c.sources.friction, "https://friction.strongtechnicalconsulting.com");
    assert.equal(c.sources.tripToken, undefined);
    assert.equal(loadConfig({ ...base, LAB_URL: "https://lab.example.com/" }).sources.lab, "https://lab.example.com");
    assert.equal(loadConfig({ ...base, LAB_URL: "http://127.0.0.1:9000" }).sources.lab, "http://127.0.0.1:9000");
    for (const bad of ["http://lab.example.com", "https://lab.example.com/api", "https://u:p@lab.example.com", "https://lab.example.com/?x=1", "ftp://lab.example.com", "nope"]) {
      assert.throws(() => loadConfig({ ...base, LAB_URL: bad }), /LAB_URL/, bad);
    }
  });

  it("TRIP_TOKEN must be a read-only Trip Planner token", () => {
    const ok = "tp_ro_" + "A".repeat(43);
    assert.equal(loadConfig({ ...base, TRIP_TOKEN: ok }).sources.tripToken, ok);
    for (const bad of ["tp_rw_" + "A".repeat(43), "tp_ro_short", "Bearer tp_ro_" + "A".repeat(43), "tp_ro_" + "A".repeat(40) + " x"]) {
      assert.throws(() => loadConfig({ ...base, TRIP_TOKEN: bad }), /TRIP_TOKEN/, bad);
    }
  });

  it("OWNER_EMAIL is one exact address", () => {
    assert.equal(parseOwnerEmail(" Owner@Example.COM "), "owner@example.com");
    assert.throws(() => parseOwnerEmail("owner@example.com,evil@example.com"));
  });
});
