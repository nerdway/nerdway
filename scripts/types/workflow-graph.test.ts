import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extractInlineSchemas, sectionBody, tableRows, validateContract, type GraphContract } from "./workflow-graph.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const realContract = JSON.parse(readFileSync(join(repoRoot, "workflow-graph.json"), "utf8")) as GraphContract;

const operationIds = (axis: string) => (realContract.adapters?.[axis]?.operations ?? []).map((operation) => operation.id);

const skillDirs = ["issue-writer", "issue-workflow", "issue-close"];

const failure = { retries: 0, fallback: "report and stop", killsRun: true, reporting: "tracker-comment" };

function schemaBody(overrides: Record<string, unknown> = {}) {
  return {
    type: "object",
    title: "Implementation plan",
    properties: {
      objective: { type: "string", title: "Objective", description: "what we solve and for whom" },
    },
    required: ["objective"],
    ...overrides,
  };
}

function entryNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "write",
    skill: "issue-writer",
    runtime: "conversational",
    phase: "write",
    entry: true,
    in: [],
    out: ["IssueSpec"],
    dependsOn: [],
    failure,
    budget: { maxWidth: 1 },
    gates: [],
    ...overrides,
  };
}

function planNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "plan",
    skill: "issue-workflow",
    runtime: "conversational",
    phase: "plan",
    in: ["IssueSpec"],
    out: ["ImplementationPlan"],
    dependsOn: ["write"],
    failure,
    budget: { maxWidth: 1 },
    gates: [],
    ...overrides,
  };
}

function contract(nodes: unknown[] = [entryNode(), planNode()], overrides: Record<string, unknown> = {}) {
  return {
    schemas: [
      { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ title: "Issue spec" }) },
      { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
    ],
    nodes,
    ...overrides,
  };
}

test("accepts a minimal valid contract", () => {
  assert.deepEqual(validateContract(contract(), skillDirs), []);
});

test("rejects a non-object payload", () => {
  assert.equal(validateContract(null, skillDirs).length, 1);
});

