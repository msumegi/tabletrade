import test from "node:test";
import assert from "node:assert/strict";
import { hoursText } from "../format.js";

test("run lengths read in plain words", () => {
  assert.equal(hoursText(0.5), "30 min");
  assert.equal(hoursText(2 / 3), "40 min");
  assert.equal(hoursText(1 / 60), "1 min");
  assert.equal(hoursText(1), "1 hour");
  assert.equal(hoursText(2), "2 hours");
  assert.equal(hoursText(3.3333333333333335), "3.3 hours");
  assert.equal(hoursText(24), "24 hours");
  assert.equal(hoursText(59.9 / 60), "1 hour");
  assert.equal(hoursText(48), "2 days");
  assert.equal(hoursText(168), "7 days");
  assert.ok(!/\d\.\d{2,}/.test(hoursText(3.3333333333333335)));
});
