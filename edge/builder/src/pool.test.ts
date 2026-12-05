import { test } from "node:test";
import assert from "node:assert/strict";
import { poolSize, slotFor, DEFAULT_POOL_SIZE } from "./pool.ts";

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

test("pool size falls back to the default on bad input", () => {
  assert.equal(poolSize(undefined), DEFAULT_POOL_SIZE);
  assert.equal(poolSize("abc"), DEFAULT_POOL_SIZE);
  assert.equal(poolSize("0"), DEFAULT_POOL_SIZE);
  assert.equal(poolSize("99"), DEFAULT_POOL_SIZE);
  assert.equal(poolSize("3"), 3);
});

test("the same request always gets the same slot", async () => {
  const a = await slotFor(enc('{"os":"linux"}'), 4);
  assert.equal(await slotFor(enc('{"os":"linux"}'), 4), a);
  assert.ok(a >= 0 && a < 4);
});

test("requests spread over the pool", async () => {
  const seen = new Set<number>();
  for (let i = 0; i < 64; i++) seen.add(await slotFor(enc("spec " + i), 4));
  assert.equal(seen.size, 4);
});

test("a pool of one always gives slot 0", async () => {
  assert.equal(await slotFor(enc("x"), 1), 0);
});
