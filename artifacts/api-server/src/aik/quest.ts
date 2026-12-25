/**
 * Kids AI Studio — Quest Helper: a first draft a child can actually check.
 *
 * The old sheet was five one-line ideas with the same "Check me: books at the
 * library" under each. A fact sheet a child can verify needs, per item: the
 * fact in plain words, one line on how we know it, and a SPECIFIC place to
 * look (the article, the book, the museum page). Then a second model reads
 * every fact cold and marks it likely right, worth a double-check, or wrong
 * (fixed or dropped), so the child's job — check it — starts from honest
 * flags rather than boilerplate. A topic picture, three words to know and one
 * big question turn the sheet into the start of a real project.
 */
import { completeText } from "./ai";
import { extractJson } from "./modes";
import { stripLinks } from "./safety";
import { logger } from "../lib/logger";

export type QuestItem = {
  text: string;
  /** How we know, or why it matters: one line. */
  why?: string;
  checkMe: true;
  checked: boolean;
  /** A specific kid-safe place to confirm it. */
  sourceHint: string;
  /** Quiz only. */
  answer?: string;
  /** The fact checker's verdict, when it ran. */
  verdict?: "likely" | "double-check" | "fixed";
  /** The checker's note, in kid words. */
  note?: string;
};

export type QuestSheet = {
  title: string;
  topic: string;
  make: string;
  intro: string;
  items: QuestItem[];
  words: { word: string; meaning: string }[];
  bigQuestion: string;
  nextIdea: string;
  /** One sentence for the illustrator. */
  pictureScene?: string;
  image?: unknown;
  /** Whether the second model read the facts. */
  checked: boolean;
};

const clip = (v: unknown, n: number) => stripLinks(String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n));

/** The model's draft, whitelisted. Null when there is nothing usable. */
export function parseQuestDraft(raw: string, topic: string, make: string, fallbackTitle: string): QuestSheet | null {
  const j = extractJson<{ title?: string; intro?: string; items?: { text?: string; why?: string; sourceHint?: string; answer?: string }[]; words?: { word?: string; meaning?: string }[]; bigQuestion?: string; nextIdea?: string; pictureScene?: string }>(raw);
  if (!j || !Array.isArray(j.items) || j.items.length < 3) return null;
  const items: QuestItem[] = j.items
    .slice(0, 8)
    .map((i) => ({
      text: clip(i.text, 240),
      ...(i.why ? { why: clip(i.why, 200) } : {}),
      checkMe: true as const,
      checked: false,
      sourceHint: clip(i.sourceHint, 140) || "A library book about this topic",
      ...(i.answer ? { answer: clip(i.answer, 160) } : {}),
    }))
    .filter((i) => i.text);
  if (items.length < 3) return null;
  const words = (Array.isArray(j.words) ? j.words : [])
    .map((w) => ({ word: clip(w.word, 30), meaning: clip(w.meaning, 120) }))
    .filter((w) => w.word && w.meaning)
    .slice(0, 4);
  return {
    title: clip(j.title, 60) || fallbackTitle,
    topic: clip(topic, 60),
    make: clip(make, 30),
    intro: clip(j.intro, 200),
    items,
    words,
    bigQuestion: clip(j.bigQuestion, 160),
    nextIdea: clip(j.nextIdea, 200),
    ...(j.pictureScene ? { pictureScene: clip(j.pictureScene, 160) } : {}),
    checked: false,
  };
}

/** Everything a child reads, for safety screening. */
export function questText(q: QuestSheet): string {
  return [q.title, q.intro, ...q.items.flatMap((i) => [i.text, i.why ?? "", i.answer ?? "", i.sourceHint, i.note ?? ""]), ...q.words.flatMap((w) => [w.word, w.meaning]), q.bigQuestion, q.nextIdea, q.pictureScene ?? ""].filter(Boolean).join("\n");
}

/**
 * A second model reads every fact cold. Likely-right facts keep a green mark,
 * shaky ones get a note saying what to look at, and a wrong one is replaced
 * by the checker's correction (marked "fixed") or dropped when it cannot fix it.
 * The check never fails the sheet: if the checker is unavailable the facts
 * simply stay unmarked and the sheet says so.
 */
