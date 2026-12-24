import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanSnapProgram, snapProgramLines, snapProgramText, verifySnapProgram } from "./snap";
import { getMode, systemPrompt } from "./modes";

const raw = {
  title: "Bouncy Cat",
  sprite: "🐱",
  backdrop: "grass",
  about: "The cat bounces.",
  challenge: "Add a pen.",
  levels: [
    { goal: "Move faster", hint: "change 10", check: { kind: "value", block: "move", field: "n", op: ">=", n: 20 } },
    { goal: "Add a sound", hint: "pink", check: { kind: "has", block: "sound" } },
    { goal: "Bad", hint: "x", check: { kind: "has", block: "teleport" } },
    { goal: "Too many", hint: "x", check: { kind: "event", event: "click" } },
  ],
  scripts: [
    { when: "start", do: [{ b: "goto", x: "0", y: 0 }, { b: "forever", do: [{ b: "move", n: 10 }, { b: "bounce" }, { b: "if", cond: { c: "touching_edge" }, do: [{ b: "say", text: "Boing!", secs: 0.3 }] }] }] },
    { when: "key:space", do: [{ b: "turn_right", n: 15 }, { b: "sound", name: "pop" }, { b: "teleport", n: 1 }, { b: "set_var", name: "score", value: { v: "random", lo: 1, hi: 6 } }] },
    { when: "nonsense", do: [{ b: "hide" }] },
  ],
};

test("a model reply is whitelisted into a runnable program", () => {
  const p = cleanSnapProgram(raw, "fallback");
  assert.ok(p);
  assert.equal(p.title, "Bouncy Cat");
  assert.equal(p.backdrop, "grass");
  assert.equal(p.scripts.length, 3);
  // Unknown blocks drop out; unknown events fall back to start.
  assert.deepEqual(
    p.scripts[1].do.map((b) => b.b),
    ["turn_right", "sound", "set_var"],
  );
  assert.equal(p.scripts[2].when, "start");
  const lines = snapProgramLines(p);
  assert.equal(lines[0], "when green flag clicked");
  assert.ok(lines.includes("    if on edge, bounce"));
  assert.ok(lines.some((l) => l.includes("say Boing! for 0.3 seconds")));
  assert.ok(lines.some((l) => l.includes("set score to pick random 1 to 6")));
  assert.match(snapProgramText(p), /Boing!/);
  // Levels: unknown blocks drop, and three at most.
  assert.deepEqual(
    p.levels.map((l) => l.check.kind),
    ["value", "has", "event"],
  );
  assert.match(snapProgramText(p), /Move faster/);
});

test("nothing runnable means no program", () => {
  assert.equal(cleanSnapProgram({ scripts: [{ when: "start", do: [{ b: "nope" }] }] }), null);
  assert.equal(cleanSnapProgram("x"), null);
});

test("the Code Blocks room is a form room with a format prompt", () => {
  const mode = getMode("blocks");
  assert.ok(mode);
  assert.equal(mode.artifactKind, "blocks");
  const sys = systemPrompt(mode, { soundEnabled: true });
  assert.match(sys, /OUTPUT FORMAT/);
  assert.match(sys, /"when": "start"/);
  assert.match(sys, /pen_down/);
});

test("a program with no start script is repaired to run, and free levels are tightened", () => {
  const p = cleanSnapProgram(
    {
      title: "Clicky",
      sprite: "🐸",
      scripts: [
        { when: "click", do: [{ b: "forever", do: [{ b: "set_var", name: "n", value: 1 }] }] },
        { when: "key:space", do: [{ b: "sound", name: "pop" }] },
      ],
      levels: [
        { goal: "free", hint: "", check: { kind: "has", block: "sound" } },
        { goal: "nope", hint: "", check: { kind: "value", block: "move", field: "n", op: ">=", n: 20 } },
        { goal: "real", hint: "", check: { kind: "event", event: "key:up" } },
      ],
    },
    "x",
  )!;
  const fixes = verifySnapProgram(p);
  assert.equal(p.scripts[0].when, "start");
  assert.ok(p.scripts[0].do.some((b) => b.b === "say" && b.text === "Click me!"));
  assert.ok((p.scripts[1].do[0].do as { b: string }[]).some((b) => b.b === "wait"));
  assert.equal(fixes.length, 2);
  assert.deepEqual(p.levels.map((l) => l.check), [{ kind: "has", block: "sound", min: 2 }, { kind: "event", event: "key:up" }]);
});
