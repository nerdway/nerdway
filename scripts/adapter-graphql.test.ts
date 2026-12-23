import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const adapterFiles = readdirSync(join(repoRoot, "adapters"), { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".md"))
  .map((path) => join("adapters", path));

const FENCED_BLOCK = /^```[^\n]*\n([\s\S]*?)^```/gm;
const OPERATION = /\b((?:query|mutation)\b[^({'"]*\(([^)]*)\))([^']*)/g;

function graphqlOperations(markdown: string): { signature: string; unused: string[] }[] {
  return [...markdown.matchAll(FENCED_BLOCK)].flatMap(([, block]) =>
    [...block.matchAll(OPERATION)].map(([, signature, declarations, body]) => {
      const used = new Set([...body.matchAll(/\$(\w+)/g)].map((match) => match[1]));
      const declared = [...declarations.matchAll(/\$(\w+)\s*:/g)].map((match) => match[1]);
      return { signature, unused: declared.filter((name) => !used.has(name)) };
    }),
  );
}

test("a declared variable the body never uses is reported, a used one is not", () => {
  const recipe = [
    "Prose about query($prose: Int!) { ignored }",
    "```bash",
    "gh api graphql -f query='",
    "query($url: URI!, $num: Int!) {",
    "  resource(url: $url) { items(first: $number) { id } }",
    "}' | jq --argjson num 1 '$num'",
    "```",
  ].join("\n");

  assert.deepEqual(graphqlOperations(recipe), [
    { signature: "query($url: URI!, $num: Int!)", unused: ["num"] },
  ]);
});

test("no GraphQL operation in an adapter declares a variable it does not use", () => {
  const operations = adapterFiles.flatMap((file) =>
    graphqlOperations(readFileSync(join(repoRoot, file), "utf8")).map((operation) => ({ file, ...operation })),
  );
  assert.ok(operations.length > 0, "no GraphQL operation found in adapters/**/*.md");

  assert.deepEqual(
    operations.flatMap(({ file, signature, unused }) => unused.map((name) => `${file}: ${signature} never uses $${name}`)),
    [],
  );
});
