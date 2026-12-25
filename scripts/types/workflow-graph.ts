export const RUNTIMES = ["conversational", "workflow", "chain"] as const;

export type Runtime = (typeof RUNTIMES)[number];

export const GATE_KINDS = ["decision", "deny"] as const;

/**
 * The closed vocabulary of enforcement mechanisms, paired by gate kind — the F4 role split
 * as data: a decision is always the human's (Linear status or chat approval), a deny is
 * always a hard stop that never asks. A new mechanism is an architecture change and must
 * change this contract deliberately.
 */
export const GATE_MECHANISMS = {
  decision: ["tracker-status", "chat-approval"],
  deny: ["pretooluse-hook", "settings-deny"],
} as const;

export const MAX_WIDTH = 16;

/** The list shapes the markdown renderer implements; anything else is a typo, not a mode. */
export const RENDER_MODES = ["checklist", "numbered"] as const;

export interface JsonSchema {
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: string[];
  $defs?: Record<string, JsonSchema>;
  $ref?: string;
  "x-render"?: (typeof RENDER_MODES)[number];
}

export interface SchemaEntry {
  id: string;
  description: string;
  schema: JsonSchema;
}

export interface Gate {
  kind: (typeof GATE_KINDS)[number];
  mechanism: string;
  /** The frozenRules entry this gate enforces; mandatory on a deny gate. */
  rule?: string;
  description: string;
}

export interface Exemption {
  node: string;
  scope: string;
  reason: string;
}

export interface FrozenRule {
  id: string;
  rule: string;
  exemptions?: Exemption[];
}

export interface FailurePolicy {
  retries: number;
  fallback: string;
  killsRun: boolean;
  reporting: string;
}

export interface GraphNode {
  id: string;
  skill: string;
  runtime: Runtime;
  phase: string;
  in: string[];
  out: string[];
  dependsOn: string[];
  failure: FailurePolicy;
  budget: { maxWidth: number };
  gates: Gate[];
  entry?: boolean;
  irreversible?: boolean;
  /** Repo-relative workflows/*.js file realising this island; legal only on runtime "workflow". */
  script?: string;
  adapters?: string[];
}

export const EFFECTS = ["read", "write"] as const;

export const VALUE_TYPES = ["string", "number", "integer", "boolean", "object", "array"] as const;

export interface PortValue {
  type?: (typeof VALUE_TYPES)[number];
  schema?: string;
  description: string;
}

export interface Operation {
  id: string;
  summary: string;
  inputs: Record<string, PortValue & { optional?: boolean }>;
  output: PortValue | null;
  effect: (typeof EFFECTS)[number];
  optional: boolean;
}

export interface AdapterAxis {
  config: string;
  sections: string[];
  operations: Operation[];
  strategies?: string;
  mergeMethods?: string;
}

export interface GraphContract {
  schemas: SchemaEntry[];
  frozenRules?: FrozenRule[];
  nodes: GraphNode[];
  adapters?: Record<string, AdapterAxis>;
}

export interface AdapterFile {
  axis: string;
  name: string;
  source: string;
}

