import { test } from "node:test";
import assert from "node:assert/strict";
import { auditDelivery } from "./soak-checks.mjs";

const expected = ["one", "two"];
const ana = [["a", "one"], ["b", "two"]];
const inspect = (ben) => auditDelivery(expected, { ana, ben }).issues;

test("allows different arrival orders with the same ids and contents", () => {
  assert.deepEqual(inspect([...ana].reverse()), {});
});
test("detects a missing message even if all profiles lost it", () => {
  const result = auditDelivery(expected, { ana: [ana[0]], ben: [ana[0]] });
  assert.equal(result.issues.ana.missing, 1);
  assert.equal(result.issues.ben.missing, 1);
});
test("a duplicate cannot hide a missing message", () => {
  const { ben } = inspect([ana[0], ["c", "one"]]);
  assert.equal(ben.duplicate, 1);
  assert.equal(ben.missing, 1);
});
test("detects same-length corruption and conflicting ids", () => {
  assert.equal(inspect([ana[0], ["b", "too"]]).ben.unexpected, 1);
  assert.equal(inspect([ana[0], ["c", "two"]]).ben.inconsistentId, 1);
  assert.equal(inspect([ana[0], ["a", "two"]]).ben.duplicate, 1);
});
test("refuses empty runs or ambiguous expectations", () => {
  assert.throws(() => auditDelivery([], { ana }));
  assert.throws(() => auditDelivery(expected, {}));
  assert.throws(() => auditDelivery(["one", "one"], { ana }));
});
