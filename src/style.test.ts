// The checks of .github/STYLE.md that a machine can make (NORM.md, N 4.11).
//
// Comments are found through the TypeScript parser rather than a pattern, since
// a `//` inside a string, a template or a regular expression is no comment.

import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { fileURLToPath } from "url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MAX_COMMENT = 100;

/** Every file under a folder, its own subfolders included. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

const CODE = [
  ...filesUnder(join(ROOT, "src")),
  ...filesUnder(join(ROOT, "scripts")),
].filter((f) => /\.(ts|mjs|js)$/.test(f));
const CSS = [join(ROOT, "styles.css")];

/** [start, end) offsets of every comment in a script. */
function scriptComments(path: string, text: string): [number, number][] {
  const kind = path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const found = new Map<number, number>();
  const take = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) found.set(r.pos, r.end);
  };
  const visit = (node: ts.Node) => {
    take(ts.getLeadingCommentRanges(text, node.getFullStart()));
    take(ts.getTrailingCommentRanges(text, node.getEnd()));
    node.getChildren(file).forEach(visit);
  };
  visit(file);
  return [...found.entries()];
}

/** [start, end) offsets of every comment in a stylesheet. */
function cssComments(text: string): [number, number][] {
  return [...text.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
}

/** The lines a comment stands on that run past the limit, as "file:line". */
function longCommentLines(path: string, comments: (text: string) => [number, number][]): string[] {
  const text = readFileSync(path, "utf8");
  const lines = text.split("\n");
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  const lineAt = (pos: number) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const marked = new Set<number>();
  for (const [start, end] of comments(text)) {
    for (let l = lineAt(start); l <= lineAt(end - 1); l++) marked.add(l);
  }
  // A line holding an address alone is free of the limit.
  const addressOnly = /^\s*(\/\/|\/?\*)?\s*<?https?:\/\/\S+>?\s*(\*\/)?\s*$/;
  return [...marked]
    .filter((l) => lines[l].length > MAX_COMMENT && !addressOnly.test(lines[l]))
    .map((l) => `${relative(ROOT, path)}:${l + 1}`);
}

describe("comment width", () => {
  it(`keeps every comment line in the scripts to ${MAX_COMMENT} columns`, () => {
    const long = CODE.flatMap((f) => longCommentLines(f, (text) => scriptComments(f, text)));
    expect(long).toEqual([]);
  });

  it(`keeps every comment line in the stylesheet to ${MAX_COMMENT} columns`, () => {
    expect(CSS.flatMap((f) => longCommentLines(f, cssComments))).toEqual([]);
  });
});

describe("punctuation", () => {
  // STYLE.md bars the em dash, the en dash and the middle dot in any file. The
  // two files of .github that state the rules name the marks, and the copy of
  // the upstream README keeps its own words, so those three are left out.
  // Built from char codes, so this file holds none of the marks it looks for.
  const marks = String.fromCharCode(0x2013, 0x2014, 0xb7);
  const BARRED = new RegExp(`[${marks}]|\\\\u(2013|2014|00b7)`, "i");
  const PROSE = ["README.md", "CHEATSHEET.md", "CONTEXT.md", "DEVLOG.md", "AGENTS.md",
    "docs/math-font-validation.md", "vitest.config.ts", "esbuild.config.mjs", "src/changelog.json"]
    .map((f) => join(ROOT, f));

  it("uses no em dash, en dash or middle dot", () => {
    const hits: string[] = [];
    for (const path of [...CODE, ...CSS, ...PROSE]) {
      readFileSync(path, "utf8").split("\n").forEach((line, i) => {
        if (BARRED.test(line)) hits.push(`${relative(ROOT, path)}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
