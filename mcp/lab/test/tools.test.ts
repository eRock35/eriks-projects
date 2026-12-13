// The tools, through a real MCP client over an in-memory transport, against
// the fake Lab apps. Checks what each tool asks for, what it hands back, that
// bad input never reaches an app, and that nothing but GET is ever sent.

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { buildMcpServer, TOOL_NAMES } from "../src/mcp.js";
import { createLogger } from "../src/log.js";
import { SourceClient } from "../src/sources.js";
import type { Sources } from "../src/config.js";
import { startFakeApps, TRIP_TOKEN, type FakeApps } from "./helpers/fake-apps.js";

let apps: FakeApps;
const logs: string[] = [];

function sources(withToken = true): Sources {
  const o = apps.origin;
  return { lab: o, trip: o, football: o, beer: o, friction: o, tripToken: withToken ? TRIP_TOKEN : undefined };
}

async function connect(src: Sources = sources()) {
  const server = buildMcpServer(
    { sources: src, client: new SourceClient() },
    createLogger((line) => logs.push(line)),
    { email: "owner@example.com", clientId: "c" },
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(b);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const first = r.content[0];
  const textOut = first?.type === "text" ? first.text : "";
  let json: any = undefined;
  try {
    json = JSON.parse(textOut);
  } catch {
    /* error text */
  }
  return { isError: r.isError === true, text: textOut, json };
}

before(async () => {
  apps = await startFakeApps();
});
after(async () => {
  await apps.close();
});

describe("tool list", () => {
  it("offers exactly the read tools, every one marked read-only", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [...TOOL_NAMES].sort());
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true, t.name);
      assert.notEqual(t.annotations?.destructiveHint, true, t.name);
    }
    for (const word of ["create", "update", "delete", "add", "write", "vote", "send", "post"]) {
      assert.ok(!tools.some((t) => t.name.split("_").includes(word)), `no ${word} tool`);
    }
  });
});

describe("Lab tools", () => {
  it("lab_apps lists, filters and drops display-only fields; never mints a visitor cookie", async () => {
    const client = await connect();
    apps.requests.length = 0;
    const all = await call(client, "lab_apps");
    assert.equal(all.isError, false, all.text);
    assert.equal(all.json.apps.length, 3);
    assert.equal(all.json.apps[0].slug, "trek", "newest first");
    assert.equal(all.json.apps[0].votes, 3);
    assert.equal(all.json.apps[0].color, undefined);
    const req = apps.requests.find((r) => r.path === "/api/lab");
    assert.equal(req?.headers.origin, "https://strongtechnicalconsulting.com");
    assert.equal(req?.headers.cookie, undefined);

    const live = await call(client, "lab_apps", { live: true, status: "testing" });
    assert.deepEqual(live.json.apps.map((a: any) => a.slug), ["trek"]);
    const q = await call(client, "lab_apps", { query: "book" });
    assert.deepEqual(q.json.apps.map((a: any) => a.slug), ["chapter"]);
  });

  it("lab_app gives one app with its address, without per-visitor fields", async () => {
    const client = await connect();
    const r = await call(client, "lab_app", { slug: "chapter" });
    assert.equal(r.isError, false, r.text);
    const app = r.json.app ?? r.json;
    assert.equal(app.name, "Chapter");
    assert.equal(app.address, `${apps.origin}/chapter/`);
    for (const k of ["color", "color2", "myVote", "split", "splitAt"]) assert.equal(app[k], undefined, k);
    const missing = await call(client, "lab_app", { slug: "nope" });
    assert.equal(missing.isError, true);
  });

  it("leaderboard and AI spend read their routes", async () => {
    const client = await connect();
    assert.equal((await call(client, "lab_leaderboard")).json.leader, "chapter");
    assert.equal((await call(client, "lab_ai_spend")).json.claude.cap, 25);
  });
});

