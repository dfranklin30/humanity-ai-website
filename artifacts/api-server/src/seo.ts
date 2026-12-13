import type { IStorage } from "./storage";
import type { Event } from "@workspace/db";

export const SITE_URL = "https://humanityplusai.org";
const SITE_NAME = "Humanity + AI, Inc.";
const DEFAULT_IMAGE = `${SITE_URL}/og-image.jpg`;

/** Search engines truncate past roughly these lengths. */
export const MAX_TITLE = 60;
export const MAX_DESCRIPTION = 160;

/**
 * Page title with the site name appended, shortened to fit MAX_TITLE: the full
 * suffix if it fits, then a short suffix, then the bare title. Mirrors
 * composeTitle() in the website's components/page-meta.tsx.
 */
export function composeTitle(title: string): string {
  for (const suffix of [` | ${SITE_NAME}`, " | Humanity + AI", ""]) {
    if (title.length + suffix.length <= MAX_TITLE) return `${title}${suffix}`;
  }
  return clampText(title, MAX_TITLE);
}

/** Cut text at a word boundary so it fits `max` characters, adding an ellipsis. */
export function clampText(text: string, max: number = MAX_DESCRIPTION): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:—–-]+$/, "")}…`;
}

const HOME_TITLE = `${SITE_NAME} | Bridging Humanity and AI`;

interface MetaData {
  title: string;
  description: string;
  canonical: string;
  ogType: string;
  ogImage: string;
  noIndex?: boolean;
  /** Extra JSON-LD objects to embed in <head>. */
  jsonLd?: Record<string, unknown>[];
}

interface BodyContent {
  heading: string;
  subheading?: string;
  body: string;
  nav?: string;
}

type RouteEntry = MetaData & { bodyContent?: BodyContent };

function page(
  path: string,
  title: string,
  description: string,
  bodyContent?: BodyContent,
  extra: Partial<MetaData> = {},
): RouteEntry {
  return {
    title: path === "/" ? title : composeTitle(title),
    description,
    canonical: `${SITE_URL}${path}`,
    ogType: "website",
    ogImage: DEFAULT_IMAGE,
    bodyContent,
    ...extra,
  };
}

/**
 * Server-rendered head tags for each public route. Keep the titles and
 * descriptions in step with the <PageMeta>/<Seo> props on the matching page in
 * artifacts/humanity-ai-website so the raw HTML and the rendered page agree.
 */
export const STATIC_ROUTES: Record<string, RouteEntry> = {
  "/": page(
    "/",
    HOME_TITLE,
    "Humanity + AI, Inc. is a nonprofit bridging humanity and AI through ethical AI education, research and community programs. Founded by Danielle A. Franklin.",
    {
      heading: "Humanity + AI, Inc.",
      subheading: "Bridging Humanity and Artificial Intelligence",
      body: "Humanity + AI, Inc. is a nonprofit organization dedicated to ethical AI development, community empowerment, and ensuring that artificial intelligence serves all of humanity. Founded by Danielle A. Franklin, a 20+ year defense and AI executive, we bring together technologists, ethicists, educators, and community leaders to shape the future of AI responsibly.",
      nav: "About | Programs | Blog | Events | AI Hub | Contact | Donate",
    },
  ),
  "/about": page(
    "/about",
    "About — Mission, Board & Story",
    "Our mission to bridge humanity and artificial intelligence, our founding story, and the board of directors behind Humanity + AI's ethical AI education work.",
    {
      heading: "About Humanity + AI, Inc.",
      subheading: "Our Mission, Story & Team",
      body: "Humanity + AI, Inc. was founded to ensure that advances in artificial intelligence benefit humanity broadly, not just a privileged few. Our mission is to bridge the gap between human values and AI capabilities through education, advocacy, and community building. We are led by a diverse board of directors including Danielle A. Franklin (Founder & Executive Director), Jofiah Jose Prakash (AI Ethics & Governance Director), William Kreitzer (Finance & Fundraising Strategist), and other distinguished leaders in technology, ethics, and social impact.",
      nav: "Mission | Board of Directors | Our Story | Values | Timeline",
    },
  ),
  "/programs": page(
    "/programs",
    "Programs — Initiatives & Research",
    "Humanity + AI programs: Project ROSIE, AI Ethics & Governance, Humans in the Model, Community AI Literacy, the AI Training Hub and animal welfare advocacy.",
    {
      heading: "Programs & Initiatives",
      subheading: "Making AI Accessible, Ethical, and Human-Centered",
      body: "Humanity + AI, Inc. runs a portfolio of programs designed to make AI education accessible and to ensure ethical AI development. Our flagship programs include: Project ROSIE — research integrating AI, frequency analysis and behavioral science to pioneer interspecies communication, powering the TalkingDOG wearable harness; InclusiCare & InclusiGear — AI for nonverbal and neurodivergent communication; Tech Leadership — cultivating the next generation of technology leaders; AI Ethics & Governance — developing frameworks for responsible AI deployment; Humans in the Model — keeping people at the center of AI with rights-clear, human-authored training data; Community AI Literacy — hands-on AI education for all skill levels; AI Training Hub — free courses and learning paths; and Animal Welfare Advocacy — supporting SOS Galgos and using AI to aid rescue and welfare research.",
      nav: "Project ROSIE | InclusiCare & InclusiGear | Tech Leadership | AI Ethics | Humans in the Model | AI Literacy | Training Hub | Animal Welfare",
    },
  ),
  "/training": page(
    "/training",
    "AI Learning Hub — Free Courses & Tools",
    "Access free AI education resources, hands-on courses, structured learning paths, and open-source tools curated by Humanity + AI, Inc. for all skill levels.",
    {
      heading: "AI Learning Hub",
      subheading: "Free Courses, Learning Paths & Open Source Tools",
      body: "The Humanity + AI Learning Hub provides free, accessible AI education resources for everyone — from curious beginners to seasoned professionals. Our curriculum is built on the PJMF AI Journey framework covering foundational AI concepts, machine learning, ethics, and real-world applications. Features include structured learning paths, video courses, open-source tool recommendations, case studies, and an AI & Philanthropy resource track.",
      nav: "Getting Started | Learning Paths | Video Courses | Open Source Tools | Case Studies | AI & Philanthropy",
    },
  ),
  "/blog": page(
    "/blog",
    "Thought Leadership — Articles & Books",
    "Read expert articles, books, and insights on AI ethics, technology leadership, and the future of artificial intelligence from the Humanity + AI community.",
    {
      heading: "Thought Leadership",
      subheading: "Articles, Books & Insights on AI, Ethics & Technology",
      body: "Our editorial hub features expert perspectives on artificial intelligence, technology leadership, and the future of human-AI collaboration. Browse peer articles from our community of practitioners, ethicists, and educators — plus a curated library of AI and machine learning books. Topics include AI ethics, governance, responsible deployment, inclusion in tech, and the societal implications of advancing AI systems.",
      nav: "All Articles | Books | AI Ethics | Technology Leadership | Community Voices",
    },
  ),
  "/events": page(
    "/events",
    "Events — Workshops, Talks & Podcasts",
    "Humanity + AI workshops, talks, podcasts and meetups on AI ethics, technology leadership and community empowerment, plus recordings of past sessions.",
    {
      heading: "Events",
      subheading: "Workshops, Talks, Podcasts & Meetups",
      body: "Connect with the Humanity + AI community at our upcoming events. We host workshops, seminars, webinars, the Humanity + AI Podcasts and Quick Hacks series, networking meetups, and educational talks on AI ethics, technology leadership, and community empowerment. Recordings of past sessions are linked from each event.",
      nav: "Upcoming Events | Workshops | Podcasts | Networking | Past Events",
    },
  ),
  "/ai-hub": page(
    "/ai-hub",
    "AI Hub — Community Q&A Assistant",
    "Chat with our AI assistant for answers about Humanity + AI programs, resources, AI ethics, and community initiatives. Powered by OpenAI.",
    undefined,
    { noIndex: true },
  ),
  "/contact": page(
    "/contact",
    "Contact — Partnerships & Press",
    "Get in touch with Humanity + AI, Inc. for questions, partnerships, media requests and community collaboration. Email danielle@humanityplusai.org.",
    {
      heading: "Contact Humanity + AI, Inc.",
      subheading: "Questions, Partnerships & Press Inquiries",
      body: "We welcome questions, partnership opportunities, media requests, and community collaboration. Reach us by email at danielle@humanityplusai.org, by phone at (808) 652-2090, or find us on Instagram @humanity_ai_inc and LinkedIn at /company/humanity-plus-ai-inc/. Use the contact form to send us a message directly.",
    },
  ),
  "/donate": page(
    "/donate",
    "Donate — Support Ethical AI for All",
    "Support Humanity + AI, Inc. with a tax-deductible donation that funds AI education, ethics programs and community initiatives that make AI accessible to all.",
    {
      heading: "Support Humanity + AI, Inc.",
      subheading: "Make a Tax-Deductible Donation",
      body: "Your donation directly funds AI education programs, ethics research, community workshops, and initiatives that make artificial intelligence accessible and beneficial to everyone. We offer one-time and recurring donation options with impact areas including AI Literacy, Ethics & Governance, Tech Leadership, Community Programs, and Animal Welfare AI. Every contribution helps shape a future where AI serves humanity.",
    },
  ),
  "/privacy": page(
    "/privacy",
    "Privacy Policy",
    "How Humanity + AI, Inc. collects and uses information gathered through our website and our iOS and Android apps.",
    { heading: "Privacy Policy", body: "How Humanity + AI, Inc. collects and uses information gathered through our website and our iOS and Android apps." },
  ),
  "/terms": page(
    "/terms",
    "Terms of Service",
    "The terms and conditions that govern your use of the Humanity + AI, Inc. website, programs, and community.",
    { heading: "Terms of Service", body: "The terms and conditions that govern your use of the Humanity + AI, Inc. website, programs, and community." },
  ),
  "/delete-account": page(
    "/delete-account",
    "Delete Your Account and Data",
    "How to request deletion of your Humanity + AI account and the data associated with it.",
    { heading: "Delete Your Account and Data", body: "How to request deletion of your Humanity + AI account and the data associated with it." },
  ),

  // AI Builders Academy (AI for Kids). Titles carry their own suffix, as the
  // <Seo> component in src/aiforkids does, so they are used as written.
  "/aiforkids": kidsPage(
    "",
    "AI for Kids | AI Builders Academy by Humanity + AI",
    "An eight-week, hands-on AI academy for grades 3–12 in Tampa Bay. Students build real AI projects, learn responsible AI and present at a family showcase.",
    "Build the Future with AI",
  ),
  "/aiforkids/program": kidsPage(
    "/program",
    "Program Overview | AI Builders Academy",
    "Eight weeks, 60 minutes a week, 20 students maximum, grades 3–12. Project-based AI learning with a family showcase in Week 8.",
    "AI Builders Academy — Program Overview",
  ),
  "/aiforkids/curriculum": kidsPage(
    "/curriculum",
    "Eight-Week AI Curriculum | AI Builders Academy",
    "Week by week: intro to AI, AI creativity, video and voice, programming with AI, AI in the real world with a live ROSIE demo, and the family showcase.",
    "Eight weeks, eight makes, one showcase",
  ),
  "/aiforkids/pricing": kidsPage(
    "/pricing",
    "Pricing & Scholarships | AI Builders Academy",
    "Tuition for the eight-week AI Builders Academy: Creator tier $399 for the full program. Need-based scholarships for every session; cost never blocks a student.",
    "One price, the whole program",
  ),
  "/aiforkids/parents": kidsPage(
    "/parents",
    "For Parents | AI Builders Academy",
    "Why AI literacy matters, how we keep students safe, what your child will build, and what it costs. Scholarships available for every session.",
    "You don't need to understand AI. Your child does.",
  ),
  "/aiforkids/schools": kidsPage(
    "/schools",
    "Bring AI Builders Academy to Your School | Humanity + AI",
    "A turnkey eight-week AI enrichment program for grades 3–12: instructor and curriculum provided, no teacher prep, insured and background-checked. Tampa Bay.",
    "Bring a real AI program to your school",
  ),
  "/aiforkids/scholarships": kidsPage(
    "/scholarships",
    "Scholarships | AI Builders Academy",
    "Need-based scholarships cover partial or full tuition for the eight-week AI Builders Academy. No student is turned away for cost; no proof of hardship needed.",
    "AI Builders Academy Scholarships",
  ),
  "/aiforkids/about": kidsPage(
    "/about",
    "About & Heritage | AI Builders Academy by Humanity + AI",
    "AI Builders Academy is a program of Humanity + AI, Inc., founded by Danielle Franklin: former NVIDIA, 20 years supporting the DoD, developer of ROSIE.",
    "About AI Builders Academy",
  ),
  "/aiforkids/faq": kidsPage(
    "/faq",
    "FAQ | AI Builders Academy",
    "Answers for parents and school administrators: ages, experience required, devices, software used, missed classes, insurance, screening and cost.",
    "Questions, answered plainly",
  ),
  "/aiforkids/contact": kidsPage(
    "/contact",
    "Contact | AI Builders Academy",
    "Contact Humanity + AI about AI Builders Academy — general questions, school partnerships, instructor applications, volunteering or sponsorship.",
    "Talk to a human",
  ),
  "/aiforkids/enroll": kidsPage(
    "/enroll",
    "Enroll | AI Builders Academy",
    "Parent-initiated enrollment for the eight-week AI Builders Academy. Takes about five minutes. Scholarships available.",
    "Enroll in AI Builders Academy",
    true,
  ),
  "/aiforkids/enroll/received": kidsPage(
    "/enroll/received",
    "Enrollment received | AI Builders Academy",
    "Your AI Builders Academy enrollment has been received.",
    "Enrollment received",
    true,
  ),
};

function kidsPage(sub: string, title: string, description: string, heading: string, noIndex = false): RouteEntry {
  return {
    title,
    description,
    canonical: `${SITE_URL}/aiforkids${sub}`,
    ogType: "website",
    ogImage: DEFAULT_IMAGE,
    noIndex,
    bodyContent: noIndex ? undefined : { heading, subheading: "AI Builders Academy by Humanity + AI", body: description },
  };
}

/**
 * Routes that must never be indexed: sign-in and account flows, the author
 * workspace and the AI for Kids Studio, Hub and Facilitator apps (children's
 * work). They are left out of the sitemap as well.
 */
const NOINDEX_PATTERNS: RegExp[] = [
  /^\/login$/,
  /^\/signup$/,
  /^\/forgot-password$/,
  /^\/reset-password$/,
  /^\/author(\/.*)?$/,
  /^\/aiforkids\/(studio|hub|facilitator|week|bereadyforai)(\/.*)?$/,
];

export function isNoIndexPath(pathname: string): boolean {
  if (STATIC_ROUTES[pathname]?.noIndex) return true;
  return NOINDEX_PATTERNS.some((re) => re.test(pathname));
}

/**
 * Static pages listed in /sitemap.xml. Every entry must be an indexable route
 * in STATIC_ROUTES (seo.test.ts checks this). Data-driven URLs (board members,
 * blog posts, author profiles) are added by the sitemap handler.
 */
export const SITEMAP_STATIC_ROUTES: { url: string; priority: string; changefreq: string }[] = [
  { url: "/", priority: "1.0", changefreq: "weekly" },
  { url: "/about", priority: "0.9", changefreq: "monthly" },
  { url: "/programs", priority: "0.9", changefreq: "monthly" },
  { url: "/training", priority: "0.8", changefreq: "weekly" },
  { url: "/blog", priority: "0.9", changefreq: "weekly" },
  { url: "/events", priority: "0.8", changefreq: "weekly" },
  { url: "/contact", priority: "0.6", changefreq: "yearly" },
  { url: "/donate", priority: "0.7", changefreq: "monthly" },
  { url: "/privacy", priority: "0.3", changefreq: "yearly" },
  { url: "/terms", priority: "0.3", changefreq: "yearly" },
  { url: "/delete-account", priority: "0.2", changefreq: "yearly" },
  { url: "/aiforkids", priority: "0.9", changefreq: "weekly" },
  { url: "/aiforkids/program", priority: "0.8", changefreq: "monthly" },
  { url: "/aiforkids/curriculum", priority: "0.8", changefreq: "monthly" },
  { url: "/aiforkids/pricing", priority: "0.8", changefreq: "monthly" },
  { url: "/aiforkids/parents", priority: "0.8", changefreq: "monthly" },
  { url: "/aiforkids/schools", priority: "0.9", changefreq: "monthly" },
  { url: "/aiforkids/scholarships", priority: "0.7", changefreq: "monthly" },
  { url: "/aiforkids/about", priority: "0.6", changefreq: "monthly" },
  { url: "/aiforkids/faq", priority: "0.6", changefreq: "monthly" },
  { url: "/aiforkids/contact", priority: "0.6", changefreq: "monthly" },
];

const BOARD_MEMBERS: Record<string, { name: string; title: string; shortBio: string; fullBio?: string }> = {
  "danielle-franklin": {
    name: "Danielle A. Franklin",
    title: "Founder, Executive Director & Board Chair",
    shortBio:
      "Defense technology executive and AI innovator with 20+ years driving mission-impact across OSD, SDA, U.S. Navy, MDA, and USSF.",
    fullBio:
      "Danielle A. Franklin is the founder and executive director of Humanity + AI, Inc. With over 20 years of experience at the intersection of defense technology and artificial intelligence, she has led strategic initiatives at the Office of the Secretary of Defense, Space Development Agency, U.S. Navy, Missile Defense Agency, and U.S. Space Force. She founded Humanity + AI to ensure that the benefits of AI are accessible to all communities and that AI development remains aligned with human values.",
  },
  "jofia-jose-prakash": {
    name: "Jofiah Jose Prakash",
    title: "AI Ethics & Governance Director",
    shortBio:
      "Enterprise AI Architect with 15+ years of experience in software engineering and machine learning, holding 4 AI patents.",
    fullBio:
      "Jofiah Jose Prakash serves as AI Ethics & Governance Director at Humanity + AI, Inc. As an Enterprise AI Architect with 15+ years in software engineering and machine learning, he holds 4 AI patents and has deep expertise in designing responsible, production-grade AI systems. He contributes thought leadership on cache-aware agent architecture and the emerging engineering disciplines required for trustworthy AI at scale.",
  },
  "william-kreitzer": {
    name: "William Kreitzer",
    title: "Finance & Fundraising Strategist",
    shortBio:
      "Finance & Fundraising Strategist overseeing financial health, grant strategy, donor development, and budget planning for Humanity + AI, Inc.",
  },
  "nirmal-jingar": {
    name: "Nirmal Jingar",
    title: "AI & Emerging Technology Strategy and Governance Director",
    shortBio:
      "Senior technology leader directing enterprise AI, platforms, and modernization at Wayfair. IEEE Senior Member, Forbes Technology Council, and recognized voice on responsible AI at production scale.",
  },
  "alexis-ramsey-tobienne": {
    name: "Alexis Ramsey-Tobienne, PhD",
    title: "Director, AI Literacy & Academic Integrity",
    shortBio:
      "Assistant Dean for Artificial Intelligence and Learning Integrity at Eckerd College, focused on critical AI literacy and the ethical integration of AI in liberal arts education. Chair of the Academic Honor Council and Director of Writing Excellence. PhD in Rhetoric and Composition, Purdue University.",
  },
  "david-wood": {
    name: "David Wood",
    title: "Board Director, Strategic Partnerships & Human-Centered AI",
    shortBio:
      "Strategic coach, trusted advisor, and USMC veteran with 40+ years across startups, executive leadership, federal technology sales, and AI advisory. Founding Partner of Gladwood LLC and Senior Advisor across multiple AI and nonprofit boards.",
  },
  "vasu-raj-jain": {
    name: "Vasu Raj Jain",
    title: "Chief of AI in Advertising & Media",
    shortBio:
      "Senior Software Development Engineer at Amazon Ads leading large-scale ad serving infrastructure that generates billions in annual revenue across Prime Video, live sports, and DOOH. Forbes Technology Council member, IAB Tech Lab contributor, and builder of agentic AI platforms.",
  },
  "vina-torossian": {
    name: "Vina Torossian",
    title: "Director, Human Authenticity, Leadership, Consciousness & AI, and Board Treasurer",
    shortBio:
      "Vice President and Cash Management Relationship Leader with 20+ years across global transaction banking, treasury strategy, and trade finance. A TEDx speaker and international keynote presenter on leadership, resilience, and collective impact.",
  },
};


export const BOARD_MEMBER_SLUGS = Object.keys(BOARD_MEMBERS);

function escape(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** JSON for a <script> body: `<` is escaped so text can never close the tag. */
function jsonLdScript(obj: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, "\\u003c")}</script>`;
}

