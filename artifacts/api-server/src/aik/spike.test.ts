/**
 * Robotics Lab's LEGO SPIKE version: what the model sends is cleaned into a
 * plan the Studio can show, or dropped without failing the robot.
 * Run with:  pnpm --filter @workspace/api-server test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSpike } from "./pipeline";

test("a SPIKE plan keeps its kit, parts and the indentation of its blocks", () => {
  const p = cleanSpike({ kit: "SPIKE Essential", parts: ["Small Hub"], blocks: ["when program starts", "forever", "\tstart moving forward  "], note: "Press the button." });
  assert.ok(p);
  assert.equal(p.kit, "SPIKE Essential");
  assert.deepEqual(p.parts, ["Small Hub"]);
  assert.deepEqual(p.blocks, ["when program starts", "forever", "  start moving forward"]);
  assert.equal(p.note, "Press the button.");
});

test("an unknown kit becomes SPIKE Prime, and links never survive", () => {
  const p = cleanSpike({ kit: "LEGO", blocks: ["when program starts", "write https://example.com"] });
  assert.equal(p?.kit, "SPIKE Prime");
  assert.equal(p?.blocks[1], "write [link removed]");
  assert.deepEqual(p?.parts, []);
});

test("a missing or empty SPIKE plan is dropped, not an error", () => {
  assert.equal(cleanSpike(undefined), null);
  assert.equal(cleanSpike("blocks"), null);
  assert.equal(cleanSpike({ kit: "SPIKE Prime", blocks: [] }), null);
  assert.equal(cleanSpike({ kit: "SPIKE Prime", blocks: ["   "] }), null);
});