test("rule 1: rejects a node whose skill has no directory under skills/", () => {
  const errors = validateContract(contract([entryNode(), planNode({ skill: "ghost-skill" })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ghost-skill/);
});

test("rule 2: rejects a dependsOn naming no existing node id", () => {
  const errors = validateContract(contract([entryNode(), planNode({ dependsOn: ["ghost-node"] })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ghost-node/);
});

test("rule 3: rejects an edge whose ends share no schema", () => {
  const errors = validateContract(contract([entryNode(), planNode({ in: ["ImplementationPlan"] })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /write -> plan/);
});

test("rule 3: rejects a schema name absent from the registry", () => {
  const errors = validateContract(contract([entryNode(), planNode({ out: ["GhostSchema"] })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /GhostSchema/);
});

test("rule 3: rejects a node consumed downstream but declaring no output", () => {
  const errors = validateContract(contract([entryNode({ out: [] }), planNode()]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /write -> plan/);
});

test("rule 4: rejects a node with no dependsOn that is not marked as the axis entry", () => {
  const errors = validateContract(contract([entryNode({ entry: undefined }), planNode()]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /orphan/i);
});

test("rule 5: rejects a cycle", () => {
  const looping = entryNode({ entry: undefined, dependsOn: ["plan"], in: ["ImplementationPlan"] });
  const errors = validateContract(contract([looping, planNode()]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /cycle/i);
});

test("rule 6: rejects an irreversible node with no gate", () => {
  const errors = validateContract(contract([entryNode(), planNode({ irreversible: true })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /irreversible/i);
});

test("rule 7: rejects a node with no failure policy", () => {
  const errors = validateContract(contract([entryNode(), planNode({ failure: undefined })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /failure/i);
});

test("rule 7: rejects a failure policy missing killsRun", () => {
  const errors = validateContract(
    contract([entryNode(), planNode({ failure: { retries: 0, fallback: "stop", reporting: "tracker-comment" } })]),
    skillDirs,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /killsRun/);
});

test("rejects a duplicate node id", () => {
  const errors = validateContract(contract([entryNode(), planNode(), planNode()]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /duplicate/i);
});

const decisionGate = { kind: "decision", mechanism: "tracker-status", description: "human moves the issue to In Progress" };

test("rule 8: rejects a decision gate inside a workflow node", () => {
  const errors = validateContract(contract([entryNode(), planNode({ runtime: "workflow", gates: [decisionGate] })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /decision gate/i);
});

test("rule 8: accepts a decision gate on a conversational node", () => {
  assert.deepEqual(validateContract(contract([entryNode(), planNode({ gates: [decisionGate] })]), skillDirs), []);
});

test("rule 9: rejects a maxWidth above the runtime cap of 16", () => {
  const errors = validateContract(contract([entryNode(), planNode({ budget: { maxWidth: 17 } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /maxWidth/);
});

test("rule 9: rejects a maxWidth below one", () => {
  const errors = validateContract(contract([entryNode(), planNode({ budget: { maxWidth: 0 } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /maxWidth/);
});

test("rule 10: rejects a workflow script inlining a schema the contract does not declare", () => {
  const inlined = [{ script: "workflows/plan-fanout.js", schema: "GhostSchema" }];
  const errors = validateContract(contract(), skillDirs, inlined);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plan-fanout\.js/);
  assert.match(errors[0], /GhostSchema/);
});

test("rule 10: accepts a workflow script inlining a declared schema", () => {
  const inlined = [{ script: "workflows/plan-fanout.js", schema: "ImplementationPlan", body: schemaBody() }];
  assert.deepEqual(validateContract(contract(), skillDirs, inlined), []);
});

const fanoutScript = "workflows/plan-fanout.js";

function boundNode(overrides: Record<string, unknown> = {}) {
  return planNode({ runtime: "workflow", script: fanoutScript, ...overrides });
}

function inlinedPlan(overrides: Record<string, unknown> = {}) {
  return { script: fanoutScript, schema: "ImplementationPlan", body: schemaBody(), ...overrides };
}

test("rule 17: accepts a bound node whose out schemas are inlined in its script", () => {
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [inlinedPlan()], [fanoutScript]);
  assert.deepEqual(errors, []);
});

test("rule 17: rejects a script binding on a node that is not a workflow", () => {
  const errors = validateContract(contract([entryNode(), planNode({ script: fanoutScript })]), skillDirs, [inlinedPlan()], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /script/);
  assert.match(errors[0], /workflow/);
});

test("rule 17: rejects a binding whose script file does not exist", () => {
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [inlinedPlan()], []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plan-fanout\.js/);
});

test("rule 17: rejects a bound node whose out schema is never inlined in its script", () => {
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ImplementationPlan/);
  assert.match(errors[0], /plan-fanout\.js/);
});

test("rule 17: an inline in a different script does not satisfy the binding", () => {
  const elsewhere = inlinedPlan({ script: "workflows/other.js" });
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [elsewhere], [fanoutScript, "workflows/other.js"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ImplementationPlan/);
});

test("rule 17: does not require the node's in schemas to be inlined", () => {
  // boundNode consumes IssueSpec, which is nowhere inlined — inputs arrive via args.
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [inlinedPlan()], [fanoutScript]);
  assert.deepEqual(errors, []);
});

test("rule 17: a workflow node without a binding stays legal — its island is not built yet", () => {
  const errors = validateContract(contract([entryNode(), planNode({ runtime: "workflow" })]), skillDirs);
  assert.deepEqual(errors, []);
});

test("rule 17: rejects a script binding that is not a string", () => {
  const errors = validateContract(contract([entryNode(), boundNode({ script: 42 })]), skillDirs, [inlinedPlan()], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /script/);
});

test("rule 18: rejects an inline body that drifted from the registry body", () => {
  const drifted = inlinedPlan({ body: schemaBody({ title: "Something else" }) });
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [drifted], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ImplementationPlan/);
  assert.match(errors[0], /verbatim/);
});

test("rule 18: rejects an inline body missing a nested property of the registry body", () => {
  const body = schemaBody({ properties: { objective: { type: "string", title: "Objective" } } });
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [inlinedPlan({ body })], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ImplementationPlan/);
});

test("rule 18: rejects an inline literal that is not strict JSON", () => {
  const unparsable = inlinedPlan({ body: undefined });
  const errors = validateContract(contract([entryNode(), boundNode()]), skillDirs, [unparsable], [fanoutScript]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /JSON/);
});

test("rule 18: holds for an inline of a declared schema even without a node binding", () => {
  const drifted = inlinedPlan({ body: schemaBody({ title: "Something else" }) });
  const errors = validateContract(contract(), skillDirs, [drifted]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ImplementationPlan/);
});

test("extractInlineSchemas: extracts the name and parsed body of a strict-JSON literal", () => {
  const source = `const SCHEMA_PlanContext = {\n  "type": "object",\n  "title": "Plan context"\n}\nrest of the script`;
  const uses = extractInlineSchemas(fanoutScript, source);
  assert.deepEqual(uses, [
    { script: fanoutScript, schema: "PlanContext", body: { type: "object", title: "Plan context" } },
  ]);
});

test("extractInlineSchemas: a literal that is not strict JSON yields an undefined body", () => {
  const source = `const SCHEMA_PlanContext = { type: 'object' }`;
  const uses = extractInlineSchemas(fanoutScript, source);
  assert.equal(uses.length, 1);
  assert.equal(uses[0].body, undefined);
});

test("extractInlineSchemas: braces inside string values do not break the balanced scan", () => {
  const source = `const SCHEMA_PlanContext = { "description": "a { brace } and \\" quote" }`;
  const uses = extractInlineSchemas(fanoutScript, source);
  assert.deepEqual(uses[0].body, { description: 'a { brace } and " quote' });
});

test("extractInlineSchemas: finds every SCHEMA_ constant in one file", () => {
  const source = `const SCHEMA_PlanContext = { "type": "object" }\nconst other = 1\nconst SCHEMA_ProjectContext = { "type": "object" }`;
  const uses = extractInlineSchemas(fanoutScript, source).map((use) => use.schema);
  assert.deepEqual(uses, ["PlanContext", "ProjectContext"]);
});

test("extractInlineSchemas: an unterminated literal yields an undefined body", () => {
  const source = `const SCHEMA_PlanContext = { "type": "object", "title": "Plan context"`;
  const uses = extractInlineSchemas(fanoutScript, source);
  assert.equal(uses.length, 1);
  assert.equal(uses[0].body, undefined);
});

test("rule 18: a reordered required array is not a verbatim copy", () => {
  const twoProps = schemaBody({
    properties: {
      objective: { type: "string", title: "Objective", description: "what we solve" },
      scope: { type: "string", title: "Scope", description: "what is in and out" },
    },
    required: ["objective", "scope"],
  });
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ title: "Issue spec" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: twoProps },
  ];
  const reordered = { ...twoProps, required: ["scope", "objective"] };
  const inlined = [{ script: fanoutScript, schema: "ImplementationPlan", body: reordered }];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs, inlined);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /verbatim/);
});

test("extractInlineSchemas: a name not followed by an object literal yields an undefined body", () => {
  const source = `const SCHEMA_PlanContext = buildSchema()`;
  const uses = extractInlineSchemas(fanoutScript, source);
  assert.equal(uses.length, 1);
  assert.equal(uses[0].body, undefined);
});

test("rejects an unknown gate kind", () => {
  const gates = [{ kind: "ask", mechanism: "chat", description: "asks the user mid-run" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ask/);
});

test("rejects a duplicate schema id in the registry", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ title: "Issue spec" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
    { id: "IssueSpec", description: "declared twice", schema: schemaBody({ title: "Issue spec" }) },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /IssueSpec/);
});

test("rejects a node that is not an object instead of throwing", () => {
  const errors = validateContract(contract([entryNode(), null]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /must be an object/);
});

test("rejects a node id that is not a string", () => {
  const errors = validateContract(contract([entryNode(), planNode({ id: 123 })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /string id/);
});

test("rejects an out that is not an array of schema names", () => {
  const errors = validateContract(contract([entryNode(), planNode({ out: "ImplementationPlan" })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /out must be an array/);
});

test("rejects a dependsOn that is not an array without also calling the node orphaned", () => {
  const errors = validateContract(contract([entryNode(), planNode({ dependsOn: "write" })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /dependsOn must be an array/);
});

test("rule 11: rejects a registry entry carrying no schema body", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed" },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /IssueSpec/);
});

test("rule 11: rejects a schema body that is not an object schema", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ type: "string" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /IssueSpec/);
});

test("rule 11: rejects a schema body with no title for the renderer to head the section with", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ title: "" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /title/);
});

test("rule 12: rejects a schema body whose properties are empty", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties: {}, required: [] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /properties/);
});

test("rule 12: rejects properties that are an array instead of an object", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties: ["objective"], required: [] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /properties/);
});

test("rule 13: rejects a required entry that names no declared property", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ required: ["objective", "ghost"] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ghost/);
});

test("rule 13: rejects a required that is not an array of property names", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ required: "objective" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /required/);
});

test("rule 14: rejects a property with no title", () => {
  const properties = { objective: { type: "string", description: "what we solve" } };
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /objective/);
});

test("rule 14: rejects a property with no description for the template hint", () => {
  const properties = { objective: { type: "string", title: "Objective" } };
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /description/);
});

test("rule 14: reaches properties nested in items and $defs", () => {
  const nested = schemaBody({
    properties: {
      findings: {
        type: "array",
        title: "Findings",
        description: "one row per finding",
        items: { $ref: "#/$defs/Finding" },
      },
    },
    required: ["findings"],
    $defs: {
      Finding: {
        type: "object",
        title: "Finding",
        description: "a single finding",
        properties: { file: { type: "string", title: "File" } },
        required: ["file"],
      },
    },
  });
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: nested },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /file/);
});

function findingsBody(overrides: Record<string, unknown> = {}) {
  return schemaBody({
    title: "Review findings",
    properties: {
      findings: {
        type: "array",
        title: "Findings",
        description: "one row per finding",
        items: { $ref: "#/$defs/Finding" },
      },
    },
    required: ["findings"],
    $defs: {
      Finding: {
        type: "object",
        title: "Finding",
        description: "a single finding",
        properties: { file: { type: "string", title: "File", description: "path of the file" } },
        required: ["file"],
      },
    },
    ...overrides,
  });
}

test("rule 15: accepts a $ref into the document's own $defs", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: findingsBody() },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  assert.deepEqual(validateContract(contract(undefined, { schemas }), skillDirs), []);
});

test("rule 15: rejects a $ref reaching outside the document", () => {
  const properties = {
    findings: {
      type: "array",
      title: "Findings",
      description: "one row per finding",
      items: { $ref: "ImplementationPlan" },
    },
  };
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: findingsBody({ properties }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\$ref/);
});

test("rule 15: rejects a $ref naming a $defs entry the document does not define", () => {
  const properties = {
    findings: {
      type: "array",
      title: "Findings",
      description: "one row per finding",
      items: { $ref: "#/$defs/Ghost" },
    },
  };
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: findingsBody({ properties }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Ghost/);
});

test("rejects a schema registry entry with no description", () => {
  const schemas = [
    { id: "IssueSpec", schema: schemaBody({ title: "Issue spec" }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /IssueSpec/);
});

test("rejects a gate that names no mechanism", () => {
  const gates = [{ kind: "deny", rule: "no-repo-change-before-in-progress", description: "no repo write before the plan is accepted" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })], { frozenRules: [frozenRule] }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /mechanism/);
});

test("rejects a second node marked as the axis entry", () => {
  const errors = validateContract(contract([entryNode(), planNode({ entry: true })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /entry/i);
});

test("reports every problem rather than stopping at the first", () => {
  const broken = planNode({ skill: "ghost-skill", budget: { maxWidth: 99 } });
  assert.equal(validateContract(contract([entryNode(), broken]), skillDirs).length, 2);
});

test("rejects an unknown runtime", () => {
  const errors = validateContract(contract([entryNode(), planNode({ runtime: "island" })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /island/);
});

test("rule 13: reaches the required lists nested in items and $defs", () => {
  const nested = findingsBody({
    properties: {
      findings: {
        type: "array",
        title: "Findings",
        description: "one row per finding",
        items: {
          type: "object",
          title: "Finding",
          description: "a single finding",
          properties: { file: { type: "string", title: "File", description: "path of the file" } },
          required: ["ghostInItems"],
        },
      },
    },
    $defs: {
      Finding: {
        type: "object",
        title: "Finding",
        description: "a single finding",
        properties: { file: { type: "string", title: "File", description: "path of the file" } },
        required: ["ghostInDefs"],
      },
    },
  });
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: nested },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((error) => error.includes("ghostInItems")));
  assert.ok(errors.some((error) => error.includes("ghostInDefs")));
});

test("rule 13: a required entry inherited from the prototype chain is not a declared property", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ required: ["toString"] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /toString/);
});

test("rejects a $defs entry that is not a schema object", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: findingsBody({ $defs: { Finding: "not a schema" } }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Finding/);
});

test("rejects a $defs that is not an object of definitions", () => {
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: findingsBody({ $defs: ["Finding"] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.ok(errors.some((error) => /\$defs/.test(error)), JSON.stringify(errors));
});

test("rule 16: rejects an x-render mode the renderer does not know", () => {
  const properties = {
    criteria: {
      type: "array",
      title: "Acceptance criteria",
      description: "each item independently verifiable",
      "x-render": "checkist",
      items: { type: "string" },
    },
  };
  const schemas = [
    { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties, required: [] }) },
    { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
  ];
  const errors = validateContract(contract(undefined, { schemas }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /checkist/);
});

const frozenRule = { id: "no-repo-change-before-in-progress", rule: "No repo change before the issue is In Progress." };

const denyGate = {
  kind: "deny",
  mechanism: "settings-deny",
  rule: "no-repo-change-before-in-progress",
  description: "hard deny, never a question to the user",
};

test("rule 19: rejects a decision gate with a mechanism from the deny vocabulary", () => {
  const gates = [{ ...decisionGate, mechanism: "settings-deny" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /settings-deny/);
});

test("rule 19: rejects a deny gate with a mechanism from the decision vocabulary", () => {
  const gates = [{ ...denyGate, mechanism: "tracker-status" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })], { frozenRules: [frozenRule] }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /tracker-status/);
});

test("rule 19: accepts every mechanism paired with its own kind", () => {
  for (const mechanism of ["tracker-status", "chat-approval"]) {
    const gates = [{ ...decisionGate, mechanism }];
    assert.deepEqual(validateContract(contract([entryNode(), planNode({ gates })]), skillDirs), []);
  }
  for (const mechanism of ["pretooluse-hook", "settings-deny"]) {
    const gates = [{ ...denyGate, mechanism }];
    assert.deepEqual(validateContract(contract([entryNode(), planNode({ gates })], { frozenRules: [frozenRule] }), skillDirs), []);
  }
});

test("rule 20: rejects a gate rule naming no frozenRules entry", () => {
  const gates = [{ ...denyGate, rule: "ghost-rule" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })], { frozenRules: [frozenRule] }), skillDirs);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((error) => error.includes("ghost-rule")));
  assert.ok(errors.some((error) => error.includes("no-repo-change-before-in-progress")));
});