function buildBodyPreview(content: BodyContent): string {
  const navHtml = content.nav
    ? `<nav><p>${escape(content.nav)}</p></nav>`
    : "";
  const subHtml = content.subheading
    ? `<p><strong>${escape(content.subheading)}</strong></p>`
    : "";
  return `<div id="prerender-content" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;" aria-hidden="true">${navHtml}<main><h1>${escape(content.heading)}</h1>${subHtml}<p>${escape(content.body)}</p></main></div>`;
}

/**
 * Removes the generic head tags that index.html ships with. Every tag the
 * server writes carries data-seo so the browser bundle (src/main.tsx) can drop
 * them on start-up and leave a single set, the one the page renders.
 */
function stripHeadMeta(html: string): string {
  return html
    .replace(/<link\s+rel="canonical"[^>]*>\s*/g, "")
    .replace(/<meta\s+name="robots"[^>]*>\s*/g, "")
    .replace(/<meta\s+property="og:url"[^>]*>\s*/g, "");
}

function replaceHeadMeta(html: string, meta: MetaData, bodyContent?: BodyContent): string {
  let result = html;

  result = result.replace(/<title>[^<]*<\/title>/, `<title>${escape(meta.title)}</title>`);
  result = stripHeadMeta(result);
  result = result.replace(/<meta\s+name="description"[^>]*>\s*/g, "");
  result = result.replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/g, "");
  result = result.replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/g, "");

  const desc = escape(meta.description);
  const canonical = escape(meta.canonical);
  const image = escape(meta.ogImage);
  const title = escape(meta.title);
  const ogType = escape(meta.ogType);

  const tags = [
    `<meta name="description" content="${desc}" data-seo />`,
    `<link rel="canonical" href="${canonical}" data-seo />`,
    ...(meta.noIndex ? [`<meta name="robots" content="noindex, nofollow" data-seo />`] : []),
    `<meta property="og:site_name" content="${escape(SITE_NAME)}" data-seo />`,
    `<meta property="og:locale" content="en_US" data-seo />`,
    `<meta property="og:title" content="${title}" data-seo />`,
    `<meta property="og:description" content="${desc}" data-seo />`,
    `<meta property="og:type" content="${ogType}" data-seo />`,
    `<meta property="og:url" content="${canonical}" data-seo />`,
    `<meta property="og:image" content="${image}" data-seo />`,
    `<meta name="twitter:card" content="summary_large_image" data-seo />`,
    `<meta name="twitter:title" content="${title}" data-seo />`,
    `<meta name="twitter:description" content="${desc}" data-seo />`,
    `<meta name="twitter:image" content="${image}" data-seo />`,
    ...(meta.jsonLd ?? []).map(jsonLdScript),
  ].join("\n    ");

  result = result.replace("</head>", `    ${tags}\n  </head>`);

  if (bodyContent && !meta.noIndex) {
    const bodyPreview = buildBodyPreview(bodyContent);
    result = result.replace('<div id="root">', `${bodyPreview}\n    <div id="root">`);
  }

  return result;
}

