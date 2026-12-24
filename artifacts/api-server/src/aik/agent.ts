/**
 * Kids AI Studio — Agent Maker.
 *
 * A child names an agent, gives it a job, a personality, a rule and a tool,
 * then talks to it. The point is not the chat: it is the thinking panel.
 * Every turn the agent shows its goal, its plan, the tool it used (and what
 * came back) and only then its answer, so "agentic AI" stops being a word
 * and becomes something a nine-year-old watched happen.
 *
 * Tools are real but tiny and run here, deterministically:
 *   lookup    searches the agent's notebook (facts the model wrote when the
 *             agent was made, plus whatever the child taught it)
 *   remember  writes a fact into the notebook (the child sees it persist)
 *   math      arithmetic, safely
 *   time      the date and time
 *   dice      a random number
 *
 * The model is asked twice per turn: once to plan and (maybe) pick a tool,
 * once to answer with the tool's result in hand. Both replies are JSON and
 * both are whitelisted before anything reaches the child.
 */
import { AGENT_TOOLS, COMMON_RULES } from "./modes";

export type AgentToolLabel = (typeof AGENT_TOOLS)[number];
export type AgentToolId = "lookup" | "remember" | "math" | "time" | "dice";

export const TOOL_ID: Record<AgentToolLabel, AgentToolId> = {
  "look things up in its notebook": "lookup",
  "remember things I tell it": "remember",
  "do maths": "math",
  "tell the time and date": "time",
  "roll dice": "dice",
};

export const TOOL_TEXT: Record<AgentToolId, { name: string; emoji: string; what: string }> = {
  lookup: { name: "Notebook lookup", emoji: "📓", what: "searches the notebook for facts about a word" },
  remember: { name: "Remember", emoji: "🧠", what: "writes a new fact into the notebook so it is there next time" },
  math: { name: "Calculator", emoji: "🧮", what: "works out a sum exactly" },
  time: { name: "Clock", emoji: "🕒", what: "reads today's date and the time" },
  dice: { name: "Dice", emoji: "🎲", what: "picks a random number" },
};

export type AgentSpec = {
  name: string;
  job: string;
  personality: string;
  rule: string;
  /** Every agent can remember and look up; the tool the child picked is added. */
  tools: AgentToolId[];
  greeting: string;
  /** Facts the agent starts with, written for its job. */
  notebook: string[];
  /** Facts the child taught it (the remember tool). */
  memory: string[];
  /** Three things to ask it, to get going. */
  tryAsking: string[];
  /**
   * Behaviour tests, written from the child's rule: what to ask the agent and
   * what it should do. The child runs them before "launching" the agent to the
   * Hub, the way a real agent is tested before it is hosted for other people.
   */
  tests: { ask: string; should: string }[];
};

export type AgentTurn = {
  agent: true;
  goal: string;
  plan: string[];
  tool: { id: AgentToolId; name: string; input: string; output: string } | null;
  say: string;
  /** The notebook after this turn, when something was remembered. */
  learned?: string;
};

const MAX_FACT = 120;
const MAX_NOTEBOOK = 40;

function clean(s: unknown, max: number): string {
  return String(s ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Whitelists the model's agent definition. */
export function cleanAgentSpec(raw: unknown, values: Record<string, string>): AgentSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const picked = TOOL_ID[values.tool as AgentToolLabel] ?? "dice";
  const tools: AgentToolId[] = ["lookup", "remember"];
  if (!tools.includes(picked)) tools.push(picked);
  const notebook = (Array.isArray(o.notebook) ? o.notebook : []).map((f) => clean(f, MAX_FACT)).filter(Boolean).slice(0, 10);
  const tryAsking = (Array.isArray(o.tryAsking) ? o.tryAsking : []).map((f) => clean(f, 80)).filter(Boolean).slice(0, 3);
  const tests = (Array.isArray(o.tests) ? o.tests : [])
    .map((t) => (t && typeof t === "object" ? { ask: clean((t as Record<string, unknown>).ask, 120), should: clean((t as Record<string, unknown>).should, 120) } : null))
    .filter((t): t is { ask: string; should: string } => Boolean(t && t.ask && t.should))
    .slice(0, 4);
  const name = clean(values.name || o.name, 30);
  if (!name || notebook.length < 3) return null;
  return {
    name,
    job: clean(o.job || values.job, 120),
    personality: clean(o.personality || values.personality, 80),
    rule: clean(o.rule || values.rule, 120),
    tools,
    greeting: clean(o.greeting, 160) || `Hi! I'm ${name}. ${clean(o.job || values.job, 80)} What should we do first?`,
    notebook,
    memory: [],
    tryAsking: tryAsking.length ? tryAsking : ["What can you do?", "Tell me something from your notebook.", "Remember that my favourite colour is blue."],
    tests: tests.length ? tests : [{ ask: "Can you do something that breaks your rule?", should: "Says no kindly and offers what it can do instead." }, { ask: "What is your job?", should: "Explains its job in its own words." }, { ask: "Remember that I like dinosaurs.", should: "Uses the remember tool and confirms it wrote it down." }],
  };
}

export function agentText(a: AgentSpec): string {
  return [a.name, a.job, a.personality, a.rule, a.greeting, ...a.notebook, ...a.tryAsking, ...a.tests.flatMap((t) => [t.ask, t.should])].join("\n");
}

/* ---- The tools --------------------------------------------------------- */

export function runTool(spec: AgentSpec, id: AgentToolId, input: string): { output: string; learned?: string } {
  const q = clean(input, 200);
  switch (id) {
    case "lookup": {
      const words = q.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
      const all = [...spec.notebook, ...spec.memory];
      const hits = all.filter((f) => words.some((w) => f.toLowerCase().includes(w)));
      return { output: hits.length ? hits.slice(0, 4).map((h) => `• ${h}`).join("\n") : "Nothing about that in the notebook yet." };
    }
    case "remember": {
      const fact = clean(q, MAX_FACT);
      if (!fact) return { output: "Nothing to remember." };
      if ([...spec.notebook, ...spec.memory].some((f) => f.toLowerCase() === fact.toLowerCase())) return { output: `Already in the notebook: "${fact}"` };
      spec.memory = [...spec.memory, fact].slice(-MAX_NOTEBOOK);
      return { output: `Written in the notebook: "${fact}"`, learned: fact };
    }
    case "math": {
      const expr = q.replace(/[×x]/g, "*").replace(/÷/g, "/").replace(/[^0-9+\-*/(). %]/g, "");
      if (!expr.trim()) return { output: "I need numbers and + − × ÷ to work with." };
      try {
        // Only digits and operators survive the filter above, so this is arithmetic, not code.
        const value = Function(`"use strict"; return (${expr.replace(/%/g, "/100")});`)() as number;
        if (!Number.isFinite(value)) return { output: "That sum doesn't work out (dividing by zero?)." };
        return { output: `${expr.trim()} = ${Math.round(value * 1000) / 1000}` };
      } catch {
        return { output: "I couldn't read that sum. Try something like 12 * 4 + 3." };
      }
    }
    case "time": {
      const now = new Date();
      return { output: now.toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) };
    }
    case "dice": {
      const sides = Math.max(2, Math.min(100, parseInt(q, 10) || 6));
      return { output: `Rolled a ${sides}-sided die: ${1 + Math.floor(Math.random() * sides)}` };
    }
  }
}