export interface InlineSchemaUse {
  script: string;
  schema: string;
  /** The parsed literal; undefined when the literal was not a strict-JSON object. */
  body?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function names(value: unknown): string[] {
  return isStringArray(value) ? value : [];
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

const INLINE_SCHEMA = /\bconst\s+SCHEMA_([A-Za-z0-9]+)\s*=\s*/g;

/** The balanced object literal starting at `start`, or undefined when none opens there. */
function objectLiteral(source: string, start: number): string | undefined {
  if (source[start] !== "{") return undefined;
  let depth = 0;
  let quote: string | undefined;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    if (quote !== undefined) {
      if (char === "\\") i++;
      else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  return undefined;
}

/**
 * Every `const SCHEMA_<Name> = {...}` in a workflow script's source, with the literal
 * parsed as strict JSON — an unparsable literal keeps body undefined, which rule 18
 * turns into a loud error rather than a silent pass.
 */
export function extractInlineSchemas(script: string, source: string): InlineSchemaUse[] {
  const uses: InlineSchemaUse[] = [];
  for (const match of source.matchAll(INLINE_SCHEMA)) {
    const literal = objectLiteral(source, match.index + match[0].length);
    let body: unknown;
    if (literal !== undefined) {
      try {
        body = JSON.parse(literal) as unknown;
      } catch {
        body = undefined;
      }
    }
    uses.push({ script, schema: match[1], body });
  }
  return uses;
}

/**
 * Checks one object schema — the registry entry itself, an `items` shape or a `$defs` entry —
 * and recurses into every nested one, so a rule holds at every depth the contract can reach.
 */
function validateObjectSchema(id: string, path: string, raw: unknown, errors: string[]): void {
  if (!isRecord(raw)) {
    errors.push(`schema ${id}: ${path} must be a schema object`);
    return;
  }

  const properties = raw.properties;
  if (isRecord(properties)) {
    for (const [name, property] of Object.entries(properties)) {
      const where = `${path}.${name}`;
      if (!isRecord(property)) {
        errors.push(`schema ${id}: property ${where} must be a schema object`);
        continue;
      }
      for (const field of ["title", "description"] as const) {
        const value = property[field];
        if (typeof value !== "string" || value.length === 0) {
          errors.push(`schema ${id}: property ${where} must have a non-empty ${field} — the renderer builds the template from it`);
        }
      }
      const mode = property["x-render"];
      if (mode !== undefined && !(RENDER_MODES as readonly unknown[]).includes(mode)) {
        errors.push(`schema ${id}: property ${where} asks for unknown x-render mode ${String(mode)}`);
      }
      if (isRecord(property.properties)) validateObjectSchema(id, where, property, errors);
      if (isRecord(property.items) && property.items.$ref === undefined) {
        validateObjectSchema(id, `${where}.items`, property.items, errors);
      }
    }
  }

  if (raw.required === undefined) return;
  if (!isStringArray(raw.required)) {
    errors.push(`schema ${id}: ${path} required must be an array of property names`);
    return;
  }
  for (const name of raw.required) {
    if (!isRecord(properties) || !Object.hasOwn(properties, name)) {
      errors.push(`schema ${id}: ${path} required names ${name}, which is not among its properties`);
    }
  }
}

const LOCAL_REF = "#/$defs/";

function validateRefs(id: string, node: unknown, defs: Set<string>, errors: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) validateRefs(id, item, defs, errors);
    return;
  }
  if (!isRecord(node)) return;
  const ref = node.$ref;
  if (typeof ref === "string") {
    if (!ref.startsWith(LOCAL_REF)) {
      errors.push(`schema ${id}: $ref ${ref} leaves the document — a registry entry is inlined verbatim, so it must be self-contained`);
    } else if (!defs.has(ref.slice(LOCAL_REF.length))) {
      errors.push(`schema ${id}: $ref ${ref} names no entry in this document's $defs`);
    }
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "$ref") continue;
    validateRefs(id, value, defs, errors);
  }
}

function validateSchemaBody(id: string, raw: unknown, errors: string[]): void {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    errors.push(`schema ${id}: schema body is required — the JSON Schema the edge payload is checked against`);
    return;
  }
  const body = raw as JsonSchema;
  if (body.type !== "object") {
    errors.push(`schema ${id}: schema body must declare type "object" — an edge carries a record, not a bare value`);
  }
  if (typeof body.title !== "string" || body.title.length === 0) {
    errors.push(`schema ${id}: schema body must have a non-empty title — the renderer heads the section with it`);
  }

  const properties = body.properties;
  if (!isRecord(properties) || Object.keys(properties).length === 0) {
    errors.push(`schema ${id}: schema body must declare at least one property in properties`);
    return;
  }

  validateRefs(id, body, new Set(isRecord(body.$defs) ? Object.keys(body.$defs) : []), errors);
  validateObjectSchema(id, "properties", body, errors);

  if (body.$defs !== undefined) {
    if (!isRecord(body.$defs)) {
      errors.push(`schema ${id}: $defs must be an object of definitions`);
      return;
    }
    for (const [name, def] of Object.entries(body.$defs)) {
      validateObjectSchema(id, `$defs.${name}`, def, errors);
    }
  }
}