test("rule 20: a decision gate may reference a frozen rule", () => {
  const gates = [{ ...decisionGate, rule: "no-repo-change-before-in-progress" }];
  assert.deepEqual(validateContract(contract([entryNode(), planNode({ gates })], { frozenRules: [frozenRule] }), skillDirs), []);
});

test("rule 21: rejects a deny gate with no rule reference", () => {
  const gates = [{ kind: "deny", mechanism: "settings-deny", description: "a deny with nothing to enforce" }];
  const errors = validateContract(contract([entryNode(), planNode({ gates })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /deny/);
  assert.match(errors[0], /rule/);
});

test("rule 22: rejects a frozen rule no gate points to", () => {
  const errors = validateContract(contract(undefined, { frozenRules: [frozenRule] }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no-repo-change-before-in-progress/);
});

test("rejects a duplicate frozen rule id in the registry", () => {
  const errors = validateContract(
    contract([entryNode(), planNode({ gates: [denyGate] })], { frozenRules: [frozenRule, frozenRule] }),
    skillDirs,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /duplicate/i);
});

test("rejects a frozen rule with empty rule text", () => {
  const errors = validateContract(
    contract([entryNode(), planNode({ gates: [denyGate] })], { frozenRules: [{ ...frozenRule, rule: "" }] }),
    skillDirs,
  );
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no-repo-change-before-in-progress/);
});

test("rejects a frozenRules that is not an array", () => {
  const errors = validateContract(contract(undefined, { frozenRules: "no-repo-change" }), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /frozenRules/);
});

test("rule 7: rejects an empty fallback", () => {
  const errors = validateContract(contract([entryNode(), planNode({ failure: { ...failure, fallback: "" } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fallback/);
});

test("rule 7: rejects an empty reporting", () => {
  const errors = validateContract(contract([entryNode(), planNode({ failure: { ...failure, reporting: "" } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /reporting/);
});

test("rule 7: rejects a negative retries", () => {
  const errors = validateContract(contract([entryNode(), planNode({ failure: { ...failure, retries: -1 } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /retries/);
});

test("rule 7: rejects a fractional retries", () => {
  const errors = validateContract(contract([entryNode(), planNode({ failure: { ...failure, retries: 1.5 } })]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /retries/);
});

test("rule 16: accepts the modes the renderer implements", () => {
  for (const mode of ["checklist", "numbered"]) {
    const properties = {
      criteria: {
        type: "array",
        title: "Acceptance criteria",
        description: "each item independently verifiable",
        "x-render": mode,
        items: { type: "string" },
      },
    };
    const schemas = [
      { id: "IssueSpec", description: "the issue as filed", schema: schemaBody({ properties, required: [] }) },
      { id: "ImplementationPlan", description: "the plan posted to Linear", schema: schemaBody() },
    ];
    assert.deepEqual(validateContract(contract(undefined, { schemas }), skillDirs), []);
  }
});

const exemption = { node: "write", scope: "the platform section of CLAUDE.md", reason: "configuration, not issue work" };

function exemptedContract(exemptions: unknown) {
  return contract([entryNode(), planNode({ gates: [denyGate] })], { frozenRules: [{ ...frozenRule, exemptions }] });
}

test("rule 23: accepts an exemption naming an existing node with scope and reason", () => {
  assert.deepEqual(validateContract(exemptedContract([exemption]), skillDirs), []);
});

test("rule 23: rejects exemptions that are not an array", () => {
  const errors = validateContract(exemptedContract(exemption), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /exemptions/);
});

test("rule 23: rejects an exemption naming no node", () => {
  const errors = validateContract(exemptedContract([{ ...exemption, node: "ghost-node" }]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /ghost-node/);
});

test("rule 23: rejects an exemption with an empty scope", () => {
  const errors = validateContract(exemptedContract([{ ...exemption, scope: "" }]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /scope/);
});

test("rule 23: rejects an exemption with no reason", () => {
  const errors = validateContract(exemptedContract([{ node: "write", scope: "CLAUDE.md" }]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /reason/);
});

test("rule 23: rejects an exemption that is not an object instead of throwing", () => {
  const errors = validateContract(exemptedContract(["write"]), skillDirs);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /exemption/);
});

const platformSchema = {
  id: "PlatformConfig",
  description: "which tracker the project uses",
  schema: schemaBody({
    title: "Platform config",
    properties: {
      tracker: { type: "string", title: "Tracker", description: "where issues live", enum: ["linear", "github"] },
    },
    required: ["tracker"],
  }),
};

function operation(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    summary: `what ${id} does`,
    inputs: { issue: { type: "string", description: "issue identifier" } },
    output: null,
    effect: "read",
    optional: false,
    ...overrides,
  };
}

const trackersAxis = {
  config: "PlatformConfig.tracker",
  sections: ["CLI", "Operations"],
  operations: [operation("issue.read"), operation("issue.set-status", { effect: "write" })],
};

function adapterSource(rows: string[] = ["issue.read", "issue.set-status"], sections: string[] = ["CLI", "Operations"]) {
  return sections
    .map((section) =>
      section === "Operations"
        ? ["## Operations", "", "| Operation | Command |", "|---|---|", ...rows.map((row) => `| \`${row}\` | run it |`)].join("\n")
        : `## ${section}\n\nprose`,
    )
    .join("\n\n");
}

function adapterContract(adapters: unknown = { trackers: trackersAxis }) {
  return contract(undefined, {
    schemas: [...contract().schemas, platformSchema],
    adapters,
  });
}

function adapterFile(overrides: Record<string, unknown> = {}) {
  return { axis: "trackers", name: "linear", source: adapterSource(), ...overrides };
}

function validateAdapters(adapters: unknown, files: unknown[]) {
  return validateContract(adapterContract(adapters), skillDirs, [], [], files as never);
}

test("rule 24: accepts an adapter carrying every section and operation of its axis", () => {
  assert.deepEqual(validateAdapters({ trackers: trackersAxis }, [adapterFile()]), []);
});

test("rule 24: accepts an axis enum value that has no adapter file yet", () => {
  assert.deepEqual(validateAdapters({ trackers: trackersAxis }, []), []);
});

test("rule 24: rejects an adapters block that is not an object", () => {
  const errors = validateAdapters(["trackers"], []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /adapters/);
});

test("rule 24: rejects an axis whose config names no enum property of a registry schema", () => {
  const errors = validateAdapters({ trackers: { ...trackersAxis, config: "PlatformConfig.ghost" } }, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /PlatformConfig\.ghost/);
});

test("rule 24: rejects an axis that does not require an Operations section", () => {
  const errors = validateAdapters({ trackers: { ...trackersAxis, sections: ["CLI"] } }, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Operations/);
});

test("rule 24: rejects an axis declaring a duplicate operation id", () => {
  const errors = validateAdapters({ trackers: { ...trackersAxis, operations: [operation("issue.read"), operation("issue.read")] } }, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.read/);
});

test("rule 24: rejects an axis with no operations", () => {
  const errors = validateAdapters({ trackers: { ...trackersAxis, operations: [] } }, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /operations/);
});

test("rule 24: rejects an adapter file in a directory no axis declares", () => {
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ axis: "boards" })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /boards/);
});

test("rule 24: rejects an adapter file named outside the axis enum", () => {
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ name: "basecamp" })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /basecamp/);
});

test("rule 24: rejects an adapter missing a required section", () => {
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source: adapterSource(undefined, ["Operations"]) })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /CLI/);
});

test("rule 24: a section heading counts only at the start of a line", () => {
  const source = `Mentions ## CLI in prose.\n\n${adapterSource(undefined, ["Operations"])}`;
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /CLI/);
});

test("rule 24: rejects an adapter missing an operation of its axis", () => {
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source: adapterSource(["issue.read"]) })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.set-status/);
});

test("rule 24: rejects an adapter listing an operation twice", () => {
  const source = adapterSource(["issue.read", "issue.set-status", "issue.read"]);
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.read/);
});

test("rule 24: rejects an adapter listing an operation its axis does not declare", () => {
  const source = adapterSource(["issue.read", "issue.set-status", "issue.delete"]);
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.delete/);
});

test("rule 24: reads operation ids only from the Operations section", () => {
  const source = `${adapterSource(["issue.read"])}\n\n## Notes\n\n| Operation | Command |\n|---|---|\n| issue.set-status | elsewhere |`;
  const errors = validateAdapters({ trackers: trackersAxis }, [adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.set-status/);
});

function signatureErrors(overrides: Record<string, unknown>) {
  const read = { ...operation("issue.read"), ...overrides };
  return validateAdapters({ trackers: { ...trackersAxis, operations: [read, operation("issue.set-status")] } }, []);
}

function withoutField(field: string) {
  return signatureErrors({ [field]: undefined });
}

test("rule 28: accepts an operation with typed inputs, a schema output and an optional input", () => {
  assert.deepEqual(
    signatureErrors({
      inputs: { issue: { type: "string", description: "issue identifier" }, spec: { schema: "IssueSpec", description: "the spec", optional: true } },
      output: { schema: "PlatformConfig", description: "the platform" },
    }),
    [],
  );
});

test("rule 28: accepts an operation that takes nothing and returns nothing", () => {
  assert.deepEqual(signatureErrors({ inputs: {}, output: null }), []);
});

test("rule 28: rejects an operation declared as a bare name", () => {
  const errors = validateAdapters({ trackers: { ...trackersAxis, operations: ["issue.read"] } }, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /adapters\.trackers: .*object with a string id/);
});

for (const field of ["summary", "inputs", "output", "effect", "optional"]) {
  test(`rule 28: rejects an operation without ${field}`, () => {
    const errors = withoutField(field);
    assert.equal(errors.length, 1);
    assert.match(errors[0], new RegExp(`adapters\\.trackers: operation issue\\.read .*${field}`));
  });
}

test("rule 28: rejects an effect other than read and write", () => {
  const errors = signatureErrors({ effect: "both" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.read.*effect.*read.*write/);
});

for (const [name, value, expected] of [
  ["no type and no schema", { description: "issue identifier" }, /input issue.*type.*schema/],
  ["both a type and a schema", { type: "object", schema: "IssueSpec", description: "the spec" }, /input issue.*type.*schema/],
  ["a type JSON Schema does not know", { type: "text", description: "issue identifier" }, /input issue.*text/],
  ["a schema the registry does not hold", { schema: "Ghost", description: "the ghost" }, /input issue.*Ghost/],
  ["no description", { type: "string" }, /input issue.*description/],
  ["a non-boolean optional", { type: "string", description: "issue identifier", optional: "yes" }, /input issue.*optional/],
  ["a bare string", "string", /input issue.*object/],
] as const) {
  test(`rule 28: rejects an input with ${name}`, () => {
    const errors = signatureErrors({ inputs: { issue: value } });
    assert.equal(errors.length, 1);
    assert.match(errors[0], expected);
  });
}

test("rule 28: holds the output to the same value shape", () => {
  const errors = signatureErrors({ output: { type: "string" } });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /issue\.read.*output.*description/);
});

function commandErrors(cell: string | undefined, optional: boolean) {
  const operations = [operation("issue.read"), operation("issue.relate", { optional })];
  const row = cell === undefined ? "| `issue.relate` |" : `| \`issue.relate\` | ${cell} | a note |`;
  const source = `${adapterSource(["issue.read"])}\n${row}`;
  return validateAdapters({ trackers: { ...trackersAxis, operations } }, [adapterFile({ source })]);
}

test("rule 29: accepts an unsupported row for an optional operation, bare or as code", () => {
  assert.deepEqual(commandErrors("—", true), []);
  assert.deepEqual(commandErrors("`—`", true), []);
});

test("rule 29: rejects an unsupported row for an operation every adapter must offer, bare or as code", () => {
  for (const cell of ["—", "`—`"]) {
    const errors = commandErrors(cell, false);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /adapters\/trackers\/linear\.md: operation issue\.relate is —.*not optional/);
  }
});

test("rule 29: rejects an empty or missing command cell, whether the operation is optional or not", () => {
  for (const cell of ["", undefined]) {
    for (const [optional, expected] of [[true, /issue\.relate needs a command, or —/], [false, /issue\.relate needs a command$/]] as const) {
      const errors = commandErrors(cell, optional);
      assert.equal(errors.length, 1);
      assert.match(errors[0], expected);
    }
  }
});

test("the real contract lets an adapter leave only these operations unsupported", () => {
  const optional = Object.fromEntries(
    Object.entries(realContract.adapters ?? {}).map(([axis, spec]) => [axis, spec.operations.filter((entry) => entry.optional).map((entry) => entry.id)]),
  );
  assert.deepEqual(optional, {
    trackers: ["team.list", "team.check", "project.list", "project.create", "status.list", "label.list", "label.create", "board.rights", "status.create"],
    vcs: ["repo.view", "repo.create", "pr.diff"],
    vault: ["graph.links", "graph.backlinks", "graph.hop1"],
    hosts: ["workstation.exec", "subagents.run"],
  });
});

function nodeAdaptersErrors(adapters: unknown) {
  const nodes = [entryNode(), planNode({ adapters })];
  return validateContract(contract(nodes, { schemas: adapterContract().schemas, adapters: { trackers: trackersAxis } }), skillDirs);
}

test("rule 26: accepts a node naming an axis the adapters block declares", () => {
  assert.deepEqual(nodeAdaptersErrors(["trackers"]), []);
});

test("rule 26: rejects a node naming an axis the adapters block does not declare", () => {
  const errors = nodeAdaptersErrors(["boards"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plan: adapters names boards/);
});

test("rule 26: rejects a node whose adapters is a bare string instead of an array", () => {
  const errors = nodeAdaptersErrors("trackers");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plan: adapters must be a non-empty array/);
});

test("rule 26: rejects a node whose adapters is an empty array", () => {
  const errors = nodeAdaptersErrors([]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /plan: adapters must be a non-empty array/);
});

test("rule 24: the real contract rejects a tracker adapter that does not say who may write", () => {
  const trackers = realContract.adapters!.trackers;
  const source = readFileSync(join(repoRoot, "adapters", "trackers", "linear.md"), "utf8");
  const errorsWith = (text: string) => validateAdapters({ trackers }, [adapterFile({ source: text })]).filter((error) => /section/.test(error));
  assert.deepEqual(errorsWith(source), []);
  const errors = errorsWith(source.replace("## Author check", "## Authors"));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /missing required section ## Author check/);
});

test("rule 26: the real contract declares the vault axis and the three vault nodes name it", () => {
  const vaultNodes = realContract.nodes.filter((node) => node.adapters?.includes("vault")).map((node) => node.id).sort();
  assert.deepEqual(vaultNodes, ["personal-docs", "wiki-recall", "wiki-write"]);
  const vault = realContract.adapters?.vault;
  assert.equal(vault?.config, "EntityPageUpdate.tier");
  assert.deepEqual(vault?.sections, ["Tier", "Paths", "Operations", "Limits"]);
  assert.equal(vault?.operations.length, 13);
});

test("rule 26: the real contract declares the hosts axis and the nodes that reach a workstation name it", () => {
  const hostNodes = realContract.nodes.filter((node) => node.adapters?.includes("hosts")).map((node) => node.id);
  assert.deepEqual(hostNodes, ["plan-draft", "dispatch", "personal-docs", "wiki-write", "nerd-orchestrate", "nerd-autopilot"]);
  const hosts = realContract.adapters?.hosts;
  assert.equal(hosts?.config, "Host.id");
  assert.deepEqual(hosts?.sections, ["Detection", "Operations"]);
  assert.deepEqual(operationIds("hosts"), ["host.detect", "post-plan.after-plan", "workstation.exec", "user.ask", "subagents.run", "executor.choose"]);
  assert.ok(!realContract.nodes.some((node) => node.id === "auto-issue-mode" && node.adapters?.includes("hosts")));
  const host = realContract.schemas.find((entry) => entry.id === "Host");
  assert.ok(host);
  assert.deepEqual(host.schema.properties?.id?.enum, ["grok-bot", "hermes", "claude-code", "cursor"]);
});

test("nerd-orchestrate is a conversational orchestrate node with width 2 and no parallel host operation", () => {
  const node = realContract.nodes.find((entry) => entry.id === "nerd-orchestrate");
  assert.ok(node);
  assert.equal(node.skill, "nerd-orchestrate");
  assert.equal(node.runtime, "conversational");
  assert.equal(node.phase, "orchestrate");
  assert.equal(node.irreversible, undefined);
  assert.equal(node.budget.maxWidth, 2);
  assert.deepEqual(node.adapters, ["hosts"]);
  assert.deepEqual(node.dependsOn, ["platform-determine"]);
  assert.equal(node.gates.length, 2);
  assert.ok(node.gates.every((gate) => gate.kind === "decision" && gate.mechanism === "chat-approval"));
  assert.ok(!operationIds("hosts").includes("orchestrate.parallel"));
});

test("nerd-autopilot is an irreversible orchestrate node of width 1 that the user approves by starting it", () => {
  const node = realContract.nodes.find((entry) => entry.id === "nerd-autopilot");
  assert.ok(node);
  assert.equal(node.skill, "nerd-autopilot");
  assert.equal(node.runtime, "conversational");
  assert.equal(node.phase, "orchestrate");
  assert.equal(node.irreversible, true);
  assert.equal(node.budget.maxWidth, 1);
  assert.deepEqual(node.adapters, ["hosts"]);
  assert.deepEqual(node.dependsOn, ["platform-determine"]);
  assert.ok(node.gates.every((gate) => gate.kind === "decision" && gate.mechanism === "chat-approval"));
  assert.ok(node.gates.some((gate) => gate.rule === "no-merge-without-green-verification"));
});

test("nerd-autopilot is exempt from three frozen rules only, and merges on green alone like everybody", () => {
  const exempted = (id: string) => (realContract.frozenRules ?? []).filter((rule) => rule.exemptions?.some((entry) => entry.node === id)).map((rule) => rule.id);
  assert.deepEqual(exempted("nerd-autopilot"), ["no-tracker-write-before-approval", "no-repo-change-before-in-progress", "no-change-outside-plan"]);
  assert.deepEqual(exempted("auto-issue-mode"), ["no-repo-change-before-in-progress", "no-change-outside-plan"]);
  const filing = realContract.frozenRules?.find((rule) => rule.id === "no-tracker-write-before-approval")?.exemptions ?? [];
  assert.deepEqual(filing.map((entry) => entry.node), ["nerd-autopilot"]);
  assert.match(filing[0].scope, /bugs/);
});

test("the real contract freezes session-summary-requires-checkpoint and a gate enforces it", () => {
  const rule = realContract.frozenRules?.find((entry) => entry.id === "session-summary-requires-checkpoint");
  assert.ok(rule);
  assert.match(rule.rule, /same step/);
  assert.match(rule.rule, /never silent/);
  const gated = realContract.nodes.filter((node) => node.gates.some((gate) => gate.rule === "session-summary-requires-checkpoint"));
  assert.deepEqual(gated.map((node) => node.id), ["close"]);
});

test("the real contract will not close out on session-summary alone when the vault is in play", () => {
  const personalDocs = realContract.nodes.find((node) => node.id === "personal-docs");
  const wikiWrite = realContract.nodes.find((node) => node.id === "wiki-write");
  assert.ok(personalDocs);
  assert.ok(wikiWrite);
  assert.deepEqual(personalDocs.dependsOn, ["session-summary", "wiki-write"]);
  assert.ok(personalDocs.in.includes("EntityPageUpdate"));
  assert.equal(wikiWrite.failure.killsRun, true);
  assert.match(wikiWrite.failure.fallback, /never silent/);
  assert.match(wikiWrite.failure.fallback, /live wiki/);
  assert.match(wikiWrite.failure.fallback, /## Pending checkpoint/);
  assert.doesNotMatch(wikiWrite.failure.fallback, /tier=none/);
});

test("the real SessionSummary requires a Checkpoint field naming the write or the skip", () => {
  const summary = realContract.schemas.find((entry) => entry.id === "SessionSummary");
  assert.ok(summary);
  const checkpoint = summary.schema.properties?.checkpoint;
  assert.ok(checkpoint);
  assert.equal(checkpoint.title, "Checkpoint");
  assert.match(checkpoint.description ?? "", /pending: queued on the issue/);
  assert.match(checkpoint.description ?? "", /skipped: no entity page/);
  assert.doesNotMatch(checkpoint.description ?? "", /tier=none/);
  assert.ok(summary.schema.required?.includes("checkpoint"));
});

const strategiesPlatformSchema = {
  ...platformSchema,
  schema: schemaBody({
    title: "Platform config",
    properties: {
      ...platformSchema.schema.properties,
      statuses: {
        type: "object",
        title: "Statuses",
        description: "how phases show on the tracker",
        properties: {
          strategy: { type: "string", title: "Strategy", description: "where a phase lives", enum: ["native", "label", "comment"] },
        },
      },
    },
    required: ["tracker"],
  }),
};

const strategiesAxis = {
  ...trackersAxis,
  sections: ["CLI", "Operations", "Status strategies"],
  strategies: "PlatformConfig.statuses.strategy",
};

function strategiesSource(rows: string[][] = [["native", "read it", "write it"], ["label", "—", "—"], ["comment", "read it", "write it"]]) {
  const table = ["## Status strategies", "", "| Strategy | Read | Write |", "|---|---|---|", ...rows.map((row) => `| ${row.map((cell, index) => (index === 0 ? `\`${cell}\`` : cell)).join(" | ")} |`)];
  return `${adapterSource()}\n\n${table.join("\n")}`;
}

function validateStrategies(files: unknown[], axis: Record<string, unknown> = strategiesAxis) {
  const contractWithStrategies = contract(undefined, {
    schemas: [...contract().schemas, strategiesPlatformSchema],
    adapters: { trackers: axis },
  });
  return validateContract(contractWithStrategies, skillDirs, [], [], files as never);
}

test("rule 25: accepts an adapter listing every strategy of the enum, supporting at least one", () => {
  assert.deepEqual(validateStrategies([adapterFile({ source: strategiesSource() })]), []);
});

test("rule 25: rejects an axis whose strategies names no enum property", () => {
  const errors = validateStrategies([], { ...strategiesAxis, strategies: "PlatformConfig.statuses.ghost" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /PlatformConfig\.statuses\.ghost/);
});

test("rule 25: rejects an axis declaring strategies without requiring the Status strategies section", () => {
  const errors = validateStrategies([], { ...strategiesAxis, sections: ["CLI", "Operations"] });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Status strategies/);
});

test("rule 25: rejects an adapter missing a strategy row", () => {
  const source = strategiesSource([["native", "read it", "write it"], ["label", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /comment/);
});

test("rule 25: rejects an adapter listing a strategy twice", () => {
  const source = strategiesSource([["native", "read it", "write it"], ["label", "—", "—"], ["comment", "—", "—"], ["native", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /native/);
});

test("rule 25: rejects an adapter listing a strategy the enum does not declare", () => {
  const source = strategiesSource([["native", "read it", "write it"], ["label", "—", "—"], ["comment", "—", "—"], ["field", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /field/);
});

test("rule 25: rejects a strategy with a read recipe but no write recipe", () => {
  const source = strategiesSource([["native", "read it", "write it"], ["label", "read it", "—"], ["comment", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /label/);
});

test("rule 25: rejects an adapter supporting no strategy", () => {
  const source = strategiesSource([["native", "—", "—"], ["label", "—", "—"], ["comment", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /no strategy/);
});

test("rule 25: a missing Status strategies section is reported once, by the section check", () => {
  const errors = validateStrategies([adapterFile()]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /missing required section ## Status strategies/);
});

test("rule 25: rejects a strategy row with empty or missing recipe cells", () => {
  const source = `${adapterSource()}\n\n## Status strategies\n\n| Strategy | Read | Write |\n|---|---|---|\n| \`native\` | read it | write it |\n| \`label\` |\n| \`comment\` | | |`;
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((error) => /label/.test(error)));
  assert.ok(errors.some((error) => /comment/.test(error)));
});

