// The few things every test file here shares: a list of tests, the app
// mounted under /eyeball on a port of its own (the way the lab mounts it),
// a clock the tests move by hand, and a small HTTP helper.

const http = require('http');
const express = require('express');

const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const h = { test, tests, base: '', server: null };

/** fetch against the mounted app: h.call('POST', '/api/x', body, headers) -> { status, body, headers }. */
h.call = async (method, path, body, headers) => {
  const res = await fetch(`${h.base}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = null; }
  return { status: res.status, body: json, text, headers: res.headers };
};

/** Errors the code logs on purpose are kept off the test output while fn runs. */
h.quiet = async (fn) => {
  const was = console.error;
  const seen = [];
  console.error = (...a) => seen.push(a.join(' '));
  try { await fn(seen); } finally { console.error = was; }
  return seen;
};

h.run = async (app) => {
  const host = express();
  host.set('trust proxy', 1);
  host.disable('x-powered-by');
  host.use('/eyeball', app);
  h.server = http.createServer(host).listen(0);
  await new Promise((r) => h.server.once('listening', r));
  h.base = `http://127.0.0.1:${h.server.address().port}/eyeball`;
  let failed = 0;
  for (const t of tests) {
    try { await t.fn(); console.log(`  ok  ${t.name}`); } catch (err) { failed++; console.log(`  FAIL ${t.name}\n       ${String(err && err.stack).split('\n').slice(0, 8).join('\n       ')}`); }
  }
  h.server.close();
  console.log(`\n${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
};

module.exports = h;
