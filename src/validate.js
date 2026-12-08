/**
 * Small checks for limiter options.
 * A missing or non-numeric option must fail at construction time, not turn
 * into NaN comparisons that silently block (or allow) every request.
 */

"use strict";

function requirePositive(name, value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a number > 0 (got ${JSON.stringify(value)})`);
  }
}

module.exports = { requirePositive };
