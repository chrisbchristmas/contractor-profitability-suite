// Real 404s on a static host.
//
// The host serves a file if one exists at the path, otherwise answers 404 with /404.html.
// So every route the app declares gets its own copy of index.html at build time, and an
// unknown URL gets a true HTTP 404 instead of the app shell with a 200.
//
// Routes are read from src/App.jsx and src/pages.config.js, so a new page is covered
// without touching this file. The one thing that cannot be a file is a route with a
// parameter (/share/:token): it needs a rewrite rule on the host. Those are listed in
// HOST_REWRITES, and the build fails on any parameterised route that is not listed.
import fs from "node:fs";
import path from "node:path";

// Each entry needs a rewrite rule on the Render static site: <prefix>* -> /index.html
export const HOST_REWRITES = ["/share/"];

export function collectRoutes(root) {
  const app = fs.readFileSync(path.join(root, "src/App.jsx"), "utf8");
  const cfg = fs.readFileSync(path.join(root, "src/pages.config.js"), "utf8");
  const declared = new Set();
  for (const m of app.matchAll(/path="(\/[^"]*)"/g)) declared.add(m[1]);
  // Anchored to the start of a line: the file's header comment contains an example PAGES block.
  const pages = cfg.match(/^export const PAGES = \{([\s\S]*?)^\}/m);
  if (!pages) throw new Error("static-routes: PAGES block not found in src/pages.config.js");
  for (const m of pages[1].matchAll(/"([^"]+)"\s*:/g)) declared.add("/" + m[1]);

  const staticRoutes = new Set();
  for (const route of declared) {
    if (route === "/") continue;
    if (/[:*]/.test(route)) {
      if (!HOST_REWRITES.some((p) => route.startsWith(p))) {
        throw new Error(
          `static-routes: "${route}" has a parameter, so it cannot be a static file. ` +
            `Add a rewrite rule on the host (<prefix>* -> /index.html) and list the prefix in HOST_REWRITES.`
        );
      }
      continue;
    }
    // The router matches case-insensitively and old links use lowercase (/dashboard),
    // so serve the declared spelling and the lowercase one.
    staticRoutes.add(route);
    staticRoutes.add(route.toLowerCase());
  }
  if (staticRoutes.size < 20) throw new Error(`static-routes: only ${staticRoutes.size} routes found, parser is out of date`);
  return [...staticRoutes].sort();
}

export function writeStaticRoutes(root, dist) {
  const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
  const routes = collectRoutes(root);
  for (const route of routes) {
    const dir = path.join(dist, ...route.split("/").filter(Boolean));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), html);
  }
  // Same app shell, so the in-app "Page Not Found" screen renders; noindex from the first byte.
  const notFound = html
    .replace(/<title>[\s\S]*?<\/title>/, "<title>Page not found | Contractor Profitability Suite</title>")
    .replace("</head>", '    <meta name="robots" content="noindex" />\n  </head>');
  if (!notFound.includes('name="robots"')) throw new Error("static-routes: could not mark 404.html noindex");
  fs.writeFileSync(path.join(dist, "404.html"), notFound);
  return routes;
}

export default function staticRoutesPlugin(root) {
  return {
    name: "static-routes",
    apply: "build",
    closeBundle() {
      writeStaticRoutes(root, path.join(root, "dist"));
    },
  };
}
