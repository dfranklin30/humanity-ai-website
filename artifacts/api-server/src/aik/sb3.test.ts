import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanSnapProgram, snapProgramLines, snapProgramText } from "./snap";
import { snapToSb3 } from "./sb3";

const raw = {
  title: "Hungry Dino",
  sprite: "🦕",
  backdrop: "grass",
  about: "Click to score",
  challenge: "",
  scripts: [
    { when: "start", do: [{ b: "set_var", name: "score", value: 0 }, { b: "say", text: { v: "join", a: "Score: ", b: { v: "var", name: "score" } }, secs: 0 }] },
    { when: "click", do: [{ b: "change_var", name: "score", by: 1 }, { b: "say", text: { v: "var", name: "score" }, secs: 1 }, { b: "sound", name: "pop" }] },
    { when: "key:right", do: [{ b: "change_x", n: 10 }, { b: "bounce" }, { b: "if", cond: { c: "and", a: { c: "key", key: "space" }, b: { c: "compare", op: ">", a: { v: "reader", what: "x" }, b: 100 } }, do: [{ b: "costume", emoji: "🐙" }, { b: "note", note: 64, beats: 0.5 }] }] },
    { when: "key:up", do: [{ b: "repeat", n: 3, do: [{ b: "move", n: 10 }, { b: "pen_down" }, { b: "pen_color", color: "red" }, { b: "wait", secs: 0.2 }] }, { b: "stop" }] },
  ],
  levels: [],
};

test("say text may be a value: a join or a variable reads out, never [object Object]", () => {
  const p = cleanSnapProgram(raw)!;
  assert.ok(p);
  const say = p.scripts[0].do[1];
  assert.deepEqual(say.text, { v: "join", a: "Score: ", b: { v: "var", name: "score" } });
  const lines = snapProgramLines(p).join("\n");
  assert.match(lines, /say join Score:  score/);
  assert.doesNotMatch(lines, /object Object/);
  assert.match(snapProgramText(p), /Score: /);
  // A value object that is not a real expression still becomes words.
  const odd = cleanSnapProgram({ ...raw, scripts: [{ when: "start", do: [{ b: "say", text: { nonsense: true }, secs: 0 }] }] })!;
  assert.equal(odd.scripts[0].do[0].text, "Hello!");
});

test("a program becomes a Scratch 3 project with every block, costume and variable", () => {
  const p = cleanSnapProgram(raw)!;
  const sb3 = snapToSb3(p);
  assert.equal(sb3.readUInt32LE(0), 0x04034b50, "a zip");
  const dir = mkdtempSync(join(tmpdir(), "sb3-"));
  const file = join(dir, "p.sb3");
  writeFileSync(file, sb3);
  execFileSync("unzip", ["-q", "-o", file, "-d", dir]);
  const project = JSON.parse(readFileSync(join(dir, "project.json"), "utf8"));
  const [stage, sprite] = project.targets;
  assert.equal(stage.isStage, true);
  assert.deepEqual(Object.values(stage.variables), [["score", 0]]);
  assert.equal(sprite.costumes.length, 2, "the sprite and the costume it switches to");
  for (const c of [...stage.costumes, ...sprite.costumes]) {
    const svg = readFileSync(join(dir, c.md5ext), "utf8");
    assert.ok(svg.startsWith("<svg"), c.md5ext);
  }
  const blocks = Object.values(sprite.blocks) as { opcode: string; topLevel: boolean; parent: string | null; next: string | null; inputs: Record<string, unknown>; fields: Record<string, unknown> }[];
  const ops = blocks.map((b) => b.opcode);
  for (const op of ["event_whenflagclicked", "event_whenthisspriteclicked", "event_whenkeypressed", "data_setvariableto", "data_changevariableby", "looks_say", "looks_sayforsecs", "operator_join", "motion_changexby", "motion_ifonedgebounce", "control_if", "operator_and", "sensing_keypressed", "sensing_keyoptions", "operator_gt", "motion_xposition", "looks_switchcostumeto", "looks_costume", "music_playNoteForBeats", "note", "control_repeat", "motion_movesteps", "pen_penDown", "pen_setPenColorToColor", "control_wait", "control_stop", "music_playDrumForBeats"]) {
    assert.ok(ops.includes(op), op);
  }
  assert.equal(blocks.filter((b) => b.topLevel).length, 4, "one hat per script");
  // Every non-top block points at a parent that exists, and every "next" is a real block.
  const ids = new Set(Object.keys(sprite.blocks));
  for (const b of blocks) {
    if (!b.topLevel) assert.ok(b.parent && ids.has(b.parent), `parent of ${b.opcode}`);
    if (b.next) assert.ok(ids.has(b.next), `next of ${b.opcode}`);
  }
  // The variable reporter is Scratch's primitive form inside the join.
  const joinBlock = blocks.find((b) => b.opcode === "operator_join")!;
  assert.deepEqual(joinBlock.inputs.STRING1, [1, [10, "Score: "]]);
  assert.deepEqual((joinBlock.inputs.STRING2 as unknown[])[1], [12, "score", Object.keys(stage.variables)[0]]);
  const key = blocks.find((b) => b.opcode === "event_whenkeypressed" && (b.fields.KEY_OPTION as string[])[0] === "right arrow");
  assert.ok(key, "key names are Scratch's");
  assert.deepEqual(project.extensions, ["pen", "music"]);
});
