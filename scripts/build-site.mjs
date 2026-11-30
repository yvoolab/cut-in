// Copies exactly what server.mjs serves into deploy/public/ (same paths), for the Cut In site Worker.
// Skips TypeScript sources, tests, source maps and env/secret files. Node stdlib only.
// Usage: npm run build   (so dist/ exists)   then   npm run build:site
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Keep in sync with ALLOWED in server.mjs (trailing slash dropped).
export const SITE_PATHS = ["apps", "dist", "node_modules/ts-fsrs/dist", "node_modules/pdfjs-dist/build"];

/** True when a file or directory must not be published. */
export function isSkipped(path) {
  const name = basename(path);
  if (path.split(sep).includes("__tests__")) return true;
  if (name.endsWith(".ts") || name.endsWith(".map")) return true;
  if (name === ".env" || name.startsWith(".env.") || name.endsWith(".pem") || name.endsWith(".key")) return true;
  if (name === ".git" || name === ".DS_Store") return true;
  return false;
}

/** Copies SITE_PATHS from root into outDir (recreated). Returns the list of paths that were copied. */
export function buildSite(root, outDir, paths = SITE_PATHS) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const copied = [];
  for (const p of paths) {
    const src = join(root, ...p.split("/"));
    if (!existsSync(src)) {
      console.warn(`build-site: missing ${p} (skipped)`);
      continue;
    }
    cpSync(src, join(outDir, ...p.split("/")), {
      recursive: true,
      filter: (s) => !isSkipped(relative(root, s)) && (statSync(s).isDirectory() || !isSkipped(s)),
    });
    copied.push(p);
  }
  return copied;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const out = join(root, "deploy", "public");
  const copied = buildSite(root, out);
  console.log(`build-site: copied ${copied.join(", ")} -> deploy/public/`);
}