function validateFailure(id: string, raw: unknown, errors: string[]): void {
  if (typeof raw !== "object" || raw === null) {
    errors.push(`${id}: failure policy is required`);
    return;
  }
  const f = raw as Record<string, unknown>;
  if (typeof f.retries !== "number" || !Number.isInteger(f.retries) || f.retries < 0) {
    errors.push(`${id}: failure.retries must be an integer of at least 0`);
  }
  if (typeof f.fallback !== "string" || f.fallback.length === 0) {
    errors.push(`${id}: failure.fallback must describe what happens instead`);
  }
  if (typeof f.killsRun !== "boolean") errors.push(`${id}: failure.killsRun must be a boolean`);
  if (typeof f.reporting !== "string" || f.reporting.length === 0) {
    errors.push(`${id}: failure.reporting must name where the failure surfaces`);
  }
}

function validateGates(
  id: string,
  runtime: unknown,
  raw: unknown,
  ruleIds: Set<string>,
  referencedRules: Set<string>,
  errors: string[],
): void {
  if (!Array.isArray(raw)) {
    errors.push(`${id}: gates must be an array`);
    return;
  }
  for (const gate of raw as Gate[]) {
    if (!(GATE_KINDS as readonly string[]).includes(gate?.kind)) {
      errors.push(`${id}: unknown gate kind ${gate?.kind}`);
      continue;
    }
    if (typeof gate.mechanism !== "string" || gate.mechanism.length === 0) {
      errors.push(`${id}: gate ${gate.kind} must name the mechanism that enforces it`);
    } else if (!(GATE_MECHANISMS[gate.kind] as readonly string[]).includes(gate.mechanism)) {
      errors.push(`${id}: ${gate.mechanism} is not a mechanism a ${gate.kind} gate may declare`);
    }
    if (gate.rule !== undefined) {
      if (typeof gate.rule !== "string" || !ruleIds.has(gate.rule)) {
        errors.push(`${id}: gate ${gate.kind} points to frozen rule ${String(gate.rule)}, which is not in the frozenRules registry`);
      } else {
        referencedRules.add(gate.rule);
      }
    } else if (gate.kind === "deny") {
      errors.push(`${id}: a deny gate must reference the frozen rule it enforces — deny exists for nothing else`);
    }
    if (typeof gate.description !== "string" || gate.description.length === 0) {
      errors.push(`${id}: gate ${gate.kind} must describe what it holds back`);
    }
    if (gate.kind === "decision" && runtime === "workflow") {
      errors.push(`${id}: a decision gate cannot sit inside a workflow node — the runtime takes no mid-run user input`);
    }
  }
}

function validateExemptions(ruleId: string, raw: unknown, byId: Map<string, GraphNode>, errors: string[]): void {
  if (!Array.isArray(raw)) {
    errors.push(`frozen rule ${ruleId}: exemptions must be an array of exemption entries`);
    return;
  }
  for (const exemption of raw) {
    if (!isRecord(exemption)) {
      errors.push(`frozen rule ${ruleId}: each exemption must be an object with node, scope and reason`);
      continue;
    }
    if (typeof exemption.node !== "string" || !byId.has(exemption.node)) {
      errors.push(`frozen rule ${ruleId}: exemption names node ${String(exemption.node)}, which is not a node id`);
    }
    for (const field of ["scope", "reason"] as const) {
      const value = exemption[field];
      if (typeof value !== "string" || value.length === 0) {
        errors.push(`frozen rule ${ruleId}: exemption for ${String(exemption.node)} must state a non-empty ${field}`);
      }
    }
  }
}

export function sectionBody(source: string, heading: string): string | undefined {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line.trimEnd() === `## ${heading}`);
  if (start === -1) return undefined;
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

const TABLE_SEPARATOR = /^\|[\s:|-]+\|?$/;