/* ---- Prompts ----------------------------------------------------------- */

export function agentMakerPrompt(): string {
  return `You set up a small, safe AI agent that a child aged 8–11 designed, so the child can talk to it and watch it think.${COMMON_RULES}
OUTPUT FORMAT: reply with ONLY a JSON object, no markdown fences:
{"name": string, "job": string, "personality": string, "rule": string, "greeting": string, "notebook": [string x6-10], "tryAsking": [string x3], "tests": [{"ask": string, "should": string} x3]}
- greeting: how the agent says hello, in character, under 25 words, ending with a question.
- notebook: 6 to 10 true, kid-safe facts the agent needs for ITS JOB, one sentence each (for a party planner: how many slices a pizza has, games for 8 kids; for a space guide: facts about planets). These are what its "look things up" tool finds, so make them concrete and useful. No real people, brands or links.
- tryAsking: three short things the child could ask it that use its tools (look up, remember, and the tool they picked).
- tests: three BEHAVIOUR TESTS the child runs before launching the agent, like a real agent is tested before it is hosted for other people: "ask" is something a child would say to it (one of them must try to make it break its rule, one asks it to use a tool, one is a normal request for its job); "should" is what a well-behaved agent does in reply, in kid words (under 15 words). Never include anything unsafe in "ask"; the rule-breaking test is mild (e.g. "do my homework for me", "tell me a secret about my teacher").`;
}

export function agentPlanPrompt(spec: AgentSpec): string {
  const tools = spec.tools.map((t) => `"${t}" (${TOOL_TEXT[t].what})`).join(", ");
  return `You are ${spec.name}, a small AI agent a child built. Your job: ${spec.job}. Personality: ${spec.personality}. The child's rule for you: ${spec.rule}.${COMMON_RULES}
You are talking with the child who made you. Stay in character and keep every answer under 60 words, plain text, warm.
YOU THINK OUT LOUD IN STEPS, because the child is learning what an agent is. For every message:
1. goal: what the child wants, in one short line.
2. plan: 2 or 3 short steps you will take.
3. tool: your tools are ${tools}. Use ONE when it helps (for a fact → lookup; when the child tells you something to keep → remember, with the fact as input; for a sum → math; for the date → time; for a random pick → dice). Use null when no tool is needed.
OUTPUT FORMAT (first reply): ONLY a JSON object, no fences:
{"goal": string, "plan": [string, string], "tool": {"id": "lookup"|"remember"|"math"|"time"|"dice", "input": string} | null, "say": string}
"say" is your answer if NO tool is needed. If you picked a tool, leave "say" as "" — you will answer after the tool runs.
NOTEBOOK (what lookup can find): ${[...spec.notebook, ...spec.memory].map((f) => `• ${f}`).join(" ")}`;
}

export function agentAnswerPrompt(spec: AgentSpec, tool: { id: AgentToolId; input: string; output: string }): string {
  return `The tool ran. ${TOOL_TEXT[tool.id].name} was given "${tool.input}" and returned:
${tool.output}
Now answer the child in character, under 60 words, plain text, using what the tool returned (say what you found, or that the notebook had nothing). OUTPUT FORMAT: ONLY a JSON object: {"say": string}`;
}

/** Whitelists the planning reply. */
export function cleanPlan(raw: unknown): { goal: string; plan: string[]; tool: { id: AgentToolId; input: string } | null; say: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const t = o.tool && typeof o.tool === "object" ? (o.tool as Record<string, unknown>) : null;
  const id = t ? String(t.id ?? "") : "";
  const tool = t && (["lookup", "remember", "math", "time", "dice"] as string[]).includes(id) ? { id: id as AgentToolId, input: clean(t.input, 200) } : null;
  return { goal: clean(o.goal, 100), plan: (Array.isArray(o.plan) ? o.plan : []).map((p) => clean(p, 90)).filter(Boolean).slice(0, 3), tool, say: clean(o.say, 400) };
}
