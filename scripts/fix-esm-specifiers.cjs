// Post-build step for Node ESM ("type": "module").
//
// TypeScript is configured with moduleResolution: "bundler", so source files
// use extensionless relative imports (e.g. `./config`). Node ESM requires
// explicit file extensions at runtime, so rewrite every relative specifier
// in dist/**/*.js to point at the emitted .js file (or its index.js).
const fs = require("fs");
const path = require("path");

const distDir = path.join(__dirname, "..", "dist");

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile() && entry.name.endsWith(".js")) yield full;
  }
}

// Matches: from "<rel>", import "<rel>", export ... from "<rel>", import("<rel>")
const SPECIFIER_RE =
  /(\bfrom\s*|\bimport\s*\(?\s*|\bexport\s+[^"']*?\bfrom\s*)("(\.[^"]*)"|'(\.[^']*)')/g;

let changedFiles = 0;
let changedSpecifiers = 0;

for (const file of walk(distDir)) {
  const dir = path.dirname(file);
  const source = fs.readFileSync(file, "utf8");
  const rewritten = source.replace(
    SPECIFIER_RE,
    (match, prefix, quoted, dq, sq) => {
      const spec = dq ?? sq;
      const quote = quoted[0];
      // Already has an extension (e.g. .js, .json) — leave it alone.
      if (/\.[a-z0-9]+$/i.test(spec.split("/").pop())) return match;

      const target = path.resolve(dir, spec);
      let replacement = null;
      if (fs.existsSync(`${target}.js`)) {
        replacement = `${spec}.js`;
      } else if (fs.existsSync(path.join(target, "index.js"))) {
        replacement = `${spec}/index.js`;
      }
      if (!replacement) return match; // unresolved: leave for Node to report

      changedSpecifiers += 1;
      return `${prefix}${quote}${replacement}${quote}`;
    }
  );
  if (rewritten !== source) {
    fs.writeFileSync(file, rewritten);
    changedFiles += 1;
  }
}

console.log(
  `[fix-esm-specifiers] rewrote ${changedSpecifiers} specifier(s) in ${changedFiles} file(s)`
);
