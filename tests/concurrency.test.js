"use strict";

const { NexusGuard } = require("../src/limiter");

const CASES = [
  ["sliding_window", { limit: 5, windowMs: 60000 }],
  ["fixed_window", { limit: 5, windowMs: 60000 }],
  ["token_bucket", { capacity: 5, refillRate: 1 }],
  ["leaky_bucket", { capacity: 5, drainRate: 1 }],
];

describe("concurrent checks for one key", () => {
  test.each(CASES)("%s allows no more than the limit", async (algorithm, limit) => {
    const guard = new NexusGuard({ algorithm, limit });
    const results = await Promise.all(
      Array.from({ length: 50 }, () => guard.check("client-a"))
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });

  test("a busy key does not block another key", async () => {
    const guard = new NexusGuard({ algorithm: "fixed_window", limit: { limit: 2, windowMs: 60000 } });
    await Promise.all(Array.from({ length: 10 }, () => guard.check("busy")));
    const other = await guard.check("quiet");
    expect(other.allowed).toBe(true);
  });

  test("a store error does not break later checks for the same key", async () => {
    let fail = true;
    const store = {
      get: async () => { if (fail) throw new Error("boom"); return null; },
      set: async () => {},
      del: async () => {},
    };
    const guard = new NexusGuard({ algorithm: "fixed_window", limit: { limit: 2, windowMs: 60000 }, store });
    await expect(guard.check("k")).rejects.toThrow("boom");
    fail = false;
    await expect(guard.check("k")).resolves.toMatchObject({ allowed: true });
  });
});

describe("fixed window with a store that has an atomic increment", () => {
  function atomicStore() {
    const counts = new Map();
    return {
      counts,
      get: jest.fn(async () => { throw new Error("get must not be used"); }),
      set: jest.fn(async () => { throw new Error("set must not be used"); }),
      del: async (k) => { counts.delete(k); },
      atomicIncrWithTTL: jest.fn(async (k) => {
        counts.set(k, (counts.get(k) || 0) + 1);
        return counts.get(k);
      }),
    };
  }

  test("counts each request with one atomic increment and enforces the limit", async () => {
    const store = atomicStore();
    const guard = new NexusGuard({ algorithm: "fixed_window", limit: { limit: 3, windowMs: 60000 }, store });
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await guard.check("k"));
    expect(results.map((r) => r.allowed)).toEqual([true, true, true, false, false]);
    expect(results.map((r) => r.remaining)).toEqual([2, 1, 0, 0, 0]);
    expect(store.atomicIncrWithTTL).toHaveBeenCalledTimes(5);
  });

  test("reset clears the counter", async () => {
    const store = atomicStore();
    const guard = new NexusGuard({ algorithm: "fixed_window", limit: { limit: 1, windowMs: 60000 }, store });
    await guard.check("k");
    expect((await guard.check("k")).allowed).toBe(false);
    await guard.reset("k");
    expect((await guard.check("k")).allowed).toBe(true);
  });
});