describe("Trip Planner tools", () => {
  it("use the read-only token as a Bearer header", async () => {
    const client = await connect();
    apps.requests.length = 0;
    const list = await call(client, "trips_list");
    assert.equal(list.isError, false, list.text);
    assert.equal(list.json.trips[0].id, "lisbon1");
    const one = await call(client, "trip_get", { id: "lisbon1" });
    assert.equal(one.json.name, "Lisbon");
    for (const r of apps.requests) assert.equal(r.headers.authorization, `Bearer ${TRIP_TOKEN}`);
    const gone = await call(client, "trip_get", { id: "other" });
    assert.equal(gone.isError, true);
  });

  it("without a token, say how to connect Trip Planner and call nothing", async () => {
    const client = await connect(sources(false));
    apps.requests.length = 0;
    const r = await call(client, "trips_list");
    assert.equal(r.isError, true);
    assert.match(r.text, /Assistant access/);
    assert.match(r.text, /TRIP_TOKEN/);
    assert.equal(apps.requests.length, 0);
  });

  it("the token never appears in an answer or a log line", async () => {
    const client = await connect();
    await call(client, "trips_list");
    apps.override.set("/api/assistant/v1/trips", [500, { error: "boom" }]);
    const r = await call(client, "trips_list");
    apps.override.clear();
    assert.equal(r.isError, true);
    assert.ok(!r.text.includes(TRIP_TOKEN));
    assert.ok(!logs.join("\n").includes(TRIP_TOKEN));
  });
});

describe("football, Hopscotch and Friction tools", () => {
  it("read their routes", async () => {
    const client = await connect();
    assert.equal((await call(client, "football_board")).json.weekKey, "2026-12-08");
    assert.deepEqual((await call(client, "football_scores")).json.games, []);
    assert.equal((await call(client, "football_record")).json.wins, 30);
    assert.equal((await call(client, "football_team", { team: "uga" })).json.record, "11-1");
    apps.requests.length = 0;
    const s = await call(client, "breweries_search", { near: "Asheville, NC", type: "micro", limit: 5 });
    assert.equal(s.json.breweries[0].name, "Wicked Weed");
    const q = apps.requests[0]!.query;
    assert.equal(q.get("near"), "Asheville, NC");
    assert.equal(q.get("type"), "micro");
    assert.equal(q.get("perPage"), "5");
    assert.equal((await call(client, "brewery_get", { id: "b1" })).json.brewery.id, "b1");
    apps.requests.length = 0;
    await call(client, "brewery_crowd", { name: "Wicked Weed & Co" });
    assert.equal(apps.requests[0]!.query.get("name"), "Wicked Weed & Co");
    assert.equal((await call(client, "friction_spikes")).isError, false);
    assert.equal((await call(client, "friction_board")).json.rows[0].title, "Problem");
  });

  it("breweries_search needs a place or a name", async () => {
    const client = await connect();
    assert.equal((await call(client, "breweries_search", {})).isError, true);
  });
});

describe("input validation", () => {
  it("rejects bad arguments before any app is asked", async () => {
    const client = await connect();
    apps.requests.length = 0;
    const bad: [string, Record<string, unknown>][] = [
      ["lab_app", { slug: "../api/lab" }],
      ["lab_app", { slug: "Chapter" }],
      ["lab_app", {}],
      ["lab_apps", { limit: 0 }],
      ["lab_apps", { limit: 201 }],
      ["lab_apps", { status: "secret" }],
      ["trip_get", { id: "a/b" }],
      ["trip_get", { id: "../../admin" }],
      ["football_team", { team: "UGA" }],
      ["football_team", { team: "uga/../../x" }],
      ["brewery_get", { id: "b1?x=1" }],
      ["breweries_search", { near: "x".repeat(201) }],
      ["breweries_search", { near: "a\r\nb" }],
      ["breweries_search", { near: "Asheville", limit: 51 }],
      ["breweries_search", { near: "Asheville", type: "closed" }],
      ["brewery_crowd", { name: "" }],
    ];
    for (const [name, args] of bad) {
      const r = await call(client, name, args);
      assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
    }
    assert.equal(apps.requests.length, 0, "no app reached");
  });

  it("only ever sends GET", () => {
    assert.deepEqual([...apps.methods], ["GET"]);
  });
});

describe("answers from the apps", () => {
  it("an app that is down is a sentence, not a crash", async () => {
    const client = await connect();
    apps.override.set("/api/board", [503, { error: "down" }]);
    const r = await call(client, "football_board");
    apps.override.delete("/api/board");
    assert.equal(r.isError, true);
    assert.ok(r.text.length > 0 && r.text.length < 300);
  });

  it("a non-JSON answer is refused", async () => {
    const client = await connect();
    apps.override.set("/api/record", [200, "<html>login</html>", "text/html"]);
    const r = await call(client, "football_record");
    apps.override.delete("/api/record");
    assert.equal(r.isError, true);
  });
});
