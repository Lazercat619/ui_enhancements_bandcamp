// `npm start`: builds dist/firefox/, runs Firefox with it (web-ext run, settings in
// web-ext-config.mjs), and builds again whenever a file in src/ changes. web-ext reloads the
// extension when dist/firefox/ changes, so an edit in src/ shows without restarting.
// After a reload, extension pages (the hub) close, and Bandcamp tabs need a reload to get
// changed content scripts. Arguments are passed on to web-ext run.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");

function build() {
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "build.mjs"), "--target", "firefox"], { cwd: ROOT, stdio: "inherit" });
  return result.status === 0;
}

if (!build()) process.exit(1);

const webExt = spawn(process.execPath, [path.join(ROOT, "node_modules", "web-ext", "bin", "web-ext.js"), "run", ...process.argv.slice(2)], { cwd: ROOT, stdio: "inherit" });
webExt.on("exit", (code) => process.exit(code ?? 0));

// An editor's save can be several changes in a row: build once they've stopped for a moment.
let timer = null;
fs.watch(SRC, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log("src/ changed: rebuilding dist/firefox/");
    if (!build()) console.log("Build failed; fix the error and save again.");
  }, 300);
});

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => webExt.kill(signal));
