import assert from "node:assert/strict";
import { test } from "node:test";

import { nearestPassed, releaseDecision } from "./release-due.ts";

test("the nearest of several passed commits is the base", () => {
  assert.equal(nearestPassed(["c", "b", "a"], new Set(["a", "b"])), "b");
});

test("there is no base when no earlier commit passed", () => {
  assert.equal(nearestPassed(["b", "a"], new Set(["x"])), null);
});

const base = (version: string) => ({ sha: "0123456789abcdef", version });

test("a version higher than the newest release and the base is due", () => {
  assert.equal(releaseDecision({ version: "0.10.0", newestRelease: "0.9.0", base: base("0.9.0") }).due, true);
});

test("a version not higher than the newest release is not due", () => {
  for (const version of ["0.9.0", "0.10.0"]) {
    assert.equal(releaseDecision({ version, newestRelease: "0.10.0", base: base("0.8.0") }).due, false, version);
  }
});

test("a version not higher than at the base is not due", () => {
  for (const version of ["0.9.0", "0.10.0"]) {
    assert.equal(releaseDecision({ version, newestRelease: "0.8.0", base: base("0.10.0") }).due, false, version);
  }
});

test("without a base only the newest release counts", () => {
  assert.equal(releaseDecision({ version: "0.10.0", newestRelease: "0.9.0", base: null }).due, true);
  assert.equal(releaseDecision({ version: "0.9.0", newestRelease: "0.9.0", base: null }).due, false);
});

test("without a release only the base counts", () => {
  assert.equal(releaseDecision({ version: "0.10.0", newestRelease: null, base: base("0.9.0") }).due, true);
  assert.equal(releaseDecision({ version: "0.9.0", newestRelease: null, base: base("0.9.0") }).due, false);
});

test("the reason names the versions it compared", () => {
  assert.equal(
    releaseDecision({ version: "0.9.0", newestRelease: "0.10.0", base: null }).reason,
    "0.9.0 is not higher than the newest release 0.10.0",
  );
  assert.equal(
    releaseDecision({ version: "0.9.0", newestRelease: "0.8.0", base: base("0.9.0") }).reason,
    "0.9.0 is not higher than 0.9.0 at 0123456, the last commit that passed the checks",
  );
});
