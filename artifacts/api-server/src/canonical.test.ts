import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalUrlRedirects } from "./canonical";

type Result = { status?: number; location?: string; next: boolean };

function run(host: string, url: string, method = "GET"): Result {
  const r: Result = { next: false };
  const pathname = url.split("?")[0];
  const req = { method, headers: { host }, path: pathname, originalUrl: url } as any;
  const res = { redirect(status: number, location: string) { r.status = status; r.location = location; } } as any;
  canonicalUrlRedirects(req, res, () => { r.next = true; });
  return r;
}

test("www is sent to the apex host, path and query kept", () => {
  const r = run("www.humanityplusai.org", "/donate?campaign=x");
  assert.equal(r.status, 301);
  assert.equal(r.location, "https://humanityplusai.org/donate?campaign=x");
});

test("trailing slash is dropped", () => {
  const r = run("humanityplusai.org", "/privacy/");
  assert.equal(r.status, 301);
  assert.equal(r.location, "/privacy");
});

test("root, assets and API pass through", () => {
  assert.equal(run("humanityplusai.org", "/").next, true);
  assert.equal(run("humanityplusai.org", "/og-image.jpg").next, true);
  assert.equal(run("humanityplusai.org", "/api/blog").next, true);
  assert.equal(run("humanityplusai.org", "/blog/some-post").next, true);
});

test("only GET and HEAD are redirected", () => {
  assert.equal(run("www.humanityplusai.org", "/api/x", "POST").next, true);
});
