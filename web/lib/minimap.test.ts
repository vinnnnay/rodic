import assert from "node:assert/strict";
import test from "node:test";

import {
  formatChainage,
  normalizeWindow,
  panWindow,
  parseChainageInput,
  resizeWindow,
  windowFromPixels,
} from "./minimap";

const BOUNDS = { start_m: 0, end_m: 20_000 };

test("windowFromPixels clamps pixels to the package bounds", () => {
  assert.deepEqual(windowFromPixels(-50, 250, 1000, BOUNDS), { start_m: 0, end_m: 5000 });
  assert.deepEqual(windowFromPixels(950, 1050, 1000, BOUNDS), { start_m: 19000, end_m: 20000 });
});

test("windowFromPixels always returns at least 500 m", () => {
  const window = windowFromPixels(500, 501, 1000, BOUNDS);
  assert.ok(window.end_m - window.start_m >= 500);
  assert.ok(window.start_m >= 0);
  assert.ok(window.end_m <= 20_000);
});

test("normalizeWindow keeps the window inside the package", () => {
  const window = normalizeWindow(-2000, 3000, BOUNDS);
  assert.deepEqual(window, { start_m: 0, end_m: 3000 });
});

test("panWindow clamps at both ends", () => {
  assert.deepEqual(panWindow({ start_m: 0, end_m: 5000 }, -100, 1000, BOUNDS), {
    start_m: 0,
    end_m: 5000,
  });
  assert.deepEqual(panWindow({ start_m: 15000, end_m: 20000 }, 100, 1000, BOUNDS), {
    start_m: 15000,
    end_m: 20000,
  });
});

test("resizeWindow enforces the minimum window on each edge", () => {
  assert.deepEqual(resizeWindow({ start_m: 9000, end_m: 12000 }, "start", 0, 1000, BOUNDS), {
    start_m: 0,
    end_m: 12000,
  });
  const resized = resizeWindow({ start_m: 9000, end_m: 12000 }, "end", 455, 1000, BOUNDS);
  assert.equal(resized.start_m, 9000);
  assert.ok(resized.end_m - resized.start_m >= 500);
});

test("chainage formatting and parsing round-trip", () => {
  assert.equal(formatChainage(10_600), "10+600");
  assert.equal(formatChainage(0), "0+000");
  assert.equal(parseChainageInput("10+600"), 10_600);
  assert.equal(parseChainageInput("10600"), 10_600);
  assert.equal(parseChainageInput(""), null);
});
