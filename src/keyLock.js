/**
 * Per-key async lock.
 * Runs tasks for the same key one after another, so a read then write on the
 * store cannot interleave with another request for that key.
 * Protects a single process only. Multiple instances need atomic store ops.
 */

"use strict";

const tails = new Map(); // key -> promise of the last queued task

function withKeyLock(key, task) {
  const prev = tails.get(key) || Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.catch(() => {});
  tails.set(key, tail);
  tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}

module.exports = { withKeyLock };