test("rule 25: an escaped pipe inside a recipe does not shift the columns", () => {
  const source = strategiesSource([["native", "read it", "write it"], ["label", "gh issue view --json labels \\| jq .", "—"], ["comment", "—", "—"]]);
  const errors = validateStrategies([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /label needs both/);
});

const mergeMethodsPlatformSchema = {
  ...platformSchema,
  schema: schemaBody({
    title: "Platform config",
    properties: {
      ...platformSchema.schema.properties,
      pr: {
        type: "object",
        title: "Pull request",
        description: "pull request settings",
        properties: {
          merge_method: { type: "string", title: "Merge method", description: "how the PR merges", enum: ["merge", "squash", "rebase"] },
        },
      },
    },
    required: ["tracker"],
  }),
};

const mergeMethodsAxis = {
  ...trackersAxis,
  sections: ["CLI", "Operations", "Merge methods"],
  mergeMethods: "PlatformConfig.pr.merge_method",
};

function mergeMethodsSource(rows: string[][] = [["merge", "merge it", "a note"], ["squash", "squash it", ""], ["rebase", "—", "not proven"]]) {
  const table = ["## Merge methods", "", "| Method | Command | Notes |", "|---|---|---|", ...rows.map((row) => `| ${row.map((cell, index) => (index === 0 ? `\`${cell}\`` : cell)).join(" | ")} |`)];
  return `${adapterSource()}\n\n${table.join("\n")}`;
}

function validateMergeMethods(files: unknown[], axis: Record<string, unknown> = mergeMethodsAxis) {
  const contractWithMethods = contract(undefined, {
    schemas: [...contract().schemas, mergeMethodsPlatformSchema],
    adapters: { trackers: axis },
  });
  return validateContract(contractWithMethods, skillDirs, [], [], files as never);
}

test("rule 27: accepts an adapter listing every merge method of the enum, with a command for at least one", () => {
  assert.deepEqual(validateMergeMethods([adapterFile({ source: mergeMethodsSource() })]), []);
});

test("rule 27: rejects an axis whose mergeMethods names no enum property", () => {
  const errors = validateMergeMethods([], { ...mergeMethodsAxis, mergeMethods: "PlatformConfig.pr.ghost" });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /PlatformConfig\.pr\.ghost/);
});

test("rule 27: rejects an axis declaring mergeMethods without requiring the Merge methods section", () => {
  const errors = validateMergeMethods([], { ...mergeMethodsAxis, sections: ["CLI", "Operations"] });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Merge methods/);
});

test("rule 27: rejects an adapter missing a merge method row", () => {
  const source = mergeMethodsSource([["merge", "merge it", ""], ["squash", "squash it", ""]]);
  const errors = validateMergeMethods([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /rebase is missing from the Merge methods table/);
});

test("rule 27: rejects an adapter listing a merge method twice", () => {
  const source = mergeMethodsSource([["merge", "merge it", ""], ["squash", "squash it", ""], ["rebase", "—", ""], ["merge", "—", ""]]);
  const errors = validateMergeMethods([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /merge method merge is listed twice/);
});

test("rule 27: rejects an adapter listing a merge method the enum does not declare", () => {
  const source = mergeMethodsSource([["merge", "merge it", ""], ["squash", "—", ""], ["rebase", "—", ""], ["fast-forward", "ff it", ""]]);
  const errors = validateMergeMethods([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fast-forward is not a value of the merge method enum/);
});

test("rule 27: rejects a merge method row with an empty or missing command cell", () => {
  const source = `${adapterSource()}\n\n## Merge methods\n\n| Method | Command | Notes |\n|---|---|---|\n| \`merge\` | merge it | |\n| \`squash\` |\n| \`rebase\` | | x |`;
  const errors = validateMergeMethods([adapterFile({ source })]);
  assert.equal(errors.length, 2);
  assert.ok(errors.some((error) => /squash needs a command/.test(error)));
  assert.ok(errors.some((error) => /rebase needs a command/.test(error)));
});

