/**
 * Fixed Window Counter
 * ====================
 * Simplest algorithm — used as a baseline / fallback.
 * Counts requests in fixed time buckets. Cheapest to implement.
 * Known issue: allows 2x burst at window boundaries.
 */

"use strict";

const { withKeyLock } = require("../keyLock");
const { requirePositive } = require("../validate");

class FixedWindow {
  constructor({ limit, windowMs } = {}, store) {
    requirePositive("limit", limit);
    requirePositive("windowMs", windowMs);
    this.limit = limit;
    this.windowMs = windowMs;
    this.store = store;
    this.name = "fixed_window";
  }

  check(key) {
    return withKeyLock(`${this.name}:${key}`, () => this._check(key));
  }

  async _check(key) {
    const now = Date.now();
    const window = Math.floor(now / this.windowMs);
    const storeKey = `fw:${key}:${window}`;

    // A store that can increment in one step (RedisStore) is used for it, so
    // several instances sharing the store cannot all read the same count.
    // The key lock only protects a single process.
    if (typeof this.store.atomicIncrWithTTL === "function") {
      const used = await this.store.atomicIncrWithTTL(storeKey, this.windowMs + 1000);
      const resetAt = (window + 1) * this.windowMs;
      if (used <= this.limit) {
        return {
          allowed: true,
          remaining: this.limit - used,
          retryAfter: 0,
          windowResetAt: resetAt,
          algorithm: this.name,
        };
      }
      return {
        allowed: false,
        remaining: 0,
        retryAfter: resetAt - now,
        windowResetAt: resetAt,
        algorithm: this.name,
      };
    }

    const data = await this.store.get(storeKey);
    const count = data ? data.count : 0;

    if (count < this.limit) {
      await this.store.set(storeKey, { count: count + 1 }, this.windowMs + 1000);
      return {
        allowed: true,
        remaining: this.limit - count - 1,
        retryAfter: 0,
        windowResetAt: (window + 1) * this.windowMs,
        algorithm: this.name,
      };
    }

    const resetAt = (window + 1) * this.windowMs;
    return {
      allowed: false,
      remaining: 0,
      retryAfter: resetAt - now,
      windowResetAt: resetAt,
      algorithm: this.name,
    };
  }

  async reset(key) {
    const window = Math.floor(Date.now() / this.windowMs);
    await this.store.del(`fw:${key}:${window}`);
  }
}

/**
 * Leaky Bucket
 * ============
 * Models a bucket with a hole: requests fill the bucket, and they drain
 * (are processed) at a fixed rate. Excess overflows (is rejected).
 *
 * Guarantees a perfectly smooth output rate — ideal for protecting
 * downstream services from spikes.
 *
 * Key difference from Token Bucket:
 *   - Token Bucket: controls AVERAGE rate, allows bursts up to capacity
 *   - Leaky Bucket: controls INSTANTANEOUS rate, no bursts allowed
 */
class LeakyBucket {
  /**
   * @param {object} opts
   * @param {number} opts.capacity  - Max queue depth (bucket size)
   * @param {number} opts.drainRate - Requests drained per second
   * @param {object} store
   */
  constructor({ capacity, drainRate } = {}, store) {
    requirePositive("capacity", capacity);
    requirePositive("drainRate", drainRate);
    this.capacity = capacity;
    this.drainRate = drainRate;        // requests/second drained
    this.drainIntervalMs = 1000 / drainRate;
    this.store = store;
    this.name = "leaky_bucket";
  }

  check(key) {
    return withKeyLock(`${this.name}:${key}`, () => this._check(key));
  }

  async _check(key) {
    const storeKey = `lb:${key}`;
    const now = Date.now();

    const existing = await this.store.get(storeKey);

    let queue, lastDrain;
    if (!existing) {
      queue = 0;
      lastDrain = now;
    } else {
      queue = existing.queue;
      lastDrain = existing.lastDrain;
    }

    // Drain the bucket based on elapsed time
    const elapsed = now - lastDrain; // ms
    const drained = Math.floor((elapsed / 1000) * this.drainRate);
    if (drained > 0) {
      queue = Math.max(0, queue - drained);
      // Only move lastDrain forward by the time the drained requests used up,
      // so the leftover fraction counts towards the next drain.
      lastDrain += drained * this.drainIntervalMs;
    }
    if (queue === 0) lastDrain = now; // an empty bucket has nothing to carry over

    if (queue < this.capacity) {
      queue += 1;
      await this.store.set(storeKey, { queue, lastDrain });
      return {
        allowed: true,
        remaining: this.capacity - queue,
        retryAfter: 0,
        queueDepth: queue,
        algorithm: this.name,
      };
    } else {
      await this.store.set(storeKey, { queue, lastDrain });
      const retryAfter = Math.ceil(this.drainIntervalMs);
      return {
        allowed: false,
        remaining: 0,
        retryAfter,
        queueDepth: queue,
        algorithm: this.name,
      };
    }
  }

  async reset(key) {
    await this.store.del(`lb:${key}`);
  }
}

module.exports = { FixedWindow, LeakyBucket };
