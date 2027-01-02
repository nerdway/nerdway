"use strict";

var fs = require("fs");
var path = require("path");
var url = require("url");

var TARGETS = {
  "check-install": "scripts/check-install.ts",
  "migrate-platform": "hooks/migrate-platform.ts",
  "session-start": "hooks/session-start.ts",
  "require-issue": "hooks/require-issue.ts",
  "private-data": "hooks/private-data.ts",
  "merge-method": "hooks/merge-method.ts"
};

var SHOWN_HEADER = "nerdway install check (already shown to the user at session start):";
var CONTEXT_HEADER = "nerdway install check:";

function compareVersions(a, b) {
  var left = String(a).split(".").map(Number);
  var right = String(b).split(".").map(Number);
  var length = Math.max(left.length, right.length);
  for (var i = 0; i < length; i += 1) {
    var l = i < left.length ? left[i] : 0;
    var r = i < right.length ? right[i] : 0;
    if (l > r) return 1;
    if (l < r) return -1;
  }
  return 0;
}

function minimumFrom(manifestText) {
  var manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch (error) {
    return null;
  }
  if (manifest === null || typeof manifest !== "object" || !Array.isArray(manifest.clis)) return null;
  for (var i = 0; i < manifest.clis.length; i += 1) {
    var entry = manifest.clis[i];
    if (entry !== null && typeof entry === "object" && entry.id === "node") {
      return typeof entry.minVersion === "string" && /^\d+(\.\d+)*$/.test(entry.minVersion) ? entry.minVersion : null;
    }
  }
  return null;
}

function argument(args, name) {
  var at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

function nodeLine(nodeVersion, minimum) {
  return "nerdway needs Node " + minimum + " or newer, found " + nodeVersion +
    ": its hooks are off (no session context, no update check, no issue reminder, no commit gate, no private-data check, no merge check)" +
    " and its scripts will fail until Node is updated.";
}

function installCheckOutput(line, runtime) {
  if (runtime === "cursor") return JSON.stringify({ additional_context: CONTEXT_HEADER + "\n" + line });
  return JSON.stringify({
    systemMessage: line,
    hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: SHOWN_HEADER + "\n" + line }
  });
}

function decide(input) {
  if (!Object.prototype.hasOwnProperty.call(TARGETS, input.target)) {
    return { error: "nerdway hook launcher: unknown hook " + JSON.stringify(input.target) + ", expected one of " + Object.keys(TARGETS).join(", ") };
  }
  if (input.minimum === null || compareVersions(input.nodeVersion, input.minimum) >= 0) {
    return { run: TARGETS[input.target] };
  }
  var runtime = argument(input.args, "--runtime") === "cursor" ? "cursor" : "claude";
  var gate = input.target === "private-data" || input.target === "merge-method" || (input.target === "require-issue" && argument(input.args, "--event") !== "reminder");
  if (gate) {
    return { print: runtime === "cursor" ? JSON.stringify({ permission: "allow" }) : "" };
  }
  if (input.target === "check-install") {
    return { print: installCheckOutput(nodeLine(input.nodeVersion, input.minimum), runtime) };
  }
  return { print: "" };
}

function readMinimum(pluginRoot) {
  try {
    return minimumFrom(fs.readFileSync(path.join(pluginRoot, "cli-dependencies.json"), "utf8"));
  } catch (error) {
    return null;
  }
}

function main() {
  var pluginRoot = path.join(__dirname, "..");
  var target = process.argv[2];
  var args = process.argv.slice(3);
  var decision = decide({ nodeVersion: process.versions.node, minimum: readMinimum(pluginRoot), target: target, args: args });
  if (decision.error !== undefined) {
    process.stderr.write(decision.error + "\n");
    process.exitCode = 2;
    return;
  }
  if (decision.print !== undefined) {
    if (decision.print.length > 0) process.stdout.write(decision.print + "\n");
    return;
  }
  var file = fs.realpathSync(path.join(pluginRoot, decision.run));
  process.argv.splice(1, 2, file);
  import(url.pathToFileURL(file).href).catch(function (error) {
    process.stderr.write((error && error.stack ? error.stack : String(error)) + "\n");
    process.exitCode = 1;
  });
}

module.exports = { TARGETS: TARGETS, compareVersions: compareVersions, minimumFrom: minimumFrom, decide: decide };

if (require.main === module) main();
