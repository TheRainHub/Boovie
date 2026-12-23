import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const env = { ...process.env, NEXT_PUBLIC_DISTRIBUTION: "play", SITE_LOCALES: "ru", NEXT_PUBLIC_BASE_PATH: "" };
execSync("npm run build", { stdio: "inherit", env });
const out = "out";
for (const page of ["privacy", "delete-account"]) {
  if (!existsSync(join(out, page, "index.html"))) throw new Error("Missing " + page);
}
// Only the web version registers this worker. Its rules mention web-only store routes.
rmSync(join(out, "sw.js"), { force: true });
const paths = readdirSync(out, { recursive: true });
for (const path of paths) {
  if (/^store[\\/](books|audio|covers)([\\/]|$)/.test(path)) throw new Error("Store file: " + path);
  if (/\.(?:js|html|txt)$/.test(path) && /\/store\/(books|audio|covers)\//.test(readFileSync(join(out, path), "utf8"))) {
    throw new Error("Bundled catalogue in " + path);
  }
}
writeFileSync(join(out, "play-build.json"), JSON.stringify({ catalog: false }));
execSync("npx cap sync android", { stdio: "inherit", env });
