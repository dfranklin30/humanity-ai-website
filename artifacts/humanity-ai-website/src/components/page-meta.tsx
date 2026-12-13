import { Helmet } from "react-helmet-async";

const SITE_URL = "https://humanityplusai.org";
const SITE_NAME = "Humanity + AI, Inc.";
const DEFAULT_DESCRIPTION =
  "Humanity + AI, Inc. is a nonprofit bridging humanity and AI through ethical AI education, research and community programs. Founded by Danielle A. Franklin.";
const DEFAULT_IMAGE = `${SITE_URL}/og-image.jpg`;

interface PageMetaProps {
  title?: string;
  description?: string;
  canonical?: string;
  ogType?: "website" | "article" | "profile";
  ogImage?: string;
  ogImageAlt?: string;
  noIndex?: boolean;
}

const MAX_TITLE = 60;
const MAX_DESCRIPTION = 160;
const HOME_TITLE = `${SITE_NAME} | Bridging Humanity and AI`;

/**
 * Page title with the site name appended, shortened to fit 60 characters: the
 * full suffix if it fits, then a short one, then the bare title. Mirrors
 * composeTitle() in api-server/src/seo.ts.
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

/**
 * Board member page title: "Name — Role" when it fits with the site name,
 * else "Name — Board Member", else the name. Mirrors api-server/src/seo.ts.
 * Returns the base title for <PageMeta title>, which adds the suffix.
 */
export function boardMemberTitle(name: string, role: string): string {
  for (const base of [`${name} — ${role}`, `${name} — Board Member`]) {
    if (composeTitle(base).startsWith(base)) return base;
  }
  return name;
}

function resolveUrl(url: string | undefined, base: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return `${base}${url}`;
}

export function PageMeta({
  title,
  description = DEFAULT_DESCRIPTION,
  canonical,
  ogType = "website",
  ogImage = DEFAULT_IMAGE,
  ogImageAlt,
  noIndex = false,
}: PageMetaProps) {
  const fullTitle = title ? composeTitle(title) : HOME_TITLE;
  description = clampText(description);
  const canonicalUrl = resolveUrl(canonical, SITE_URL);
  const imageUrl = resolveUrl(ogImage, SITE_URL) ?? DEFAULT_IMAGE;

  return (
    <Helmet>
      <title>{fullTitle}</title>
      <meta name="description" content={description} />
      {canonicalUrl && <link rel="canonical" href={canonicalUrl} />}
      {noIndex && <meta name="robots" content="noindex, nofollow" />}

      <meta property="og:site_name" content={SITE_NAME} />
      <meta property="og:locale" content="en_US" />
      <meta property="og:title" content={fullTitle} />
      <meta property="og:description" content={description} />
      <meta property="og:type" content={ogType} />
      {canonicalUrl && <meta property="og:url" content={canonicalUrl} />}
      <meta property="og:image" content={imageUrl} />
      {ogImageAlt && <meta property="og:image:alt" content={ogImageAlt} />}

      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={fullTitle} />
      <meta name="twitter:description" content={description} />
      <meta name="twitter:image" content={imageUrl} />
      {ogImageAlt && <meta name="twitter:image:alt" content={ogImageAlt} />}
    </Helmet>
  );
}