test("rule 27: rejects an adapter offering no merge method", () => {
  const source = mergeMethodsSource([["merge", "—", ""], ["squash", "—", ""], ["rebase", "—", ""]]);
  const errors = validateMergeMethods([adapterFile({ source })]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /offers no merge method/);
});

test("rule 27: a missing Merge methods section is reported once, by the section check", () => {
  const errors = validateMergeMethods([adapterFile()]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /missing required section ## Merge methods/);
});

test("the real contract binds the vcs axis to pr.merge_method and declares repo.default-branch", () => {
  const vcs = realContract.adapters?.vcs;
  assert.equal(vcs?.mergeMethods, "PlatformConfig.pr.merge_method");
  assert.ok(vcs?.sections.includes("Merge methods"));
  assert.ok(operationIds("vcs").includes("repo.default-branch"));
});

test("every VCS adapter opens the draft PR/MR against <base>, the branch issue-start started from", () => {
  for (const name of ["github", "gitlab", "ado"]) {
    const source = readFileSync(join(repoRoot, "adapters", "vcs", `${name}.md`), "utf8");
    const row = tableRows(sectionBody(source, "Operations") ?? "").find((cells) => cells[0] === "pr.create-draft");
    assert.ok(row, `${name}: no pr.create-draft row`);
    assert.match(row[1], /--(base|target-branch) <base>/, `${name}: pr.create-draft does not pass <base>`);
  }
});

test("the real contract declares board.rights and status.create on the trackers axis", () => {
  const ops = operationIds("trackers");
  assert.ok(ops.includes("board.rights"));
  assert.ok(ops.includes("status.create"));
  assert.equal(ops[ops.length - 2], "board.rights");
  assert.equal(ops[ops.length - 1], "status.create");
});

test("the real contract has an irreversible board-setup node behind chat-approval", () => {
  const node = realContract.nodes.find((entry) => entry.id === "board-setup");
  assert.ok(node);
  assert.equal(node.skill, "board-setup");
  assert.equal(node.runtime, "conversational");
  assert.equal(node.phase, "write");
  assert.equal(node.irreversible, true);
  assert.deepEqual(node.in, ["PlatformConfig"]);
  assert.deepEqual(node.out, ["PlatformConfig"]);
  assert.deepEqual(node.dependsOn, ["platform-determine"]);
  assert.equal(node.gates.length, 1);
  assert.equal(node.gates[0].kind, "decision");
  assert.equal(node.gates[0].mechanism, "chat-approval");
  assert.equal(node.gates[0].rule, "no-tracker-label-without-consent");
});

test("the real contract exempts board-setup from no-repo-change-before-in-progress", () => {
  const rule = realContract.frozenRules?.find((entry) => entry.id === "no-repo-change-before-in-progress");
  const exemption = rule?.exemptions?.find((entry) => entry.node === "board-setup");
  assert.ok(exemption);
  assert.match(exemption.scope, /No file in the repo is changed/);
  assert.match(exemption.reason, /In Progress/);
});

test("PlatformConfig.github includes an optional project field", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "PlatformConfig");
  const github = schema?.schema.properties?.github;
  assert.ok(github?.properties?.project);
  assert.equal(github.properties.project.type, "string");
  assert.match(github.properties.project.description ?? "", /Project/);
  assert.ok(!github.required?.includes("project"));
});

