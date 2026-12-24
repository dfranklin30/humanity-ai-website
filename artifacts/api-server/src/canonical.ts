import type { Request, Response, NextFunction } from "express";
import { APP_ROLE, isKidsPath } from "./role";
import { SITE_URL } from "./seo";

/**
 * One address per page. Search Console was indexing the same pages under
 * several hosts and spellings, which it reports as "Duplicate without
 * user-selected canonical", "Alternate page with proper canonical tag" and
 * "Soft 404":
 *
 *   www.humanityplusai.org/...          served a full copy of the site
 *   aiforkids.humanityplusai.org/blog/… the kids host serves the whole bundle,
 *                                       but has no blog/events API → empty page
 *   humanityplusai.org/privacy/         trailing slash
 *
 * Only GET and HEAD are redirected: an API POST to the wrong host should fail
 * loudly, not be replayed as a GET.
 */

const SITE_HOST = new URL(SITE_URL).host;

/** Paths that belong to the kids platform (its pages, API and health check). */
function isKidsHostPath(pathname: string): boolean {
  return isKidsPath(pathname) || pathname.startsWith("/api/");
}

/** Static assets keep their extension; HTML routes have none. */
function looksLikeAsset(pathname: string): boolean {
  return /\.[a-z0-9]{1,8}$/i.test(pathname);
}

export function canonicalUrlRedirects(req: Request, res: Response, next: NextFunction): void {
  if (req.method !== "GET" && req.method !== "HEAD") return void next();

  const host = (req.headers.host || "").toLowerCase().split(":")[0];
  const pathname = req.path;
  const query = req.originalUrl.slice(pathname.length);

  // 1. www → apex. Only the site itself is this strict; a kids-host "www"
  //    does not exist.
  if (host === `www.${SITE_HOST}`) {
    return void res.redirect(301, `${SITE_URL}${pathname}${query}`);
  }

  // 2. The kids host serves the Studio, Hub and facilitator pages only.
  //    Everything else (home, blog, board, /aiforkids marketing pages) lives
  //    on the main site; send crawlers and people there instead of rendering
  //    a copy with no data behind it.
  if (APP_ROLE === "kids" && !isKidsHostPath(pathname) && !looksLikeAsset(pathname)) {
    return void res.redirect(301, `${SITE_URL}${pathname}${query}`);
  }

  // 3. Trailing slash: /privacy/ → /privacy. (/ itself stays.)
  if (pathname.length > 1 && pathname.endsWith("/") && !looksLikeAsset(pathname)) {
    const trimmed = pathname.replace(/\/+$/, "") || "/";
    return void res.redirect(301, `${trimmed}${query}`);
  }

  next();
}
