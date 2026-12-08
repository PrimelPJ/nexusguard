"use strict";

const MemoryStore = require("../src/store/memoryStore");
const TokenBucket = require("../src/algorithms/tokenBucket");
const SlidingWindowCounter = require("../src/algorithms/slidingWindow");
const { FixedWindow, LeakyBucket } = require("../src/algorithms/fixedWindowLeaky");
const { NexusGuard, DEFAULT_LIMITS } = require("../src/limiter");

describe("limit validation", () => {
  const store = new MemoryStore();
  afterAll(() => store.destroy());

  const cases = [
    ["sliding_window", SlidingWindowCounter, { limit: 5, windowMs: 1000 }, ["limit", "windowMs"]],
    ["fixed_window", FixedWindow, { limit: 5, windowMs: 1000 }, ["limit", "windowMs"]],
    ["token_bucket", TokenBucket, { capacity: 5, refillRate: 1 }, ["capacity", "refillRate"]],
    ["leaky_bucket", LeakyBucket, { capacity: 5, drainRate: 1 }, ["capacity", "drainRate"]],
  ];

  describe.each(cases)("%s", (_name, Algo, good, fields) => {
    test("accepts valid options", () => {
      expect(() => new Algo(good, store)).not.toThrow();
    });

    test("rejects missing options object", () => {
      expect(() => new Algo(undefined, store)).toThrow(/must be a number > 0/);
    });

    test.each([undefined, null, "abc", NaN, Infinity, 0, -1])("rejects %p", (bad) => {
      for (const field of fields) {
        expect(() => new Algo({ ...good, [field]: bad }, store)).toThrow(new RegExp(`${field} must be a number > 0`));
      }
    });
  });

  test("the old `max` option name is rejected instead of blocking everything", () => {
    expect(() => new NexusGuard({ algorithm: "sliding_window", limit: { max: 100, windowMs: 1000 }, store }))
      .toThrow(/limit must be a number > 0/);
  });

  test("DEFAULT_LIMITS can be used to build every algorithm", () => {
    for (const [algorithm, limit] of Object.entries(DEFAULT_LIMITS)) {
      expect(() => new NexusGuard({ algorithm, limit, store })).not.toThrow();
    }
  });

  test("a valid limiter still allows then blocks", async () => {
    const guard = new NexusGuard({ algorithm: "fixed_window", limit: { limit: 2, windowMs: 60000 }, store });
    expect((await guard.check("v")).allowed).toBe(true);
    expect((await guard.check("v")).allowed).toBe(true);
    expect((await guard.check("v")).allowed).toBe(false);
  });
});
