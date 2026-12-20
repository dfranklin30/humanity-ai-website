/**
 * Robotics Lab build missions: cleaning what the model sends, choosing the
 * prompt, the help-ladder rules and the printable card for kids vs staff.
 * Run with:  pnpm --filter @workspace/api-server test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanMission, missionStepIds, robotSetup, applyStepAction, screeningText } from "./pipeline";
import { screenInput } from "./safety";
import { validateInput } from "./modes";
import { robotMissionPrompt, systemPrompt, getMode } from "./modes";
import { exportArtifact } from "./export";

const raw = {
  build: [{ do: "Snap the motors on.", why: "They turn the wheels.", check: "One on each side?" }, { do: "" }],
  code: [
    { goal: "Start when you press play.", hints: ["Yellow Events blocks.", "'when program starts'", "Drag out 'when program starts'."], blocks: ["when program starts"] },
    { goal: "Drive until close.", hints: ["Pink Movement."], blocks: ["forever", "\tif C is closer than 10 cm then", "    stop moving https://evil.example"] },
    { goal: "No blocks here", hints: [], blocks: [] },
  ],
  test: [{ do: "Press play.", expect: "It drives." }],
};

test("a mission is cut to size, given step ids, and keeps block indentation", () => {
  const m = cleanMission(raw)!;
  assert.deepEqual(missionStepIds(m), ["b1", "c1", "c2", "t1"]);
  assert.deepEqual(m.code[1].blocks, ["forever", "  if C is closer than 10 cm then", "    stop moving [link removed]"]);
  assert.equal(m.code[1].hints.length, 3, "a short ladder is filled to three rungs");
  assert.match(m.code[1].hints[2], /forever, then/, "the last rung falls back to the blocks themselves");
});

test("a mission with no usable code steps is rejected", () => {
  assert.equal(cleanMission({ build: [{ do: "x" }], code: [{ goal: "", blocks: [] }] }), null);
  assert.equal(cleanMission("nope"), null);
});

test("the prompt follows the class's LEGO SPIKE kit", () => {
  const create = { ok: true as const, kind: "create" as const, values: {}, text: "" };
  assert.deepEqual(robotSetup(create, null, { robot_kit: "spike_essential" }), { kit: "spike_essential" });
  assert.deepEqual(robotSetup(create, null, { robot_kit: "nonsense" as any }), { kit: "spike_prime" });
  assert.match(robotMissionPrompt("spike_essential"), /only TWO ports/);
  assert.match(robotMissionPrompt("spike_prime"), /distance sensor/);
  assert.doesNotMatch(robotMissionPrompt("spike_prime"), /micro:bit|MakeCode/);
  const sys = systemPrompt(getMode("robot")!, { soundEnabled: false, robot: { kit: "spike_prime" } });
  assert.match(sys, /MISSION RULES/);
  assert.equal(getMode("robot")!.createFields.some((f) => f.key === "platform"), false, "no Build-with choice: Robotics Lab is LEGO SPIKE");
});

test("a change to an old one-shot robot keeps the old prompt", () => {
  const change = { ok: true as const, kind: "change" as const, change: "faster", text: "faster" };
  const old = { content: JSON.stringify({ name: "Old", parts: [], steps: [], code: "basic.showIcon(IconNames.Heart)" }) } as any;
  assert.equal(robotSetup(change, old, { robot_kit: "spike_prime" }), undefined);
  const mission = { content: JSON.stringify({ platform: "spike", kit: "spike_essential", mission: { code: [] } }) } as any;
  assert.deepEqual(robotSetup(change, mission, { robot_kit: "spike_prime" }), { kit: "spike_essential" });
});

test("hints climb one rung at a time, and show-me opens only after the third", () => {
  let s = applyStepAction(null, "c1", "reveal");
  assert.equal(s.ok, false);
  let state = null as any;
  for (let i = 0; i < 4; i++) {
    const r = applyStepAction(state, "c1", "hint");
    assert.ok(r.ok);
    state = r.next;
  }
  assert.equal(state.hints, 3, "never past three");
  s = applyStepAction(state, "c1", "reveal");
  assert.ok(s.ok && s.next.revealed);
  assert.equal(applyStepAction(null, "b1", "hint").ok, false, "build steps have no hints");
  const stuck = applyStepAction(null, "b1", "stuck");
  assert.ok(stuck.ok && stuck.next.stuck);
  const done = applyStepAction(stuck.ok ? stuck.next : null, "b1", "done");
  assert.ok(done.ok && done.next.done && !done.next.stuck, "finishing a step clears stuck");
});

test("the printed mission: kids get two hints and no blocks; staff get the answer key", async () => {
  const content = JSON.stringify({ name: "Snack Scout", job: "Stops before it bumps.", platform: "spike", parts: ["Large Hub"], spike: { kit: "SPIKE Prime" }, mission: cleanMission(raw) });
  const row = { id: 1, class_id: 1, child_id: 1, kind: "robot", title: "Snack Scout", content, mime: "application/json", summary: null, approved: true, published: false, version: 1, parent_artifact_id: null, created_at: "2026-12-19T10:00:00.000Z" } as any;
  const kid = (await exportArtifact(row, "kid")).bytes.toString("utf8");
  assert.match(kid, /Hint 2/);
  assert.doesNotMatch(kid, /Hint 3/);
  assert.doesNotMatch(kid, /stop moving/);
  assert.doesNotMatch(kid, /answer key/);
  assert.match(kid, /spike\.legoeducation\.com/);
  const staff = await exportArtifact(row, "staff");
  assert.match(staff.name, /answer key/);
  const s = staff.bytes.toString("utf8");
  assert.match(s, /Hint 3/);
  assert.match(s, /The whole program/);
  assert.match(s, /if C is closer than 10 cm then/);
});

test("talk about LEGO bricks and motors passes the input screen in Robotics Lab", async () => {
  const robot = getMode("robot")!;
  const order = validateInput(robot, "create", { name: "Snack Scout", job: "drives on my LEGO table and stops", senses: "distance", moves: "wheels" });
  assert.ok(order.ok);
  const text = screeningText(robot, order as any);
  assert.doesNotMatch(text, /It senses/, "fixed choices are not screened");
  assert.ok((await screenInput(text)).ok);
  const chat = validateInput(robot, "chat", { message: "How do I plug the LEGO motor into port A?" });
  assert.ok(chat.ok && (await screenInput(screeningText(robot, chat as any))).ok);
});

test("other studios still screen brand names, and free text is still screened in Robotics Lab", async () => {
  const story = getMode("story")!;
  const order = validateInput(story, "create", { hero: "a LEGO minifigure", place: "a castle", problem: "lost", ending: "happy" });
  assert.ok(order.ok);
  assert.equal((await screenInput(screeningText(story, order as any))).ok, false);
  const robot = getMode("robot")!;
  const bad = validateInput(robot, "create", { name: "Pikachu bot", job: "drives", senses: "color", moves: "wheels" });
  assert.equal((await screenInput(screeningText(robot, bad as any))).ok, false);
});