test("PlatformConfig.pr.collapse_details is an optional boolean", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "PlatformConfig");
  const pr = schema?.schema.properties?.pr;
  assert.ok(pr);
  assert.equal(pr.type, "object");
  assert.equal(pr.properties?.collapse_details?.type, "boolean");
  assert.match(pr.properties?.collapse_details?.description ?? "", /absent/);
  assert.ok(!schema?.schema.required?.includes("pr"));
  assert.ok(!pr.required?.includes("collapse_details"));
});

test("PlatformConfig.issue_gate is optional with a boolean enabled and a string list exempt_prefixes", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "PlatformConfig");
  const gate = schema?.schema.properties?.issue_gate;
  assert.ok(gate);
  assert.equal(gate.type, "object");
  assert.equal(gate.properties?.enabled?.type, "boolean");
  assert.equal(gate.properties?.exempt_prefixes?.type, "array");
  assert.equal(gate.properties?.exempt_prefixes?.items?.type, "string");
  assert.match(gate.properties?.exempt_prefixes?.description ?? "", /feature\/.*hotfix\//);
  assert.ok(!schema?.schema.required?.includes("issue_gate"));
  assert.deepEqual(gate.required ?? [], []);
  assert.match(schema?.description ?? "", /issue_gate/);
});

test("the real contract has a dispatch node after plan-draft, gated on In Progress, feeding implement", () => {
  const dispatch = realContract.nodes.find((node) => node.id === "dispatch");
  const implement = realContract.nodes.find((node) => node.id === "implement");
  const planDraft = realContract.nodes.find((node) => node.id === "plan-draft");
  assert.ok(dispatch);
  assert.ok(implement);
  assert.ok(planDraft);
  assert.equal(dispatch.skill, "issue-workflow");
  assert.deepEqual(dispatch.dependsOn, ["plan-draft"]);
  assert.deepEqual(dispatch.out, ["DispatchDecision"]);
  assert.deepEqual(dispatch.in, ["ImplementationPlan"]);
  assert.equal(dispatch.irreversible, undefined);
  const gate = dispatch.gates.find((entry) => entry.rule === "no-repo-change-before-in-progress");
  assert.ok(gate);
  assert.equal(gate.mechanism, "tracker-status");
  assert.match(gate.description, /In Progress/);
  assert.deepEqual(implement.in, ["ImplementationPlan", "DispatchDecision"]);
  assert.deepEqual(implement.dependsOn, ["plan-draft", "dispatch"]);
  const ids = realContract.nodes.map((node) => node.id);
  assert.ok(ids.indexOf("plan-draft") < ids.indexOf("dispatch"));
  assert.ok(ids.indexOf("dispatch") < ids.indexOf("implement"));
});

