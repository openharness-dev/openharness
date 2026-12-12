import { test } from "node:test";
import assert from "node:assert/strict";
import { LIMITS, emptyState, expired, forget, start, use } from "./limits.ts";

const T0 = 1_800_000_000_000;
const MIN = 60_000;

test("a third instance closes the least recently used one", () => {
  let s = emptyState();
  for (const [id, t] of [["a", 0], ["b", 1]] as const) {
    const r = start(s, id, T0 + t * MIN);
    assert.ok(r.ok);
    assert.deepEqual(r.evict, []);
    s = r.state;
  }
  const u = use(s, "a", false, T0 + 2 * MIN); // "a" is now the most recent
  assert.ok(u.ok);
  const r = start(u.state, "c", T0 + 3 * MIN);
  assert.ok(r.ok);
  assert.deepEqual(r.evict, ["b"]);
  assert.deepEqual(r.state.instances.map((i) => i.id).sort(), ["a", "c"]);
});

test("idle instances stop counting", () => {
  let s = emptyState();
  for (const id of ["a", "b"]) {
    const r = start(s, id, T0);
    assert.ok(r.ok);
    s = r.state;
  }
  const r = start(s, "c", T0 + LIMITS.idleMs + 1);
  assert.ok(r.ok);
  assert.deepEqual(r.evict, []);
});

test("starts are limited per hour", () => {
  let s = emptyState();
  for (let i = 0; i < LIMITS.startsPerHour; i++) {
    const r = start(s, "p" + i, T0 + i);
    assert.ok(r.ok);
    s = r.state;
  }
  const r = start(s, "over", T0 + 10 * MIN);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.retryAfter, 50 * 60);
  assert.ok(start(s, "later", T0 + 61 * MIN).ok);
});

test("messages are limited per hour; reads are not", () => {
  let s = start(emptyState(), "a", T0).state;
  for (let i = 0; i < LIMITS.messagesPerHour; i++) {
    const r = use(s, "a", true, T0 + i);
    assert.ok(r.ok);
    s = r.state;
  }
  assert.equal(use(s, "a", true, T0 + MIN).ok, false);
  assert.ok(use(s, "a", false, T0 + MIN).ok);
});

test("forget drops an instance that failed to start", () => {
  const s = start(emptyState(), "a", T0).state;
  assert.deepEqual(forget(s, "a").instances, []);
  assert.equal(forget(s, "a").starts.length, 1); // the attempt still counts
});

test("an instance stops counting after its lifetime, however busy", () => {
  let s = emptyState();
  for (const id of ["a", "b"]) {
    const r = start(s, id, T0);
    assert.ok(r.ok);
    s = r.state;
  }
  // Used every 20 minutes, so never idle.
  for (let t = 20; t < LIMITS.lifetimeMs / MIN; t += 20) {
    const u = use(s, "a", false, T0 + t * MIN);
    assert.ok(u.ok);
    s = use(u.state, "b", false, T0 + t * MIN).state;
  }
  assert.equal(s.instances.length, 2);
  // Past the lifetime both are gone, so a new start evicts nothing.
  const r = start(s, "c", T0 + LIMITS.lifetimeMs);
  assert.ok(r.ok);
  assert.deepEqual(r.evict, []);
  assert.deepEqual(r.state.instances.map((i) => i.id), ["c"]);
});

test("expired is true from exactly the lifetime on", () => {
  assert.equal(expired(T0, T0 + LIMITS.lifetimeMs - 1), false);
  assert.equal(expired(T0, T0 + LIMITS.lifetimeMs), true);
});

test("state saved before the lifetime limit still works", () => {
  const old = { instances: [{ id: "a", lastUsed: T0 }], starts: [T0], messages: [] };
  const u = use(old, "a", true, T0 + 10 * MIN);
  assert.ok(u.ok);
  assert.equal(u.state.instances.length, 1);
});

test("only the caller's own instances can be used", () => {
  const mine = start(emptyState(), "pmine", T0).state;
  // Someone else's ID, never started by this caller.
  const other = use(mine, "ptheirs", true, T0 + MIN);
  assert.equal(other.ok, false);
  assert.ok(!other.ok && "notFound" in other && other.notFound);
  // It doesn't count against the caller's message limit either.
  assert.equal(other.state.messages.length, 0);
  assert.ok(use(mine, "pmine", true, T0 + MIN).ok);
});

test("an expired instance is not found", () => {
  const s = start(emptyState(), "a", T0).state;
  const r = use(s, "a", false, T0 + LIMITS.lifetimeMs);
  assert.ok(!r.ok && "notFound" in r && r.notFound);
});
