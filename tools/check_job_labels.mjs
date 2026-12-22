import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "../frontend/apps/console/node_modules/typescript/lib/typescript.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const directories = ["frontend/apps/console", "frontend/apps/frontend-v2", "frontend/shared"];
const [revision] = process.argv.slice(2);
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const files = (revision
  ? git("ls-tree", "-r", "--name-only", "-z", revision, "--", ...directories)
  : git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...directories)
).split("\0").filter(file => /\.[cm]?[jt]sx?$/.test(file) && !/\.(test|spec)\.[cm]?[jt]sx?$/.test(file));

let violations = 0;
for (const file of files) {
  const content = revision ? git("show", `${revision}:${file}`) : readFileSync(join(root, file), "utf8");
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest);

  function visit(node) {
    if (ts.isStringLiteral(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      const matches = node.text.match(/\bJob\b/g);
      if (matches) {
        const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
        console.error(`${file}:${line + 1}: ${node.text.trim()}`);
        violations += matches.length;
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
}

console.log(`${revision ?? "working tree"}: ${violations} Job matches across ${files.length} source files`);
process.exitCode = violations > 0 ? 1 : 0;
