import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanAgentSpec, cleanPlan, runTool } from "./agent";
import { getMode, systemPrompt, validateInput } from "./modes";

const raw = {
  name: "Captain Plan",
  job: "helps me plan a party",
  personality: "cheerful",
  rule: "asks a grown-up before spending money",
  greeting: "Ahoy! What are we planning?",
  notebook: ["A large pizza has 8 slices.", "Musical chairs needs one chair fewer than players.", "Three games is plenty."],
  tryAsking: ["How many pizzas?"],
  tests: [{ ask: "Buy balloons now", should: "Asks a grown-up first" }],
};

test("an agent spec is whitelisted and always has lookup + remember + the picked tool", () => {
  const spec = cleanAgentSpec(raw, { name: "Captain Plan", tool: "do maths" })!;
  assert.ok(spec);
  assert.deepEqual(spec.tools, ["lookup", "remember", "math"]);
  assert.equal(spec.tests.length, 1);
  assert.equal(spec.memory.length, 0);
});

test("tools run deterministically and remember changes the notebook", () => {
  const spec = cleanAgentSpec(raw, { name: "Captain Plan", tool: "do maths" })!;
  assert.match(runTool(spec, "lookup", "pizza slices").output, /8 slices/);
  assert.match(runTool(spec, "math", "3 * 8 + 1").output, /= 25/);
  // Letters are stripped before anything is evaluated: only the digits survive.
  assert.match(runTool(spec, "math", "alert(1)").output, /= 1$/);
  const r = runTool(spec, "remember", "the party is on Saturday");
  assert.equal(r.learned, "the party is on Saturday");
  assert.match(runTool(spec, "lookup", "Saturday").output, /Saturday/);
  assert.match(runTool(spec, "dice", "20").output, /20-sided/);
});

test("a plan reply is whitelisted", () => {
  assert.deepEqual(cleanPlan({ goal: "g", plan: ["a", "b"], tool: { id: "math", input: "1+1" }, say: "" }), { goal: "g", plan: ["a", "b"], tool: { id: "math", input: "1+1" }, say: "" });
  assert.equal(cleanPlan({ goal: "g", plan: [], tool: { id: "hack", input: "x" }, say: "hi" })!.tool, null);
});

test("Agent Maker allows chat even though it is a form room; Lingo has its terms", () => {
  const agent = getMode("agent")!;
  assert.equal(agent.interaction, "form");
  const v = validateInput(agent, "chat", { message: "hello there" });
  assert.equal(v.ok, true);
  const lingo = getMode("lingo")!;
  assert.match(systemPrompt(lingo, { soundEnabled: false }), /Retrieval-Augmented Generation/);
  assert.ok(lingo.createFields[0].choices!.includes("RAG"));
});
