import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

import { HOST_IDS, type HostId } from "./lib/host-detect.ts";
import { detectMachine } from "./lib/workstation.ts";

// verify-vault-file.ts <wiki> <path> --contains <url> [--host <id>]
// verify-vault-file.ts --content <file> <path> --contains <url>
// Exit 0: the page is in the live wiki, non-empty and contains <url>; prints
//   `verified <path> <bytes> bytes sha256:<12 hex> <YYYY-MM-DD>`.
// Exit 1: the page is missing, empty or lacks <url>.
// Exit 2: usage error or a path outside <wiki>.
// Exit 3: this session is not on a workstation, so <wiki> is not the live wiki.
// --content checks the text of <path> as it was read back through the vault
// connector and saved to <file>; the machine does not matter there.

const EXIT_NOT_VERIFIED = 1;
const EXIT_USAGE = 2;
const EXIT_NOT_LIVE = 3;

function fail(code: number, message: string): never {
  console.error(`verify-vault-file: ${message}`);
  process.exit(code);
}

function argument(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

function report(label: string, bytes: Buffer | undefined, wanted: string): never {
  if (bytes === undefined) fail(EXIT_NOT_VERIFIED, `${label} does not exist`);
  if (bytes.length === 0) fail(EXIT_NOT_VERIFIED, `${label} is empty`);
  if (!bytes.toString("utf8").includes(wanted)) fail(EXIT_NOT_VERIFIED, `${label} does not contain ${wanted}`);
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const date = new Date().toLocaleDateString("sv-SE");
  console.log(`verified ${label} ${bytes.length} bytes sha256:${digest} ${date}`);
  process.exit(0);
}

function bytesOf(file: string): Buffer | undefined {
  return existsSync(file) && statSync(file).isFile() ? readFileSync(file) : undefined;
}

const USAGE = "usage: verify-vault-file.ts <wiki> <path> --contains <url> [--host <id>] | --content <file> <path> --contains <url>";

const args = process.argv.slice(2);
const contains = argument(args, "--contains");
const hostArg = argument(args, "--host");
const contentArg = argument(args, "--content");
const valued = new Set(["--contains", "--host", "--content"]);
const positional = args.filter((arg, index) => !valued.has(arg) && !valued.has(args[index - 1] ?? ""));

if (contains === undefined || contains.trim() === "") fail(EXIT_USAGE, USAGE);

if (args.includes("--content")) {
  const [page] = positional;
  if (contentArg === undefined || page === undefined || positional.length !== 1) fail(EXIT_USAGE, USAGE);
  const label = page.split(sep).join("/");
  if (isAbsolute(page) || label.split("/").includes("..")) fail(EXIT_USAGE, `${page} is not a path inside the wiki`);
  report(label, bytesOf(resolve(contentArg)), contains);
}

const [wikiArg, pathArg] = positional;
if (wikiArg === undefined || pathArg === undefined) fail(EXIT_USAGE, USAGE);
if (hostArg !== undefined && !(HOST_IDS as readonly string[]).includes(hostArg)) fail(EXIT_USAGE, `unknown host "${hostArg}"`);

const wiki = resolve(wikiArg);
const file = isAbsolute(pathArg) ? resolve(pathArg) : resolve(wiki, pathArg);
const shown = relative(wiki, file);
if (shown === "" || shown.startsWith("..") || isAbsolute(shown)) fail(EXIT_USAGE, `${pathArg} is outside ${wiki}`);

const machine = detectMachine({ env: process.env, host: hostArg as HostId | undefined });
if (machine.kind !== "workstation") {
  fail(EXIT_NOT_LIVE, `${wiki} is not the live wiki: this session runs on a remote machine (${machine.reason})`);
}
if (!existsSync(wiki) || !statSync(wiki).isDirectory()) fail(EXIT_NOT_LIVE, `${wiki} is not the live wiki: the directory does not exist`);

report(shown.split(sep).join("/"), bytesOf(file), contains);
