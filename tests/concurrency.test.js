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