export function tableRows(table: string): string[][] {
  const rows = table.split("\n").filter((line) => line.startsWith("|") && !TABLE_SEPARATOR.test(line.trim()));
  return rows.slice(1).map((row) => {
    const cells = row.split(/(?<!\\)\|/).slice(1);
    if (row.trimEnd().endsWith("|")) cells.pop();
    return cells.map((cell) => cell.trim().replace(/^`(.*)`$/, "$1"));
  });
}

export const UNSUPPORTED = "—";

export function hasRecipes([, read, write]: string[]): boolean {
  return [read, write].every((cell) => cell !== undefined && cell !== "" && cell !== UNSUPPORTED);
}

function isUnsupported([, read, write]: string[]): boolean {
  return read === UNSUPPORTED && write === UNSUPPORTED;
}

function enumAt(registry: Map<string, unknown>, path: unknown): string[] | undefined {
  if (typeof path !== "string") return undefined;
  const [schemaId, ...properties] = path.split(".");
  let node: unknown = registry.get(schemaId);
  for (const property of properties) {
    node = isRecord(node) && isRecord(node.properties) ? node.properties[property] : undefined;
  }
  const values = isRecord(node) ? node.enum : undefined;
  return isStringArray(values) ? values : undefined;
}

const STRATEGIES_SECTION = "Status strategies";

function validateStrategyTable(where: string, table: string, strategies: string[], errors: string[]): void {
  const rows = tableRows(table);
  const listed = rows.map((row) => row[0]);
  for (const strategy of strategies.filter((strategy) => !listed.includes(strategy))) {
    errors.push(`${where}: strategy ${strategy} is missing from the Status strategies table`);
  }
  for (const strategy of duplicates(listed)) errors.push(`${where}: strategy ${strategy} is listed twice`);
  for (const strategy of [...new Set(listed.filter((strategy) => !strategies.includes(strategy)))]) {
    errors.push(`${where}: strategy ${strategy} is not a value of the statuses strategy enum`);
  }
  for (const row of rows) {
    if (!hasRecipes(row) && !isUnsupported(row)) {
      errors.push(`${where}: strategy ${row[0]} needs both a read and a write recipe, or ${UNSUPPORTED} in both`);
    }
  }
  if (!rows.some(hasRecipes)) {
    errors.push(`${where}: supports no strategy — at least one Status strategies row needs a read and a write recipe`);
  }
}

const MERGE_METHODS_SECTION = "Merge methods";

function validateMergeMethodTable(where: string, table: string, methods: string[], errors: string[]): void {
  const rows = tableRows(table);
  const listed = rows.map((row) => row[0]);
  for (const method of methods.filter((method) => !listed.includes(method))) {
    errors.push(`${where}: merge method ${method} is missing from the ${MERGE_METHODS_SECTION} table`);
  }
  for (const method of duplicates(listed)) errors.push(`${where}: merge method ${method} is listed twice`);
  for (const method of [...new Set(listed.filter((method) => !methods.includes(method)))]) {
    errors.push(`${where}: merge method ${method} is not a value of the merge method enum`);
  }
  const hasCommand = (row: string[]) => row[1] !== undefined && row[1] !== "" && row[1] !== UNSUPPORTED;
  for (const row of rows) {
    if (row[1] === undefined || row[1] === "") {
      errors.push(`${where}: merge method ${row[0]} needs a command, or ${UNSUPPORTED}`);
    }
  }
  if (!rows.some(hasCommand)) {
    errors.push(`${where}: offers no merge method — at least one ${MERGE_METHODS_SECTION} row needs a command`);
  }
}

