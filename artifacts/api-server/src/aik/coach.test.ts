/**
 * Robotics Lab helpers: the step-aware "I'm stuck" coach and the photo check.
 * Run with:  pnpm --filter @workspace/api-server test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { robotCoachPrompt, validateInput, getMode, type RobotCoachStep } from "./modes";
import { leaksBlocks, readBuildCheck } from "./pipeline";

const robot = { name: "Snack Scout", job: "stops before it bumps", kit: "spike_prime" as const, parts: ["Large Hub", "distance sensor on port C"] };
const code = (hints: number): RobotCoachStep => ({
  robot,
  phase: "code",
  n: 6,
  of: 11,
  text: "Wait until something is close.",
  hintsOpened: ["Look in the orange Control blocks.", "Find 'wait until'.", "Add 'wait until C is closer than 10 cm'."].slice(0, hints),
  blocks: ["wait until C is closer than 10 cm"],
});

test("the coach knows the robot, the kit and the step", () => {
  const p = robotCoachPrompt(code(0));
  assert.match(p, /Snack Scout/);
  assert.match(p, /LEGO SPIKE Prime/);
  assert.match(p, /step 6 of 11/);
  assert.match(p, /Wait until something is close/);
});

test("before hint 2 the coach may not say the block; after it, it may name it", () => {
  assert.match(robotCoachPrompt(code(1)), /do NOT say the block's words yet/);
  assert.match(robotCoachPrompt(code(2)), /you may name the block/);
  assert.match(robotCoachPrompt(code(2)), /never the whole program/);
});

test("build and test steps get their own coaching", () => {
  const b = robotCoachPrompt({ robot, phase: "build", n: 3, of: 11, text: "Plug the left motor into port A.", check: "Is the cable in A?", hintsOpened: [], blocks: [] });
  assert.match(b, /port letter/);
  assert.match(b, /Is the cable in A\?/);
  const t = robotCoachPrompt({ robot, phase: "test", n: 10, of: 11, text: "Press play.", expect: "It stops.", hintsOpened: [], blocks: [] });
  assert.match(t, /ONE most likely thing/);
});

test("a reply that says the block word for word is caught; talking around it is not", () => {
  const blocks = ["wait until C is closer than 10 cm", "stop moving"];
  assert.equal(leaksBlocks("Try 'Wait until C is closer than 10 cm'!", blocks), true);
  assert.equal(leaksBlocks("Look in the orange Control blocks. Which one waits?", blocks), false);
  assert.equal(leaksBlocks("Then it should stop moving.", blocks), false, "short blocks are too common to count");
});

test("an I'm-stuck chat carries its robot and step; bad refs are dropped", () => {
  const robotMode = getMode("robot")!;
  const ok = validateInput(robotMode, "chat", { message: "I'm stuck", coachRobot: "12", coachStep: "c3" });
  assert.ok(ok.ok && ok.kind === "chat" && ok.coach?.robotId === 12 && ok.coach.stepId === "c3");
  const bad = validateInput(robotMode, "chat", { message: "I'm stuck", coachRobot: "x", coachStep: "drop table" });
  assert.ok(bad.ok && bad.kind === "chat" && bad.coach === undefined);
  const elsewhere = validateInput(getMode("game")!, "chat", { message: "help me", coachRobot: "12", coachStep: "c3" });
  assert.ok(elsewhere.ok && elsewhere.kind === "chat" && elsewhere.coach === undefined, "only Robotics Lab has a coach");
});

test("the photo verdict: right, not yet, a person in view, or unreadable", async () => {
  const step = { text: "Plug the left motor into port A.", check: "Is the cable in A?" };
  assert.deepEqual(await readBuildCheck('{"person":false,"looksRight":true,"saw":"Motor cable in port A.","tip":""}', step), { looksRight: true, message: "Looks right! Motor cable in port A." });
  const notYet = await readBuildCheck('{"person":false,"looksRight":false,"saw":"Cable in B.","tip":"Move the cable from B to A."}', step);
  assert.equal(notYet.looksRight, false);
  assert.match(notYet.message, /Move the cable from B to A/);
  const person = await readBuildCheck('{"person":true,"looksRight":true,"saw":"A kid holding it","tip":""}', step);
  assert.deepEqual(person, { looksRight: null, message: "Try again with just your robot in the picture." });
  assert.doesNotMatch(person.message, /kid/);
  const junk = await readBuildCheck("I think it is fine", step);
  assert.equal(junk.looksRight, null);
  assert.match(junk.message, /Is the cable in A\?/);
});
