const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync("app.js", "utf8");
const start = source.indexOf("  const SESSION_IDLE_LIMIT_MS=");
const end = source.indexOf("  function showLoading(", start);
assert.ok(start >= 0 && end > start, "session guard source is present");
const guardSource = source.slice(start, end);

function createHarness(options = {}) {
  const clock = options.clock || { now: 1_000_000 };
  const storage = options.storage || new Map();
  const bus = options.bus || [];
  const docEvents = {};
  const winEvents = {};
  let logoutCount = 0;

  class FakeDate extends Date {
    static now() { return clock.now; }
  }

  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); }
  };

  function makeNode() {
    return {
      open: false,
      style: {},
      textContent: "",
      addEventListener() {},
      querySelector() { return makeNode(); },
      showModal() { this.open = true; },
      close() { this.open = false; }
    };
  }

  const document = {
    hidden: false,
    body: { appendChild() {} },
    createElement: makeNode,
    addEventListener(name, callback) { docEvents[name] = callback; }
  };
  const window = {
    addEventListener(name, callback) { winEvents[name] = callback; }
  };

  let channel;
  class FakeBroadcastChannel {
    constructor() {
      this.onmessage = null;
      bus.push(this);
      if (!channel) channel = this;
    }
    postMessage(message) {
      for (const peer of bus) {
        if (peer !== this && peer.onmessage) peer.onmessage({ data: message });
      }
    }
    close() {}
  }

  const context = {
    document,
    window,
    localStorage,
    BroadcastChannel: options.disableBroadcast ? undefined : FakeBroadcastChannel,
    Date: FakeDate,
    setInterval() { return 1; },
    clearInterval() {},
    session: { user: { id: "test-user" } },
    db: { rpc: async () => ({ data: true, error: null }) },
    logout() { logoutCount += 1; }
  };

  vm.runInNewContext(
    guardSource + "; globalThis.__sessionTest = { startSessionGuard, sessionGuardTick, recordSessionActivity, getWarning: () => sessionWarningDialog, keys: SESSION_KEYS };",
    context
  );

  return {
    api: context.__sessionTest,
    clock,
    storage,
    docEvents,
    winEvents,
    get logoutCount() { return logoutCount; },
    get channel() { return channel; }
  };
}

test("session guard uses three-minute idle, thirty-second warning, and eight-hour absolute limits", () => {
  assert.match(guardSource, /SESSION_IDLE_LIMIT_MS\s*=\s*180000/);
  assert.match(guardSource, /SESSION_WARNING_MS\s*=\s*30000/);
  assert.match(guardSource, /SESSION_MAX_AGE_MS\s*=\s*28800000/);
});

test("warning appears at two minutes thirty seconds and idle logout occurs at three minutes", () => {
  const h = createHarness();
  h.api.startSessionGuard({ user: { id: "test-user" } });
  h.clock.now += 150_000;
  h.api.sessionGuardTick();
  assert.equal(h.api.getWarning().open, true);
  h.clock.now += 30_000;
  h.api.sessionGuardTick();
  assert.equal(h.logoutCount, 1);
});

test("real user activity resets the idle countdown", () => {
  const h = createHarness();
  h.api.startSessionGuard({ user: { id: "test-user" } });
  h.clock.now += 120_000;
  h.api.recordSessionActivity();
  h.clock.now += 120_000;
  h.api.sessionGuardTick();
  assert.equal(h.logoutCount, 0);
  h.clock.now += 60_000;
  h.api.sessionGuardTick();
  assert.equal(h.logoutCount, 1);
});

test("absolute session limit logs out an active user after eight hours", () => {
  const h = createHarness();
  h.api.startSessionGuard({ user: { id: "test-user" } });
  h.clock.now += 28_800_000;
  h.api.sessionGuardTick();
  assert.equal(h.logoutCount, 1);
});

test("activity in one tab refreshes the idle timer in another tab", () => {
  const clock = { now: 5_000_000 };
  const storage = new Map();
  const bus = [];
  const a = createHarness({ clock, storage, bus });
  const b = createHarness({ clock, storage, bus });
  a.api.startSessionGuard({ user: { id: "test-user" } });
  b.api.startSessionGuard({ user: { id: "test-user" } });
  clock.now += 120_000;
  a.api.recordSessionActivity();
  clock.now += 120_000;
  b.api.sessionGuardTick();
  assert.equal(b.logoutCount, 0);
  clock.now += 60_000;
  b.api.sessionGuardTick();
  assert.equal(b.logoutCount, 1);
});

test("storage events provide cross-tab activity fallback without BroadcastChannel", () => {
  const clock = { now: 7_000_000 };
  const storage = new Map();
  const a = createHarness({ clock, storage, disableBroadcast: true });
  const b = createHarness({ clock, storage, disableBroadcast: true });
  a.api.startSessionGuard({ user: { id: "test-user" } });
  b.api.startSessionGuard({ user: { id: "test-user" } });
  clock.now += 120_000;
  a.api.recordSessionActivity();
  b.winEvents.storage({ key: b.api.keys.activity, newValue: storage.get(b.api.keys.activity) });
  clock.now += 120_000;
  b.api.sessionGuardTick();
  assert.equal(b.logoutCount, 0);
  clock.now += 60_000;
  b.api.sessionGuardTick();
  assert.equal(b.logoutCount, 1);
});

test("a logout broadcast logs out peer tabs", () => {
  const clock = { now: 9_000_000 };
  const bus = [];
  const a = createHarness({ clock, bus });
  const b = createHarness({ clock, bus });
  a.api.startSessionGuard({ user: { id: "test-user" } });
  b.api.startSessionGuard({ user: { id: "test-user" } });
  a.channel.postMessage({ type: "logout", userId: "test-user" });
  assert.equal(b.logoutCount, 1);
});


test("server session migrations stage registry first and activate enforcement separately", () => {
  const registry = fs.readFileSync("supabase/migrations/20261225143000_server_session_enforcement.sql", "utf8");
  const activation = fs.readFileSync("supabase/migrations/20261225144000_activate_server_session_enforcement.sql", "utf8");
  assert.ok(registry.includes("auth_session_registry"));
  assert.ok(registry.includes("auth.jwt()"));
  assert.ok(registry.includes("session_id"));
  assert.ok(registry.includes("interval '5 minutes'"));
  assert.ok(registry.includes("interval '8 hours'"));
  assert.ok(registry.includes("private.is_current_session_active"));
  assert.ok(!registry.includes("pgrst.db_pre_request"));
  assert.ok(activation.includes("pgrst.db_pre_request"));
  assert.ok(activation.includes("pg_advisory_xact_lock_shared"));
  assert.ok(activation.includes("pg_advisory_xact_lock("));
  assert.ok(activation.includes("notify pgrst"));
  assert.ok(activation.includes("ALTER POLICY"));
});

test("Vercel and service-role Edge endpoints independently validate the user session", () => {
  for (const path of [
    "api/assistant.js",
    "api/push.js",
    "supabase/functions/employee-attendance/index.ts",
    "supabase/functions/hr-create-employee/index.ts"
  ]) {
    const code = fs.readFileSync(path, "utf8");
    assert.match(code, /is_current_session_active/, path + " must validate active sessions");
  }
});

test("logout waits for outstanding Supabase writes and revokes the current session", () => {
  assert.match(source, /waitForPendingApiRequests/);
  assert.match(source, /pendingApiRequests/);
  assert.match(source, /revoke_current_session/);
});