test("DispatchDecision lists the three executors and the five rules", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "DispatchDecision");
  assert.ok(schema);
  assert.deepEqual(schema.schema.properties?.executor?.enum, ["cursor-cloud", "claude-code-local", "chat-host"]);
  assert.deepEqual(schema.schema.properties?.rule?.enum, [
    "research-or-vault",
    "local-or-hardware",
    "non-github-forge",
    "no-repo-tag",
    "github-with-repo-tag",
  ]);
  assert.deepEqual(schema.schema.required, ["issue", "executor", "rule", "mode"]);
});

test("PlatformConfig includes an optional wiki.path string", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "PlatformConfig");
  const wiki = schema?.schema.properties?.wiki;
  assert.ok(wiki);
  assert.equal(wiki.type, "object");
  assert.equal(wiki.properties?.path?.type, "string");
  assert.equal(wiki.properties?.connector?.type, "string");
  assert.ok(!wiki.required?.includes("connector"));
  assert.ok(!schema?.schema.required?.includes("wiki"));
  assert.ok(!wiki.required?.includes("path"));
});

test("the real contract freezes vault-write-live-and-verified and close enforces it", () => {
  const rule = realContract.frozenRules?.find((entry) => entry.id === "vault-write-live-and-verified");
  assert.ok(rule);
  assert.match(rule.rule, /live wiki/);
  assert.match(rule.rule, /verify/);
  assert.match(rule.rule, /queued on the issue/);
  assert.match(rule.rule, /connector/);
  assert.doesNotMatch(rule.rule, /`mcp` tier, never/);
  const gated = realContract.nodes.filter((node) => node.gates.some((gate) => gate.rule === "vault-write-live-and-verified"));
  assert.deepEqual(gated.map((node) => node.id), ["close"]);
  const checkpointRule = realContract.frozenRules?.find((entry) => entry.id === "session-summary-requires-checkpoint");
  assert.doesNotMatch(checkpointRule?.rule ?? "", /tier=none/);
  assert.match(checkpointRule?.rule ?? "", /Pending checkpoint/);
});