/**
 * For routes without their own entry: drop index.html's home-page canonical
 * and og:url (a wrong canonical is worse than none; the page adds the right
 * one when it renders) and mark private or missing pages noindex.
 */
function genericHead(html: string, noIndex: boolean): string {
  const result = stripHeadMeta(html);
  if (!noIndex) return result;
  return result.replace("</head>", `    <meta name="robots" content="noindex, nofollow" data-seo />\n  </head>`);
}

// ---------------------------------------------------------------------------
// Events: schema.org Event markup for upcoming events on /events.

const TIME_RE = /(\d{1,2}):(\d{2})\s*(AM|PM)/gi;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** UTC offset of America/New_York on the given date, e.g. "-05:00". */
function easternOffset(isoDate: string): string {
  const zone = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(`${isoDate}T17:00:00Z`))
    .find((p) => p.type === "timeZoneName")?.value;
  const m = zone?.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return "-05:00";
  return `${m[1]}${m[2].padStart(2, "0")}:${m[3] ?? "00"}`;
}

/**
 * ISO 8601 start/end from the event's date ("2026-12-18") and free-text time
 * ("5:00 PM - 6:00 PM ET"). Times are only used when they are stated in
 * Eastern time; otherwise the date alone is returned.
 */
export function eventDates(e: Pick<Event, "date" | "time">): { startDate: string; endDate?: string } {
  if (!ISO_DATE_RE.test(e.date)) return { startDate: e.date };
  const head = e.time.split("(")[0];
  if (!/\b(ET|Eastern|EST|EDT)\b/i.test(head)) return { startDate: e.date };
  const times = [...head.matchAll(TIME_RE)];
  if (times.length === 0) return { startDate: e.date };
  const offset = easternOffset(e.date);
  const iso = (m: RegExpMatchArray) => {
    let h = parseInt(m[1], 10) % 12;
    if (m[3].toUpperCase() === "PM") h += 12;
    return `${e.date}T${String(h).padStart(2, "0")}:${m[2]}:00${offset}`;
  };
  return { startDate: iso(times[0]), ...(times[1] ? { endDate: iso(times[1]) } : {}) };
}

function absoluteUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//.test(url)) return url;
  return url.startsWith("/") ? `${SITE_URL}${url}` : undefined;
}

const ORGANIZATION_REF = { "@type": "NonprofitOrganization", name: SITE_NAME, url: SITE_URL };

/** Today's date in Eastern time as YYYY-MM-DD. */
function todayEastern(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

export function upcomingEventsJsonLd(events: Event[], now = new Date()): Record<string, unknown>[] {
  const today = todayEastern(now);
  return events
    .filter((e) => ISO_DATE_RE.test(e.date) && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 20)
    .map((e) => {
      const online = /^(online|virtual)/i.test(e.location.trim());
      // Riverside studio links are join links for our own recordings; point
      // search engines at the public events page instead.
      const ownStudio = !!e.link && /riverside\.com\/studio\//.test(e.link);
      const publicLink = e.link && !ownStudio && /^https?:\/\//.test(e.link) ? e.link : `${SITE_URL}/events`;
      const image = absoluteUrl(e.imageUrl);
      return {
        "@context": "https://schema.org",
        "@type": "Event",
        name: e.title,
        description: clampText(e.description, 300),
        ...eventDates(e),
        eventStatus: "https://schema.org/EventScheduled",
        eventAttendanceMode: online
          ? "https://schema.org/OnlineEventAttendanceMode"
          : "https://schema.org/OfflineEventAttendanceMode",
        location: online
          ? { "@type": "VirtualLocation", url: publicLink }
          : { "@type": "Place", name: e.location, address: e.location },
        url: publicLink,
        ...(image ? { image: [image] } : {}),
        ...(ownStudio ? { organizer: ORGANIZATION_REF } : {}),
        ...(e.speakerName
          ? {
              performer: {
                "@type": "Person",
                name: e.speakerName,
                ...(e.speakerProfileUrl ? { sameAs: e.speakerProfileUrl } : {}),
              },
            }
          : {}),
      };
    });
}

// ---------------------------------------------------------------------------

export interface InjectOptions {
  /** The path is not a known route and is served with a 404 status. */
  notFound?: boolean;
}

export async function injectSeoMeta(
  url: string,
  html: string,
  storage: IStorage,
  opts: InjectOptions = {},
): Promise<string> {
  const pathname = url.split("?")[0].split("#")[0].replace(/(.)\/+$/, "$1");

  const staticRoute = STATIC_ROUTES[pathname];
  if (staticRoute) {
    if (pathname === "/events") {
      try {
        const jsonLd = upcomingEventsJsonLd(await storage.getEvents());
        if (jsonLd.length) return replaceHeadMeta(html, { ...staticRoute, jsonLd }, staticRoute.bodyContent);
      } catch {
      }
    }
    return replaceHeadMeta(html, staticRoute, staticRoute.bodyContent);
  }

  const blogMatch = pathname.match(/^\/blog\/(.+)$/);
  if (blogMatch) {
    const slug = blogMatch[1];
    try {
      const post = await storage.getBlogPostBySlug(slug);
      if (post) {
        const metaTitle = post.seoTitle || post.title;
        const metaDesc =
          post.seoDescription ||
          post.excerpt ||
          `Read ${post.title} on Humanity + AI.`;
        const image = post.featuredImageUrl || post.imageUrl || DEFAULT_IMAGE;
        const imageUrl = image.startsWith("http") ? image : `${SITE_URL}${image}`;

        const canonical = post.mediumUrl
          ? post.mediumUrl
          : `${SITE_URL}/blog/${post.slug}`;

        const publishedDate = post.publishedAt
          ? new Date(post.publishedAt).toLocaleDateString("en-US", {
              year: "numeric",
              month: "long",
              day: "numeric",
            })
          : "";

        const fullMeta = {
          title: composeTitle(metaTitle),
          description: clampText(metaDesc),
          canonical,
          ogType: "article",
          ogImage: imageUrl,
        };

        const bodyContent: BodyContent = {
          heading: post.title,
          subheading: publishedDate
            ? `${post.contentType === "book" ? "Book" : "Article"} · ${publishedDate}`
            : post.contentType === "book" ? "Book" : "Article",
          body: post.excerpt || metaDesc.slice(0, 300),
        };

        return replaceHeadMeta(html, fullMeta, bodyContent);
      }
    } catch {
    }
    return replaceHeadMeta(html, STATIC_ROUTES["/blog"], STATIC_ROUTES["/blog"].bodyContent);
  }

  const profileMatch = pathname.match(/^\/profile\/(.+)$/);
  if (profileMatch) {
    const username = profileMatch[1];
    try {
      const user = await storage.getUserByUsername(username);
      if (user) {
        const name = user.displayName || user.username;
        const desc = clampText(
          user.bio ? `${name} — ${user.bio}` : `Author profile for ${name} on Humanity + AI, Inc.`,
        );
        const image =
          user.avatarUrl && user.avatarUrl.startsWith("http")
            ? user.avatarUrl
            : user.avatarUrl
              ? `${SITE_URL}${user.avatarUrl}`
              : DEFAULT_IMAGE;

        const fullMeta = {
          title: composeTitle(`${name} — Author Profile`),
          description: desc,
          canonical: `${SITE_URL}/profile/${user.username}`,
          ogType: "profile",
          ogImage: image,
        };

        const bodyContent: BodyContent = {
          heading: name,
          subheading: user.title
            ? `${user.title}${user.organization ? ` · ${user.organization}` : ""}`
            : user.organization || "Author",
          body: user.bio || `${name} is an author and contributor at Humanity + AI, Inc.`,
        };

        return replaceHeadMeta(html, fullMeta, bodyContent);
      }
    } catch {
    }
    return genericHead(html, true);
  }

  const boardMatch = pathname.match(/^\/about\/board\/(.+)$/);
  if (boardMatch) {
    const slug = boardMatch[1];
    const member = BOARD_MEMBERS[slug];
    if (member) {
      const fullMeta = {
        title: boardMemberTitle(member.name, member.title),
        description: clampText(member.shortBio),
        canonical: `${SITE_URL}/about/board/${slug}`,
        ogType: "profile",
        ogImage: DEFAULT_IMAGE,
      };

      const bodyContent: BodyContent = {
        heading: member.name,
        subheading: member.title,
        body: member.fullBio || member.shortBio,
        nav: `Board of Directors · ${member.name} · Humanity + AI, Inc.`,
      };

      return replaceHeadMeta(html, fullMeta, bodyContent);
    }
    return genericHead(html, true);
  }

  return genericHead(html, opts.notFound === true || isNoIndexPath(pathname));
}

/**
 * "Name — Role | Humanity + AI, Inc." when it fits, else "Name — Board Member",
 * else the name. Mirrors boardMemberTitle() in pages/board-member.tsx.
 */
export function boardMemberTitle(name: string, role: string): string {
  for (const base of [`${name} — ${role}`, `${name} — Board Member`]) {
    const t = composeTitle(base);
    if (t.startsWith(base)) return t;
  }
  return composeTitle(name);
}
