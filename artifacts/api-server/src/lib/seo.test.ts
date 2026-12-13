/**
 * Search metadata: title/description lengths, sitemap vs. noindex, the head
 * tags the server writes and the Event markup for /events. Run with:
 *   pnpm --filter @workspace/api-server test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Event } from "@workspace/db";
import type { IStorage } from "../storage";
import {
  STATIC_ROUTES,
  SITEMAP_STATIC_ROUTES,
  MAX_TITLE,
  MAX_DESCRIPTION,
  composeTitle,
  clampText,
  boardMemberTitle,
  BOARD_MEMBER_SLUGS,
  isNoIndexPath,
  injectSeoMeta,
  eventDates,
  upcomingEventsJsonLd,
} from "../seo";

const INDEX_HTML = `<!DOCTYPE html><html lang="en"><head><title>Default</title>
<meta name="description" content="default" data-seo />
<meta property="og:url" content="https://humanityplusai.org/" data-seo />
<link rel="canonical" href="https://humanityplusai.org/" data-seo />
</head><body><div id="root"></div></body></html>`;

function event(over: Partial<Event>): Event {
  return {
    id: 1,
    title: "Humanity + AI Quick Hacks Ep. 18",
    description: "A session.",
    date: "2026-12-18",
    time: "5:00 PM - 6:00 PM ET",
    location: "Online — Join Virtually",
    type: "Podcast",
    imageUrl: "/uploads/quick-hacks-ep18.webp",
    secondaryImageUrl: null,
    link: "https://riverside.com/studio/example",
    recordingUrl: null,
    speakerName: null,
    speakerProfileUrl: null,
    createdAt: new Date("2026-12-01T00:00:00Z"),
    ...over,
  };
}

const storage = {
  getEvents: async () => [event({})],
  getBlogPostBySlug: async () => undefined,
  getUserByUsername: async () => undefined,
} as unknown as IStorage;

test("every static route has a title and description that fit in search results", () => {
  for (const [path, r] of Object.entries(STATIC_ROUTES)) {
    assert.ok(r.title.length <= MAX_TITLE, `${path} title is ${r.title.length}: ${r.title}`);
    assert.ok(r.description.length <= MAX_DESCRIPTION, `${path} description is ${r.description.length}`);
    assert.ok(r.canonical.startsWith("https://humanityplusai.org/"), path);
  }
  const titles = Object.values(STATIC_ROUTES).map((r) => r.title);
  assert.equal(new Set(titles).size, titles.length, "titles are unique");
});

test("the sitemap lists only indexable pages that have their own metadata", () => {
  for (const { url } of SITEMAP_STATIC_ROUTES) {
    assert.ok(STATIC_ROUTES[url], `${url} has no entry in STATIC_ROUTES`);
    assert.ok(!isNoIndexPath(url), `${url} is noindex but listed in the sitemap`);
  }
  for (const hidden of ["/ai-hub", "/aiforkids/enroll", "/aiforkids/hub", "/aiforkids/studio", "/login", "/author/dashboard"]) {
    assert.ok(isNoIndexPath(hidden), hidden);
    assert.ok(!SITEMAP_STATIC_ROUTES.some((r) => r.url === hidden), hidden);
  }
});

test("composeTitle drops the suffix before it would truncate", () => {
  assert.equal(composeTitle("Privacy Policy"), "Privacy Policy | Humanity + AI, Inc.");
  const long = "A Fairly Long Blog Post Title About Responsible AI";
  assert.ok(composeTitle(long).length <= MAX_TITLE);
  assert.ok(composeTitle(long).startsWith(long));
  assert.ok(clampText("word ".repeat(80)).length <= MAX_DESCRIPTION);
  for (const slug of BOARD_MEMBER_SLUGS) assert.ok(slug.length > 0);
  assert.equal(
    boardMemberTitle("Alexis Ramsey-Tobienne, PhD", "Director, AI Literacy & Academic Integrity"),
    "Alexis Ramsey-Tobienne, PhD — Board Member | Humanity + AI",
  );
});

test("known pages get one canonical of their own; others lose the home-page canonical", async () => {
  const schools = await injectSeoMeta("/aiforkids/schools", INDEX_HTML, storage);
  const canonicals = schools.match(/rel="canonical"/g) ?? [];
  assert.equal(canonicals.length, 1);
  assert.match(schools, /href="https:\/\/humanityplusai\.org\/aiforkids\/schools" data-seo/);
  assert.match(schools, /<h1>Bring a real AI program to your school<\/h1>/);

  const brochure = await injectSeoMeta("/aiforkids/brochure/schools", INDEX_HTML, storage);
  assert.doesNotMatch(brochure, /rel="canonical"/);
  assert.doesNotMatch(brochure, /noindex/);

  const hub = await injectSeoMeta("/aiforkids/hub/gallery", INDEX_HTML, storage);
  assert.match(hub, /<meta name="robots" content="noindex, nofollow" data-seo \/>/);

  const missing = await injectSeoMeta("/no-such-page", INDEX_HTML, storage, { notFound: true });
  assert.match(missing, /noindex/);

  const login = await injectSeoMeta("/login", INDEX_HTML, storage);
  assert.match(login, /noindex/);
});

test("/events carries Event markup for upcoming events only", async () => {
  const html = await injectSeoMeta("/events", INDEX_HTML, {
    ...storage,
    getEvents: async () => [event({}), event({ id: 2, date: "2020-01-01", title: "Old" })],
  } as unknown as IStorage);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
  // The test clock is real time, so only assert on what cannot go stale.
  assert.ok(blocks.every((b) => b.name !== "Old"));
});

test("event times in Eastern become ISO 8601 with the right offset", () => {
  assert.deepEqual(eventDates({ date: "2026-12-18", time: "5:00 PM - 6:00 PM ET" }), {
    startDate: "2026-12-18T17:00:00-05:00",
    endDate: "2026-12-18T18:00:00-05:00",
  });
  assert.deepEqual(eventDates({ date: "2026-07-29", time: "8:00 AM - 9:00 AM ET" }), {
    startDate: "2026-07-29T08:00:00-04:00",
    endDate: "2026-07-29T09:00:00-04:00",
  });
  assert.deepEqual(eventDates({ date: "2027-01-12", time: "1:15 PM - 2:05 PM ET (10:15 AM PT)" }), {
    startDate: "2027-01-12T13:15:00-05:00",
    endDate: "2027-01-12T14:05:00-05:00",
  });
  assert.deepEqual(eventDates({ date: "2026-07-05", time: "Live Webinar · 45 Minutes" }), { startDate: "2026-07-05" });

  const [ld] = upcomingEventsJsonLd([event({})], new Date("2026-12-13T12:00:00Z"));
  assert.equal(ld["@type"], "Event");
  assert.equal(ld.eventAttendanceMode, "https://schema.org/OnlineEventAttendanceMode");
  // Our Riverside studio join link is not published as the event URL.
  assert.equal(ld.url, "https://humanityplusai.org/events");
  assert.deepEqual(ld.image, ["https://humanityplusai.org/uploads/quick-hacks-ep18.webp"]);
  assert.ok(ld.organizer);
  assert.equal(upcomingEventsJsonLd([event({})], new Date("2026-12-19T12:00:00Z")).length, 0);
});