test("the real PersonalGuide is pending instead of no-vault and carries the verify line", () => {
  const guide = realContract.schemas.find((entry) => entry.id === "PersonalGuide");
  assert.ok(guide);
  assert.deepEqual(guide.schema.properties?.outcome?.enum, ["written", "updated", "not-needed", "pending", "wiki-off"]);
  assert.equal(guide.schema.properties?.verification?.type, "string");
  const update = realContract.schemas.find((entry) => entry.id === "EntityPageUpdate");
  assert.equal(update?.schema.properties?.pending?.type, "boolean");
  assert.equal(update?.schema.properties?.verification?.type, "string");
});

test("the real contract lets the wiki off skip the guide and the Checkpoints entry, decided by resolve-vault.ts alone", () => {
  for (const id of ["session-summary-requires-checkpoint", "vault-write-live-and-verified"]) {
    const rule = realContract.frozenRules?.find((entry) => entry.id === id);
    assert.match(rule?.rule ?? "", /`enabled: false`/, id);
    assert.match(rule?.rule ?? "", /resolve-vault\.ts --json/, id);
  }
  const guide = realContract.schemas.find((entry) => entry.id === "PersonalGuide");
  assert.ok(guide?.schema.properties?.outcome?.enum?.includes("wiki-off"));
  const summary = realContract.schemas.find((entry) => entry.id === "SessionSummary");
  assert.match(summary?.schema.properties?.checkpoint?.description ?? "", /skipped: wiki off/);
  const personalDocs = realContract.nodes.find((node) => node.id === "personal-docs");
  assert.match(personalDocs?.failure.fallback ?? "", /wiki off[^;]*does not run/);
  const wikiWrite = realContract.nodes.find((node) => node.id === "wiki-write");
  assert.match(wikiWrite?.failure.fallback ?? "", /wiki off/);
  const close = realContract.nodes.find((node) => node.id === "close");
  const gate = close?.gates.find((entry) => entry.rule === "vault-write-live-and-verified");
  assert.match(gate?.description ?? "", /wiki off[^;]*no `## Personal guide` comment is needed/);
  assert.match(gate?.description ?? "", /issue-close runs itself/);
});

test("PlatformConfig.wiki.enabled is an optional boolean", () => {
  const schema = realContract.schemas.find((entry) => entry.id === "PlatformConfig");
  const wiki = schema?.schema.properties?.wiki;
  assert.equal(wiki?.properties?.enabled?.type, "boolean");
  assert.ok(!wiki?.required?.includes("enabled"));
  assert.doesNotMatch(wiki?.properties?.connector?.description ?? "", /takes the connected server/);
});