function duplicates(values: string[]): string[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

function validatePortValue(where: string, raw: unknown, registry: Map<string, unknown>, errors: string[]): void {
  if (!isRecord(raw)) {
    errors.push(`${where} must be an object with a type or a schema, and a description`);
    return;
  }
  if ((raw.type === undefined) === (raw.schema === undefined)) {
    errors.push(`${where} must have either a type or a schema`);
  } else if (raw.type !== undefined && !(VALUE_TYPES as readonly unknown[]).includes(raw.type)) {
    errors.push(`${where} has type ${String(raw.type)}, which is none of ${VALUE_TYPES.join(", ")}`);
  } else if (raw.schema !== undefined && !(typeof raw.schema === "string" && registry.has(raw.schema))) {
    errors.push(`${where} names schema ${String(raw.schema)}, which is not in the schema registry`);
  }
  if (typeof raw.description !== "string" || raw.description.length === 0) {
    errors.push(`${where} must have a non-empty description`);
  }
}

function validateSignature(where: string, raw: Record<string, unknown>, registry: Map<string, unknown>, errors: string[]): void {
  if (typeof raw.summary !== "string" || raw.summary.length === 0) {
    errors.push(`${where} must have a non-empty summary`);
  }
  if (!isRecord(raw.inputs)) {
    errors.push(`${where} must declare inputs as an object, {} when it takes none`);
  } else {
    for (const [name, value] of Object.entries(raw.inputs)) {
      validatePortValue(`${where}: input ${name}`, value, registry, errors);
      if (isRecord(value) && value.optional !== undefined && typeof value.optional !== "boolean") {
        errors.push(`${where}: input ${name} has an optional flag that is not a boolean`);
      }
    }
  }
  if (raw.output === undefined) errors.push(`${where} must declare an output, null when it returns nothing`);
  else if (raw.output !== null) validatePortValue(`${where}: output`, raw.output, registry, errors);
  if (!(EFFECTS as readonly unknown[]).includes(raw.effect)) {
    errors.push(`${where} must declare its effect as ${EFFECTS.join(" or ")}`);
  }
  if (typeof raw.optional !== "boolean") {
    errors.push(`${where} must say in optional whether an adapter may leave it unsupported`);
  }
}

function hasStringId(raw: unknown): raw is Record<string, unknown> & { id: string } {
  return isRecord(raw) && typeof raw.id === "string" && raw.id.length > 0;
}

function declaredOperations(raw: unknown): (Record<string, unknown> & { id: string })[] {
  return Array.isArray(raw) ? raw.filter(hasStringId) : [];
}

function validateAdapters(raw: unknown, registry: Map<string, unknown>, files: AdapterFile[], errors: string[]): void {
  if (raw === undefined && files.length === 0) return;
  if (!isRecord(raw)) {
    errors.push("adapters must be an object mapping each adapter directory to its axis contract");
    return;
  }

  const enums = new Map<string, string[]>();
  const strategyEnums = new Map<string, string[]>();
  const mergeMethodEnums = new Map<string, string[]>();
  for (const [axis, spec] of Object.entries(raw)) {
    if (!isRecord(spec)) {
      errors.push(`adapters.${axis}: must be an object with config, sections and operations`);
      continue;
    }
    const values = enumAt(registry, spec.config);
    if (values === undefined) {
      errors.push(`adapters.${axis}: config ${String(spec.config)} names no enum property of a registry schema`);
    } else {
      enums.set(axis, values);
    }
    if (!isStringArray(spec.sections) || !spec.sections.includes("Operations")) {
      errors.push(`adapters.${axis}: sections must be an array of headings including Operations`);
    }
    if (!Array.isArray(spec.operations) || spec.operations.length === 0) {
      errors.push(`adapters.${axis}: operations must be a non-empty array of operation signatures`);
    } else {
      const operations = declaredOperations(spec.operations);
      if (operations.length < spec.operations.length) {
        errors.push(`adapters.${axis}: each operation must be an object with a string id`);
      }
      for (const operation of operations) {
        validateSignature(`adapters.${axis}: operation ${operation.id}`, operation, registry, errors);
      }
      for (const id of duplicates(operations.map((operation) => operation.id))) {
        errors.push(`adapters.${axis}: operation ${id} is declared twice`);
      }
    }
    if (spec.strategies !== undefined) {
      const strategies = enumAt(registry, spec.strategies);
      if (strategies === undefined) {
        errors.push(`adapters.${axis}: strategies ${String(spec.strategies)} names no enum property of a registry schema`);
      } else {
        strategyEnums.set(axis, strategies);
      }
      if (!isStringArray(spec.sections) || !spec.sections.includes(STRATEGIES_SECTION)) {
        errors.push(`adapters.${axis}: an axis declaring strategies must require the ${STRATEGIES_SECTION} section`);
      }
    }
    if (spec.mergeMethods !== undefined) {
      const methods = enumAt(registry, spec.mergeMethods);
      if (methods === undefined) {
        errors.push(`adapters.${axis}: mergeMethods ${String(spec.mergeMethods)} names no enum property of a registry schema`);
      } else {
        mergeMethodEnums.set(axis, methods);
      }
      if (!isStringArray(spec.sections) || !spec.sections.includes(MERGE_METHODS_SECTION)) {
        errors.push(`adapters.${axis}: an axis declaring mergeMethods must require the ${MERGE_METHODS_SECTION} section`);
      }
    }
  }

  for (const file of files) {
    const where = `adapters/${file.axis}/${file.name}.md`;
    const spec = raw[file.axis];
    if (!isRecord(spec)) {
      errors.push(`${where}: directory ${file.axis} is not an axis declared in the adapters block`);
      continue;
    }
    const values = enums.get(file.axis);
    if (values !== undefined && !values.includes(file.name)) {
      errors.push(`${where}: ${file.name} is not a value of ${String(spec.config)}, so no config can select this adapter`);
    }
    for (const section of names(spec.sections)) {
      if (sectionBody(file.source, section) === undefined) {
        errors.push(`${where}: missing required section ## ${section}`);
      }
    }
    const strategies = strategyEnums.get(file.axis);
    const strategyTable = sectionBody(file.source, STRATEGIES_SECTION);
    if (strategies !== undefined && strategyTable !== undefined) {
      validateStrategyTable(where, strategyTable, strategies, errors);
    }
    const methods = mergeMethodEnums.get(file.axis);
    const methodTable = sectionBody(file.source, MERGE_METHODS_SECTION);
    if (methods !== undefined && methodTable !== undefined) {
      validateMergeMethodTable(where, methodTable, methods, errors);
    }
    const table = sectionBody(file.source, "Operations");
    if (table === undefined) continue;
    const operations = declaredOperations(spec.operations);
    const declared = operations.map((operation) => operation.id);
    const rows = tableRows(table);
    const listed = rows.map((row) => row[0]);
    for (const id of declared.filter((id) => !listed.includes(id))) {
      errors.push(`${where}: operation ${id} is missing from the Operations table`);
    }
    for (const id of duplicates(listed)) errors.push(`${where}: operation ${id} is listed twice`);
    for (const id of [...new Set(listed.filter((id) => !declared.includes(id)))]) {
      errors.push(`${where}: operation ${id} is not declared for the ${file.axis} axis`);
    }
    for (const operation of operations) {
      for (const [, command] of rows.filter((row) => row[0] === operation.id)) {
        if (command === undefined || command === "") {
          errors.push(`${where}: operation ${operation.id} needs a command${operation.optional === true ? `, or ${UNSUPPORTED}` : ""}`);
        } else if (command === UNSUPPORTED && operation.optional !== true) {
          errors.push(`${where}: operation ${operation.id} is ${UNSUPPORTED}, but the contract says it is not optional`);
        }
      }
    }
  }
}

function validateNodeAdapters(id: string, raw: unknown, axes: unknown, errors: string[]): void {
  if (!isStringArray(raw) || raw.length === 0) {
    errors.push(`${id}: adapters must be a non-empty array of axis names from the adapters block`);
    return;
  }
  for (const axis of raw) {
    if (!isRecord(axes) || !Object.hasOwn(axes, axis)) {
      errors.push(`${id}: adapters names ${axis}, which is not an axis declared in the adapters block`);
    }
  }
}

function validateBudget(id: string, raw: unknown, errors: string[]): void {
  const maxWidth = (raw as { maxWidth?: unknown })?.maxWidth;
  if (typeof maxWidth !== "number" || !Number.isInteger(maxWidth) || maxWidth < 1 || maxWidth > MAX_WIDTH) {
    errors.push(`${id}: budget.maxWidth must be an integer between 1 and ${MAX_WIDTH}`);
  }
}

function findCycle(nodes: GraphNode[], byId: Map<string, GraphNode>): string | undefined {
  const state = new Map<string, "open" | "done">();
  const stack: string[] = [];

  function walk(id: string): string | undefined {
    if (state.get(id) === "done") return undefined;
    if (state.get(id) === "open") return `cycle detected: ${[...stack.slice(stack.indexOf(id)), id].join(" -> ")}`;
    state.set(id, "open");
    stack.push(id);
    for (const dependency of names(byId.get(id)?.dependsOn)) {
      if (!byId.has(dependency)) continue;
      const cycle = walk(dependency);
      if (cycle !== undefined) return cycle;
    }
    stack.pop();
    state.set(id, "done");
    return undefined;
  }

  for (const node of nodes) {
    if (typeof node?.id !== "string") continue;
    const cycle = walk(node.id);
    if (cycle !== undefined) return cycle;
  }
  return undefined;
}

export function validateContract(
  raw: unknown,
  skillDirs: string[],
  inlineSchemas: InlineSchemaUse[] = [],
  scriptFiles: string[] = [],
  adapterFiles: AdapterFile[] = [],
): string[] {
  if (typeof raw !== "object" || raw === null) return ["contract must be an object with schemas and nodes arrays"];
  const c = raw as Record<string, unknown>;
  if (!Array.isArray(c.schemas) || !Array.isArray(c.nodes)) {
    return ["contract must be an object with schemas and nodes arrays"];
  }

  const errors: string[] = [];
  const registry = new Map<string, unknown>();
  for (const schema of c.schemas as SchemaEntry[]) {
    if (typeof schema !== "object" || schema === null || typeof schema.id !== "string") {
      errors.push("each schemas entry must be an object with a string id");
      continue;
    }
    if (registry.has(schema.id)) errors.push(`duplicate schema id in the registry: ${schema.id}`);
    if (typeof schema.description !== "string" || schema.description.length === 0) {
      errors.push(`schema ${schema.id}: description must say what travels on the edge`);
    }
    validateSchemaBody(schema.id, schema.schema, errors);
    registry.set(schema.id, schema.schema);
  }

  const ruleIds = new Set<string>();
  const referencedRules = new Set<string>();
  if (c.frozenRules !== undefined && !Array.isArray(c.frozenRules)) {
    errors.push("frozenRules must be an array of rule entries");
  } else {
    for (const rule of (c.frozenRules ?? []) as FrozenRule[]) {
      if (typeof rule !== "object" || rule === null || typeof rule.id !== "string" || rule.id.length === 0) {
        errors.push("each frozenRules entry must be an object with a string id");
        continue;
      }
      if (ruleIds.has(rule.id)) errors.push(`duplicate frozen rule id in the registry: ${rule.id}`);
      if (typeof rule.rule !== "string" || rule.rule.length === 0) {
        errors.push(`frozen rule ${rule.id}: rule must state the invariant it freezes`);
      }
      ruleIds.add(rule.id);
    }
  }

  const nodes = c.nodes as GraphNode[];
  const byId = new Map<string, GraphNode>();
  const seen = new Set<string>();
  for (const node of nodes) {
    if (typeof node?.id !== "string") continue;
    if (byId.has(node.id)) errors.push(`duplicate node id: ${node.id}`);
    byId.set(node.id, node);
  }

  let entries = 0;
  for (const node of nodes) {
    if (typeof node !== "object" || node === null) {
      errors.push("each nodes entry must be an object");
      continue;
    }
    const id = typeof node.id === "string" ? node.id : "<missing id>";
    if (seen.has(id)) continue;
    seen.add(id);

    if (typeof node.id !== "string" || node.id.length === 0) {
      errors.push("node is missing a string id");
    }
    if (node.entry === true && ++entries > 1) {
      errors.push(`${id}: a second node is marked as the axis entry`);
    }
    for (const field of ["in", "out", "dependsOn"] as const) {
      if (!isStringArray(node[field])) errors.push(`${id}: ${field} must be an array of strings`);
    }
    if (!skillDirs.includes(node.skill)) {
      errors.push(`${id}: skill ${node.skill} is not a directory under skills/`);
    }
    if (!(RUNTIMES as readonly string[]).includes(node.runtime)) {
      errors.push(`${id}: unknown runtime ${node.runtime}`);
    }
    if (isStringArray(node.dependsOn) && node.dependsOn.length === 0 && node.entry !== true) {
      errors.push(`${id}: orphaned node — no dependsOn and not marked as the axis entry`);
    }
    if (node.irreversible === true && (!Array.isArray(node.gates) || node.gates.length === 0)) {
      errors.push(`${id}: irreversible action must sit behind a gate`);
    }
    if (node.script !== undefined) {
      if (typeof node.script !== "string" || node.script.length === 0) {
        errors.push(`${id}: script binding must be a repo-relative workflows/*.js path`);
      } else if (node.runtime !== "workflow") {
        errors.push(`${id}: script binding is only legal on a workflow node — nothing else runs as an island`);
      } else {
        if (!scriptFiles.includes(node.script)) {
          errors.push(`${id}: script ${node.script} does not exist under workflows/`);
        }
        for (const schema of names(node.out)) {
          if (!inlineSchemas.some((use) => use.script === node.script && use.schema === schema)) {
            errors.push(`${id}: out schema ${schema} is never inlined in ${node.script} — drift by omission, the island is invisible to the check`);
          }
        }
      }
    }
    if (node.adapters !== undefined) validateNodeAdapters(id, node.adapters, c.adapters, errors);
    validateFailure(id, node.failure, errors);
    validateGates(id, node.runtime, node.gates, ruleIds, referencedRules, errors);
    validateBudget(id, node.budget, errors);
    for (const schema of [...names(node.in), ...names(node.out)]) {
      if (!registry.has(schema)) errors.push(`${id}: schema ${schema} is not in the schema registry`);
    }
    for (const dependency of names(node.dependsOn)) {
      const upstream = byId.get(dependency);
      if (upstream === undefined) {
        errors.push(`${id}: dependsOn names ${dependency}, which is not a node id`);
        continue;
      }
      const shared = names(upstream.out).filter((schema) => names(node.in).includes(schema));
      if (shared.length === 0) {
        errors.push(`edge ${dependency} -> ${id} carries no declared schema: ${dependency}.out and ${id}.in do not overlap`);
      }
    }
  }

  const cycle = findCycle(nodes, byId);
  if (cycle !== undefined) errors.push(cycle);

  for (const rule of Array.isArray(c.frozenRules) ? (c.frozenRules as FrozenRule[]) : []) {
    if (typeof rule !== "object" || rule === null || rule.exemptions === undefined) continue;
    validateExemptions(rule.id, rule.exemptions, byId, errors);
  }

  for (const ruleId of ruleIds) {
    if (!referencedRules.has(ruleId)) {
      errors.push(`frozen rule ${ruleId} is enforced by no gate — a rule without enforcement is not a rule`);
    }
  }

  validateAdapters(c.adapters, registry, adapterFiles, errors);

  for (const use of inlineSchemas) {
    if (!registry.has(use.schema)) {
      errors.push(`${use.script}: inlines schema ${use.schema}, which drifted from the contract registry`);
      continue;
    }
    if (use.body === undefined) {
      errors.push(`${use.script}: the literal of SCHEMA_${use.schema} is not strict JSON, so the drift check cannot compare it to the registry`);
      continue;
    }
    if (!deepEqual(use.body, registry.get(use.schema))) {
      errors.push(`${use.script}: the body of SCHEMA_${use.schema} is not a verbatim copy of the registry body`);
    }
  }

  return errors;
}
