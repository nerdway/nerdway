import { test } from "node:test";
import assert from "node:assert/strict";

import { MERGE_METHODS, mergeMethodOf } from "./merge-method.ts";

test("without the key the method is merge, and it is no configured one", () => {
  assert.deepEqual(mergeMethodOf({ tracker: "github" }), { method: "merge", configured: false });
  assert.deepEqual(mergeMethodOf({ pr: { base_branch: "develop" } }), { method: "merge", configured: false });
});

test("a method in the config is the configured one, merge included", () => {
  assert.deepEqual(mergeMethodOf({ pr: { merge_method: "squash" } }), { method: "squash", configured: true });
  assert.deepEqual(mergeMethodOf({ pr: { merge_method: "rebase" } }), { method: "rebase", configured: true });
  assert.deepEqual(mergeMethodOf({ pr: { merge_method: "merge" } }), { method: "merge", configured: true });
});

test("the methods are the ones the config accepts", () => {
  assert.deepEqual([...MERGE_METHODS], ["merge", "squash", "rebase"]);
});
