/**
 * Adventure read-aloud: what the house voice says for one page.
 * Run with:  pnpm --filter @workspace/api-server test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { adventurePageScript } from "./routes";

const story = JSON.stringify({
  format: "adventure",
  title: "The Glow Cave",
  start: "p1",
  pages: [
    { id: "p1", text: "Two tunnels open in front of you.", choices: [{ text: "Take the sparkly tunnel", go: "p2" }, { text: "Take the humming tunnel", go: "p3" }] },
    { id: "p2", text: "You find the puppy!", choices: [] },
    { id: "p3", text: "A friendly bat waves.", choices: [{ text: "Follow the bat", go: "p2" }] },
  ],
});

test("a page is read with its numbered choices", () => {
  assert.equal(adventurePageScript(story, "p1"), "Two tunnels open in front of you. What do you do? Choice 1: Take the sparkly tunnel. Choice 2: Take the humming tunnel.");
});

test("one choice is read without a number; an ending says The End", () => {
  assert.equal(adventurePageScript(story, "p3"), "A friendly bat waves. What do you do? Follow the bat.");
  assert.equal(adventurePageScript(story, "p2"), "You find the puppy! The End.");
});

test("no page id reads the first page; an unknown id or broken story reads nothing", () => {
  assert.match(adventurePageScript(story, "") ?? "", /^Two tunnels/);
  assert.equal(adventurePageScript(story, "nope"), null);
  assert.equal(adventurePageScript("not json", "p1"), null);
});