export async function checkQuestFacts(q: QuestSheet): Promise<{ sheet: QuestSheet; fixes: number; dropped: number }> {
  if (q.make === "invention pitch" || q.make === "slideshow outline") return { sheet: { ...q, checked: true }, fixes: 0, dropped: 0 };
  const isQuiz = q.items.some((i) => i.answer);
  const system = `You are a careful, honest fact checker for a children's project sheet (ages 8-11) about "${q.topic}". Read each item cold and judge it the way an encyclopedia editor would.
Reply with ONLY JSON, no fences: {"items": [{"n": number, "verdict": "likely" | "double-check" | "wrong", "note": string, "fix": string | null}]}
- "likely": well established and stated correctly${isQuiz ? " (for a quiz: the question is fair and the given answer is right)" : ""}.
- "double-check": plausible but imprecise, a number that varies by source, or something that depends on which kind/where/when. "note" (max 18 words, kid-friendly) says exactly what to look at.
- "wrong": not true as written. Give "fix": the corrected ${isQuiz ? "answer" : "fact"} in max 22 words, or null if it cannot be fixed.
- One entry per item, in order, n starting at 1. Be strict about numbers and superlatives ("biggest", "only", "always").`;
  const user = JSON.stringify({ items: q.items.map((i, n) => ({ n: n + 1, text: i.text, ...(i.answer ? { answer: i.answer } : {}), ...(i.why ? { why: i.why } : {}) })) });
  let raw: string;
  try {
    raw = await completeText({ system, user, maxTokens: 1500, temperature: 0, tier: "default", mockKind: "chat" });
  } catch (err) {
    logger.warn({ err: String((err as Error)?.message ?? err).slice(0, 200) }, "[aik] quest fact check failed; facts stay unmarked");
    return { sheet: q, fixes: 0, dropped: 0 };
  }
  const j = extractJson<{ items?: { n?: number; verdict?: string; note?: string; fix?: string | null }[] }>(raw);
  if (!j || !Array.isArray(j.items)) return { sheet: q, fixes: 0, dropped: 0 };
  let fixes = 0;
  let dropped = 0;
  const items: QuestItem[] = [];
  q.items.forEach((item, idx) => {
    const v = j.items!.find((x) => Number(x?.n) === idx + 1) ?? j.items![idx];
    if (!v) return void items.push(item);
    const note = clip(v.note, 120);
    if (v.verdict === "wrong") {
      const fix = v.fix ? clip(v.fix, 200) : "";
      if (!fix) {
        dropped++;
        return;
      }
      fixes++;
      items.push(isQuiz && item.answer ? { ...item, answer: fix, verdict: "fixed", note: note || "The answer was corrected by the checker." } : { ...item, text: fix, verdict: "fixed", note: note || "This one was corrected by the checker." });
      return;
    }
    if (v.verdict === "double-check") return void items.push({ ...item, verdict: "double-check", ...(note ? { note } : {}) });
    items.push({ ...item, verdict: "likely" });
  });
  return { sheet: { ...q, items: items.length >= 3 ? items : q.items, checked: true }, fixes, dropped };
}

/** The system prompt for the sheet. */
export const QUEST_FORMAT = `OUTPUT FORMAT: reply with ONLY a JSON object, no markdown fences:
{"title": string, "intro": string, "items": [Item x6-8], "words": [{"word": string, "meaning": string} x3], "bigQuestion": string, "nextIdea": string, "pictureScene": string}
Item = {"text": string, "why": string, "sourceHint": string, "answer": string (quiz only)}
- intro: one sentence saying what the topic is, in kid words.
- FACT LIST: each "text" is ONE specific, checkable fact (max 22 words) — a real number, name, place or how-it-works, never a vague "they are interesting". "why" is one line on how we know it or why it matters (max 20 words). Mix kinds: what it is, how it works, where/when, a record, a surprise.
- QUIZ: "text" is the QUESTION ONLY, "answer" the short answer, "why" one line explaining the answer. 6-8 questions, easy first, no trick questions.
- SLIDESHOW OUTLINE: 5-7 items; "text" is the slide title plus one line of what it shows; "why" is one sentence to SAY on that slide.
- INVENTION PITCH: exactly 5 items in this order: Problem, Idea, How it works, Who it helps, What to build first; "why" is one supporting detail for each.
- sourceHint: a SPECIFIC kid-safe place to check THIS item, naming the article or book, e.g. "Britannica Kids: the 'Octopus' article", "National Geographic Kids: 'Volcano facts'", "DK Eyewitness book 'Ocean', the chapter on deep sea", "the Smithsonian National Zoo website, giant panda page". Never a URL, never the same hint twice in a row.
- words: three words a child meets in this topic, each with a meaning a 9-year-old gets (max 15 words).
- bigQuestion: one open question that would make a great first line of a report or a project ("Why do…", "What would happen if…").
- nextIdea: one sentence on the next step the child can do themselves today.
- pictureScene: one sentence for an illustrator showing the topic itself (no people's faces, no words or letters in the picture).
- Topics about health, medicine, safety, weapons, or personal problems: reply ONLY with REDIRECT.`;
