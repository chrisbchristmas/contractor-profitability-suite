// Run: node scripts/static-routes.test.mjs   (add --dist after `npm run build` to check the output too)
// Fails if a link used anywhere in the app or in an email points at a path that would 404 on the host.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectRoutes, HOST_REWRITES } from "./static-routes.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const routes = new Set(collectRoutes(root));
const served = (p) => p === "/" || routes.has(p.replace(/\/$/, "")) || HOST_REWRITES.some((x) => p.startsWith(x));

for (const must of ["/pricing", "/Dashboard", "/dashboard", "/compare/jobber", "/for/roofing", "/BlogPost", "/Terms", "/crew", "/invoice-paid"]) {
  assert.ok(routes.has(must), `expected route ${must}`);
}
assert.ok(!routes.has("/share/:token") && served("/share/abc123"));
assert.ok(!served("/this-does-not-exist") && !served("/ForRoofing"));

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(jsx?|tsx?|mjs)$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p);
  }
};
walk(path.join(root, "src"));
walk(path.join(root, "supabase/functions"));

const links = new Map(); // path -> first file using it
const note = (p, file) => {
  const clean = p.split(/[?#]/)[0];
  if (clean.startsWith("/") && !clean.startsWith("//") && !links.has(clean)) links.set(clean, path.relative(root, file));
};
// A path that runs straight into ${...} is built at runtime (/for/${slug}); only whole literal paths are checked.
const literal = (re, src, file) => {
  for (const m of src.matchAll(re)) if (src[m.index + m[0].length] !== "$") note(m[1], file);
};
for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  literal(/(?:\bto|\bhref)=\{?["'`](\/[^"'`${} ]*)/g, src, file);
  literal(/(?:navigate|Navigate to=|location\.href\s*=|location\.assign)\(?\s*["'`](\/[^"'`${} ]*)/g, src, file);
  for (const m of src.matchAll(/createPageUrl\(\s*["'`]([^"'`?]+)/g)) note("/" + m[1].replace(/ /g, "-"), file);
  literal(/contractorprofitabilitysuite\.com(\/[A-Za-z0-9/_-]*)/g, src, file);
  literal(/\$\{[A-Za-z_.]*(?:origin|url|Url|URL)[A-Za-z_.()]*\}(\/[A-Za-z][A-Za-z0-9/_-]*)/g, src, file);
}
const assets = new Set(fs.readdirSync(path.join(root, "public")).map((f) => "/" + f));
const broken = [...links].filter(([p]) => !served(p) && !assets.has(p) && !p.startsWith("/functions/") && !p.startsWith("/rest/") && !p.startsWith("/auth/") && !p.startsWith("/storage/") && !p.startsWith("/v1/"));
assert.deepEqual(broken, [], "links that would 404 on the host");

if (process.argv.includes("--dist")) {
  const dist = path.join(root, "dist");
  for (const r of routes) assert.ok(fs.existsSync(path.join(dist, ...r.split("/").filter(Boolean), "index.html")), `dist is missing ${r}`);
  const nf = fs.readFileSync(path.join(dist, "404.html"), "utf8");
  assert.ok(nf.includes('name="robots" content="noindex"') && nf.includes("/assets/"), "404.html must be noindex and boot the app");
  assert.ok(!fs.readFileSync(path.join(dist, "pricing/index.html"), "utf8").includes('name="robots"'), "real pages must stay indexable");
}
console.log(`static routes ok: ${routes.size} paths, ${links.size} links checked`);
