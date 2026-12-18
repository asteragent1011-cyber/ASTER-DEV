// Strict A2UI v1.0 validation against the Basic Catalog (shared/a2ui/catalog.ts).
//
// Agent output is data, never code: a payload either matches the catalog
// exactly — known components, known properties, known functions, safe regex,
// safe media URLs, an acyclic tree with a root — or it is refused with errors
// shaped like the protocol's own renderer-to-agent `error` message
// (`{code, surfaceId, path, message}`), so a model can read them and correct
// itself in the same turn. Nothing here ever evaluates agent strings.
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_COMMON_COMPONENT_KEYS,
  A2UI_COMPONENTS,
  A2UI_FUNCTIONS,
  A2UI_ICON_NAMES,
  A2UI_LIMITS,
  A2UI_VERSION,
  type A2uiPropKind,
} from "../../shared/a2ui/catalog.ts";
import {
  A2uiPointerError,
  a2uiMessageSurfaceId,
  foldA2uiMessages,
  parsePointer,
  type A2uiComponent,
  type A2uiServerMessage,
  type A2uiSurface,
} from "../../shared/a2ui/surface.ts";
import { IDE_OPEN, ideOpenLineProblem, ideOpenPathProblem } from "../../shared/a2ui/ide-open.ts";
import { analyzeRegex } from "../../shared/a2ui/vendor/regex_subset.ts";
import { sanitizeMediaUrl } from "../../shared/a2ui/vendor/sanitize_media_url.ts";
import { ExpressionParser, type DynamicValue as ParsedExpression } from "../../shared/a2ui/vendor/expression_parser.ts";

export type A2uiErrorCode =
  | "VALIDATION_FAILED"
  | "INVALID_JSON"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MESSAGE"
  | "UNSUPPORTED_CATALOG"
  | "SURFACE_NOT_FOUND"
  | "SURFACE_EXISTS";

export interface A2uiValidationIssue {
  code: A2uiErrorCode;
  surfaceId?: string;
  /** JSON Pointer into the submitted payload. */
  path: string;
  message: string;
}

export type A2uiValidation =
  | { ok: true; messages: A2uiServerMessage[]; surfaces: Map<string, A2uiSurface> }
  | { ok: false; errors: A2uiValidationIssue[] };

export interface A2uiValidationContext {
  /** The stored state of a surface already in this conversation, if any. */
  existingSurface(surfaceId: string): A2uiSurface | undefined;
}

const MAX_ERRORS = 20;
const MAX_CALL_DEPTH = 16;
const ID_PATTERN = /^[^\s\p{Cc}]+$/u;
const SVG_PATH_PATTERN = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/;

class Issues {
  readonly list: A2uiValidationIssue[] = [];
  surfaceId: string | undefined;
  add(path: string, message: string, code: A2uiErrorCode = "VALIDATION_FAILED") {
    if (this.list.length >= MAX_ERRORS) return;
    this.list.push({ code, ...(this.surfaceId ? { surfaceId: this.surfaceId } : {}), path, message });
  }
  get full() {
    return this.list.length >= MAX_ERRORS;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const typeName = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);
const escapeKey = (key: string | number) => String(key).replace(/~/g, "~0").replace(/\//g, "~1");
const at = (path: string, key: string | number) => `${path}/${escapeKey(key)}`;

/** Accepts the forms models actually produce: a JSON string, one message, an
 * array of messages, or `{ "messages": [...] }`. */
export function normalizeA2uiPayload(input: unknown): { ok: true; messages: unknown[] } | { ok: false; errors: A2uiValidationIssue[] } {
  let value = input;
  if (typeof value === "string") {
    if (Buffer.byteLength(value, "utf8") > A2UI_LIMITS.payloadBytes) {
      return { ok: false, errors: [{ code: "PAYLOAD_TOO_LARGE", path: "", message: `The A2UI payload is larger than ${A2UI_LIMITS.payloadBytes} bytes.` }] };
    }
    try {
      value = JSON.parse(value);
    } catch (error) {
      return { ok: false, errors: [{ code: "INVALID_JSON", path: "", message: `The A2UI payload is not valid JSON: ${(error as Error).message}` }] };
    }
  }
  if (isObject(value) && Array.isArray(value.messages) && Object.keys(value).length === 1) value = value.messages;
  const messages = Array.isArray(value) ? value : [value];
  if (messages.length === 0) {
    return { ok: false, errors: [{ code: "VALIDATION_FAILED", path: "", message: "Send at least one A2UI message." }] };
  }
  if (messages.length > A2UI_LIMITS.messagesPerRequest) {
    return { ok: false, errors: [{ code: "PAYLOAD_TOO_LARGE", path: "", message: `Send at most ${A2UI_LIMITS.messagesPerRequest} A2UI messages at once.` }] };
  }
  if (Buffer.byteLength(JSON.stringify(messages), "utf8") > A2UI_LIMITS.payloadBytes) {
    return { ok: false, errors: [{ code: "PAYLOAD_TOO_LARGE", path: "", message: `The A2UI payload is larger than ${A2UI_LIMITS.payloadBytes} bytes.` }] };
  }
  return { ok: true, messages };
}

/** Validate a whole render request, fold it, and check every surface it
 * leaves behind. Only an `ok` result may be stored or shown. */
export function validateA2uiPayload(input: unknown, context: A2uiValidationContext): A2uiValidation {
  const normalized = normalizeA2uiPayload(input);
  if (!normalized.ok) return normalized;
  const issues = new Issues();
  const messages: A2uiServerMessage[] = [];
  const created = new Set<string>();
  const deleted = new Set<string>();
  normalized.messages.forEach((raw, index) => {
    if (issues.full) return;
    issues.surfaceId = undefined;
    const message = validateMessage(raw, `/${index}`, issues);
    if (!message) return;
    const surfaceId = a2uiMessageSurfaceId(message);
    issues.surfaceId = surfaceId;
    // A surfaceId is unique for the conversation's lifetime (the protocol's
    // "renderer lifetime"), deleted surfaces included: an id is never reused.
    const stored = context.existingSurface(surfaceId);
    if ("createSurface" in message) {
      if (created.has(surfaceId) || stored) {
        issues.add(`/${index}/createSurface/surfaceId`, `A surface "${surfaceId}" already exists in this conversation. Use a new surfaceId, or send updateComponents / updateDataModel for "${surfaceId}".`, "SURFACE_EXISTS");
        return;
      }
      created.add(surfaceId);
    } else if (deleted.has(surfaceId) || (!created.has(surfaceId) && (!stored || stored.deleted))) {
      issues.add(`/${index}`, `No live surface "${surfaceId}" exists in this conversation. Send createSurface first.`, "SURFACE_NOT_FOUND");
      return;
    } else if ("deleteSurface" in message) {
      deleted.add(surfaceId);
    }
    messages.push(message);
  });
  if (issues.list.length) return { ok: false, errors: issues.list };

  let surfaces: Map<string, A2uiSurface>;
  try {
    surfaces = foldA2uiMessages(messages, (id) => context.existingSurface(id), A2UI_BASIC_CATALOG_ID);
  } catch (error) {
    const message = error instanceof A2uiPointerError ? error.message : "The data model update could not be applied.";
    return { ok: false, errors: [{ code: "VALIDATION_FAILED", path: "", message }] };
  }
  for (const surface of surfaces.values()) {
    if (surface.deleted) continue;
    issues.surfaceId = surface.surfaceId;
    validateSurfaceStructure(surface, issues);
  }
  return issues.list.length ? { ok: false, errors: issues.list } : { ok: true, messages, surfaces };
}

function validateMessage(raw: unknown, path: string, issues: Issues): A2uiServerMessage | null {
  if (!isObject(raw)) {
    issues.add(path, `Each A2UI message must be an object, not ${typeName(raw)}.`);
    return null;
  }
  if (raw.version !== A2UI_VERSION) {
    issues.add(at(path, "version"), `"version" must be "${A2UI_VERSION}".`);
    return null;
  }
  const bodies = Object.keys(raw).filter((key) => key !== "version");
  if (bodies.length !== 1) {
    issues.add(path, `Each message carries "version" and exactly one of createSurface, updateComponents, updateDataModel or deleteSurface (found ${bodies.length ? bodies.join(", ") : "none"}).`);
    return null;
  }
  const kind = bodies[0]!;
  const body = raw[kind];
  const bodyPath = at(path, kind);
  if (kind === "callRendererFunction" || kind === "agentFunctionResponse") {
    issues.add(bodyPath, `${kind} is not supported by this renderer.`, "UNSUPPORTED_MESSAGE");
    return null;
  }
  if (!["createSurface", "updateComponents", "updateDataModel", "deleteSurface"].includes(kind)) {
    issues.add(bodyPath, `Unknown A2UI message "${kind}".`, "UNSUPPORTED_MESSAGE");
    return null;
  }
  if (!isObject(body)) {
    issues.add(bodyPath, `${kind} must be an object.`);
    return null;
  }
  const surfaceId = body.surfaceId;
  if (!validId(surfaceId, A2UI_LIMITS.surfaceIdLength)) {
    issues.add(at(bodyPath, "surfaceId"), `surfaceId must be a non-empty string of at most ${A2UI_LIMITS.surfaceIdLength} characters without spaces.`);
    return null;
  }
  issues.surfaceId = surfaceId;
  const before = issues.list.length;
  switch (kind) {
    case "createSurface": {
      onlyKeys(body, ["surfaceId", "catalogId", "sendDataModel", "components", "dataModel", "metadata"], bodyPath, issues);
      if (body.catalogId !== undefined && body.catalogId !== A2UI_BASIC_CATALOG_ID) {
        issues.add(at(bodyPath, "catalogId"), `Only the Basic Catalog is supported: catalogId must be "${A2UI_BASIC_CATALOG_ID}".`, "UNSUPPORTED_CATALOG");
      }
      if (body.sendDataModel !== undefined && typeof body.sendDataModel !== "boolean") issues.add(at(bodyPath, "sendDataModel"), "sendDataModel must be a boolean.");
      if (body.components !== undefined) validateComponentList(body.components, at(bodyPath, "components"), issues);
      if (body.dataModel !== undefined) validateDataModel(body.dataModel, at(bodyPath, "dataModel"), issues, true);
      if (body.metadata !== undefined) validateMetadata(body.metadata, at(bodyPath, "metadata"), issues);
      break;
    }
    case "updateComponents":
      onlyKeys(body, ["surfaceId", "components"], bodyPath, issues);
      if (body.components === undefined) issues.add(at(bodyPath, "components"), "updateComponents needs a components array.");
      else validateComponentList(body.components, at(bodyPath, "components"), issues);
      break;
    case "updateDataModel":
      onlyKeys(body, ["surfaceId", "path", "value"], bodyPath, issues);
      if (!("value" in body)) issues.add(at(bodyPath, "value"), "updateDataModel needs a value (null deletes the key at path).");
      if (body.path !== undefined) validatePointer(body.path, at(bodyPath, "path"), issues, true);
      if ((body.path === undefined || body.path === "/" || body.path === "") && body.value !== null && "value" in body && !isObject(body.value)) {
        issues.add(at(bodyPath, "value"), "Replacing the whole data model needs an object value.");
      }
      if ("value" in body) validateDataModel(body.value, at(bodyPath, "value"), issues, false);
      break;
    case "deleteSurface":
      onlyKeys(body, ["surfaceId"], bodyPath, issues);
      break;
  }
  return issues.list.length === before ? (raw as unknown as A2uiServerMessage) : null;
}

function validId(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && ID_PATTERN.test(value);
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, issues: Issues) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) issues.add(at(path, key), `Unknown property "${key}". Allowed: ${allowed.join(", ")}.`);
  }
}

function validateMetadata(value: unknown, path: string, issues: Issues) {
  if (!isObject(value)) return issues.add(path, "metadata must be an object.");
  onlyKeys(value, ["extensions"], path, issues);
  if (value.extensions !== undefined && !isObject(value.extensions)) issues.add(at(path, "extensions"), "extensions must be an object.");
}

function validateDataModel(value: unknown, path: string, issues: Issues, mustBeObject: boolean) {
  if (mustBeObject && !isObject(value)) return issues.add(path, "dataModel must be an object.");
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return issues.add(path, "The data model must be plain JSON.");
  }
  if (serialized !== undefined && Buffer.byteLength(serialized, "utf8") > A2UI_LIMITS.dataModelBytes) {
    issues.add(path, `The data model is larger than ${A2UI_LIMITS.dataModelBytes} bytes.`, "PAYLOAD_TOO_LARGE");
  }
  const forbidden = (node: unknown, nodePath: string): void => {
    if (Array.isArray(node)) return node.forEach((child, i) => forbidden(child, at(nodePath, i)));
    if (!isObject(node)) return;
    for (const [key, child] of Object.entries(node)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") issues.add(at(nodePath, key), `Data model key "${key}" is not allowed.`);
      else forbidden(child, at(nodePath, key));
    }
  };
  forbidden(value, path);
}

function validatePointer(value: unknown, path: string, issues: Issues, absoluteOnly: boolean) {
  if (typeof value !== "string" || value.length > 512) return issues.add(path, "A data path must be a JSON Pointer string of at most 512 characters.");
  if (absoluteOnly && value !== "" && !value.startsWith("/")) return issues.add(path, `Data path "${value}" must start with "/".`);
  try {
    parsePointer(value);
  } catch (error) {
    issues.add(path, (error as Error).message);
  }
}

function validateComponentList(value: unknown, path: string, issues: Issues) {
  if (!Array.isArray(value) || value.length === 0) return issues.add(path, "components must be a non-empty array.");
  if (value.length > A2UI_LIMITS.componentsPerSurface) {
    return issues.add(path, `A surface may have at most ${A2UI_LIMITS.componentsPerSurface} components.`, "PAYLOAD_TOO_LARGE");
  }
  const seen = new Set<string>();
  value.forEach((component, index) => {
    const componentPath = at(path, index);
    validateComponent(component, componentPath, issues);
    if (isObject(component) && typeof component.id === "string") {
      if (seen.has(component.id)) issues.add(at(componentPath, "id"), `Component id "${component.id}" is used twice in this list.`);
      seen.add(component.id);
    }
  });
}

function validateComponent(value: unknown, path: string, issues: Issues) {
  if (!isObject(value)) return issues.add(path, "Each component must be an object.");
  if (!validId(value.id, A2UI_LIMITS.componentIdLength)) {
    issues.add(at(path, "id"), `Component id must be a non-empty string of at most ${A2UI_LIMITS.componentIdLength} characters without spaces.`);
  }
  const type = value.component;
  const spec = typeof type === "string" ? A2UI_COMPONENTS[type] : undefined;
  if (!spec) {
    return issues.add(at(path, "component"), `Unknown component "${String(type)}". The Basic Catalog has: ${Object.keys(A2UI_COMPONENTS).join(", ")}.`);
  }
  const allowed = [...A2UI_COMMON_COMPONENT_KEYS, ...(spec.checkable ? ["@checks"] : []), ...Object.keys(spec.props)];
  onlyKeys(value, allowed, path, issues);
  for (const key of spec.required) {
    if (!(key in value)) issues.add(at(path, key), `${String(type)} requires "${key}".`);
  }
  for (const [key, kind] of Object.entries(spec.props)) {
    if (key in value) validateProp(value[key], kind, at(path, key), issues);
  }
  if (value["@catalogId"] !== undefined && value["@catalogId"] !== A2UI_BASIC_CATALOG_ID) {
    issues.add(at(path, "@catalogId"), "Only the Basic Catalog is supported.", "UNSUPPORTED_CATALOG");
  }
  if (value["@accessibility"] !== undefined) validateAccessibility(value["@accessibility"], at(path, "@accessibility"), issues);
  if (value["@metadata"] !== undefined) validateMetadata(value["@metadata"], at(path, "@metadata"), issues);
  if (value["@checks"] !== undefined) validateChecks(value["@checks"], at(path, "@checks"), issues);
  if (type === "Slider" && typeof value.max === "number" && typeof (value.min ?? 0) === "number" && Number(value.min ?? 0) >= value.max) {
    issues.add(at(path, "max"), "Slider max must be greater than min.");
  }
}

function validateAccessibility(value: unknown, path: string, issues: Issues) {
  if (!isObject(value)) return issues.add(path, "@accessibility must be an object.");
  onlyKeys(value, ["label", "description", "live", "hidden"], path, issues);
  if (value.label !== undefined) validateProp(value.label, { kind: "dstring" }, at(path, "label"), issues);
  if (value.description !== undefined) validateProp(value.description, { kind: "dstring" }, at(path, "description"), issues);
  if (value.live !== undefined) validateProp(value.live, { kind: "enum", values: ["off", "polite", "assertive"] }, at(path, "live"), issues);
  if (value.hidden !== undefined) validateProp(value.hidden, { kind: "dbool" }, at(path, "hidden"), issues);
}

function validateChecks(value: unknown, path: string, issues: Issues) {
  if (!Array.isArray(value)) return issues.add(path, "@checks must be an array.");
  value.forEach((rule, index) => {
    const rulePath = at(path, index);
    if (!isObject(rule)) return issues.add(rulePath, "Each check must be an object with a condition.");
    onlyKeys(rule, ["condition", "message"], rulePath, issues);
    if (!("condition" in rule)) issues.add(at(rulePath, "condition"), "A check needs a condition.");
    else if (isBinding(rule.condition)) validateBinding(rule.condition, at(rulePath, "condition"), issues);
    else if (isCall(rule.condition)) validateCall(rule.condition, at(rulePath, "condition"), issues, 0, false);
    else issues.add(at(rulePath, "condition"), "A check condition must be a {\"@path\"} binding or a {\"@call\"} function call.");
    if (rule.message !== undefined && typeof rule.message !== "string") issues.add(at(rulePath, "message"), "A check message must be a string.");
  });
}

const isBinding = (value: unknown): value is Record<string, unknown> => isObject(value) && "@path" in value;
const isCall = (value: unknown): value is Record<string, unknown> => isObject(value) && "@call" in value;

function validateBinding(value: Record<string, unknown>, path: string, issues: Issues) {
  onlyKeys(value, ["@path"], path, issues);
  validatePointer(value["@path"], at(path, "@path"), issues, false);
}

function validateCall(value: Record<string, unknown>, path: string, issues: Issues, depth: number, allowVoid: boolean) {
  if (depth > MAX_CALL_DEPTH) return issues.add(path, "Function calls are nested too deeply.");
  onlyKeys(value, ["@call", "args", "catalogId"], path, issues);
  const name = value["@call"];
  const spec = typeof name === "string" ? A2UI_FUNCTIONS[name] : undefined;
  if (!spec) {
    return issues.add(at(path, "@call"), `Unknown function "${String(name)}". The Basic Catalog has: ${Object.keys(A2UI_FUNCTIONS).join(", ")}.`);
  }
  if (value.catalogId !== undefined && value.catalogId !== A2UI_BASIC_CATALOG_ID) {
    issues.add(at(path, "catalogId"), "Only the Basic Catalog is supported.", "UNSUPPORTED_CATALOG");
  }
  if (spec.returns === "void" && !allowVoid) {
    return issues.add(at(path, "@call"), `${String(name)} has no value; use it only as a Button action's functionCall.`);
  }
  const args = value.args ?? {};
  if (!isObject(args)) return issues.add(at(path, "args"), "args must be an object.");
  onlyKeys(args, Object.keys(spec.args), at(path, "args"), issues);
  for (const key of spec.required) {
    if (!(key in args)) issues.add(at(at(path, "args"), key), `${String(name)} requires args.${key}.`);
  }
  if (spec.anyOf && !spec.anyOf.some((key) => key in args)) {
    issues.add(at(path, "args"), `${String(name)} needs at least one of ${spec.anyOf.join(" or ")}.`);
  }
  for (const [key, kind] of Object.entries(spec.args)) {
    if (!(key in args)) continue;
    const argPath = at(at(path, "args"), key);
    const arg = args[key];
    if (kind.kind === "regexPattern") {
      if (typeof arg !== "string") issues.add(argPath, "pattern must be a string literal.");
      else {
        const analysis = analyzeRegex(arg);
        if (!analysis.ok) issues.add(argPath, `Unsupported or unsafe regex: ${analysis.detail}.`);
      }
    } else if (kind.kind === "boolList") {
      if (!Array.isArray(arg) || arg.length < 2) issues.add(argPath, "values must be an array of at least two booleans, bindings or calls.");
      else arg.forEach((item, index) => validateProp(item, { kind: "dbool" }, at(argPath, index), issues, depth + 1));
    } else if (kind.kind === "url") {
      if (typeof arg === "string") {
        if (!/^https?:\/\/[^\s/]+/i.test(arg.trim())) issues.add(argPath, "openUrl only opens absolute http:// or https:// URLs.");
      } else if (isBinding(arg)) validateBinding(arg, argPath, issues);
      else if (isCall(arg)) validateCall(arg, argPath, issues, depth + 1, false);
      else issues.add(argPath, "url must be a string, a binding or a function call.");
    } else if (kind.kind === "idePath") {
      if (typeof arg === "string") {
        const problem = ideOpenPathProblem(arg);
        if (problem) issues.add(argPath, `${IDE_OPEN} ${problem}`);
      } else if (isBinding(arg)) validateBinding(arg, argPath, issues);
      else if (isCall(arg)) validateCall(arg, argPath, issues, depth + 1, false);
      else issues.add(argPath, "path must be a string, a binding or a function call.");
    } else {
      validateProp(arg, kind, argPath, issues, depth + 1);
    }
  }
  if (name === IDE_OPEN && typeof args.line === "number") {
    const problem = ideOpenLineProblem(args.line);
    if (problem) issues.add(at(at(path, "args"), "line"), `${IDE_OPEN} ${problem}`);
  }
  if (name === "formatString" && typeof args.value === "string") validateTemplate(args.value, at(at(path, "args"), "value"), issues);
}

/** formatString templates are parsed (never evaluated) so a malformed one,
 * or one calling an unknown function, is refused before anyone renders it. */
function validateTemplate(template: string, path: string, issues: Issues) {
  let parts: ParsedExpression[];
  try {
    parts = new ExpressionParser().parse(template);
  } catch (error) {
    return issues.add(path, `formatString template: ${(error as Error).message}`);
  }
  const visit = (part: unknown) => {
    if (!isObject(part)) return;
    if (typeof part.call === "string") {
      const spec = A2UI_FUNCTIONS[part.call];
      if (!spec || spec.returns === "void") issues.add(path, `formatString template calls unknown function "${part.call}".`);
      if (isObject(part.args)) Object.values(part.args).forEach(visit);
    } else if (typeof part.path === "string") {
      try {
        parsePointer(part.path);
      } catch (error) {
        issues.add(path, `formatString template: ${(error as Error).message}`);
      }
    }
  };
  parts.forEach(visit);
}

function validateProp(value: unknown, kind: A2uiPropKind, path: string, issues: Issues, depth = 0): void {
  const dynamic = (literalOk: boolean, expected: string) => {
    if (literalOk) return;
    if (isBinding(value)) return validateBinding(value, path, issues);
    if (isCall(value)) return validateCall(value, path, issues, depth + 1, false);
    issues.add(path, `Expected ${expected}, a {"@path"} binding or a {"@call"} function call; got ${typeName(value)}.`);
  };
  switch (kind.kind) {
    case "dstring":
      dynamic(typeof value === "string", "a string");
      if (kind.media && typeof value === "string" && sanitizeMediaUrl(value) === undefined) {
        issues.add(path, "Media URLs must be http(s)://host/…, a data: URL, or a same-host relative path.");
      }
      return;
    case "dnumber":
      return dynamic(typeof value === "number" && Number.isFinite(value), "a number");
    case "dbool":
      return dynamic(typeof value === "boolean", "a boolean");
    case "dstrlist":
      return dynamic(Array.isArray(value) && value.every((item) => typeof item === "string"), "an array of strings");
    case "dvalue": {
      if (isBinding(value) || isCall(value)) return dynamic(false, "a value");
      if (isObject(value) && Object.keys(value).some((key) => /^@([^@]|$)/.test(key))) {
        return issues.add(path, "A literal object may not have keys starting with \"@\".");
      }
      return;
    }
    case "enum":
      if (typeof value !== "string" || !kind.values.includes(value)) issues.add(path, `Must be one of: ${kind.values.join(", ")}.`);
      return;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) issues.add(path, "Must be a number.");
      return;
    case "integer":
      if (typeof value !== "number" || !Number.isInteger(value) || (kind.min !== undefined && value < kind.min)) {
        issues.add(path, `Must be an integer${kind.min !== undefined ? ` >= ${kind.min}` : ""}.`);
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") issues.add(path, "Must be a boolean.");
      return;
    case "string":
      if (typeof value !== "string") issues.add(path, "Must be a string.");
      return;
    case "child":
      if (!validId(value, A2UI_LIMITS.componentIdLength)) issues.add(path, "Must be the id (string) of another component.");
      return;
    case "children": {
      if (Array.isArray(value)) {
        value.forEach((child, index) => {
          if (!validId(child, A2UI_LIMITS.componentIdLength)) issues.add(at(path, index), "Children are component ids (strings); components cannot be defined inline.");
        });
        return;
      }
      if (isObject(value)) {
        onlyKeys(value, ["componentId", "path"], path, issues);
        if (!validId(value.componentId, A2UI_LIMITS.componentIdLength)) issues.add(at(path, "componentId"), "A template needs the componentId to repeat.");
        validatePointer(value.path, at(path, "path"), issues, false);
        return;
      }
      return issues.add(path, "children must be an array of component ids or a {componentId, path} template.");
    }
    case "action": {
      if (!isObject(value)) return issues.add(path, "action must be {\"event\": {...}} or {\"functionCall\": {...}}.");
      const keys = Object.keys(value);
      if (keys.length !== 1 || (keys[0] !== "event" && keys[0] !== "functionCall")) {
        return issues.add(path, "action must have exactly one of \"event\" or \"functionCall\".");
      }
      if (keys[0] === "functionCall") {
        if (!isCall(value.functionCall)) return issues.add(at(path, "functionCall"), "functionCall must be a {\"@call\"} function call.");
        return validateCall(value.functionCall, at(path, "functionCall"), issues, depth + 1, true);
      }
      const event = value.event;
      const eventPath = at(path, "event");
      if (!isObject(event)) return issues.add(eventPath, "event must be an object with a name.");
      onlyKeys(event, ["name", "userMessage", "context"], eventPath, issues);
      if (typeof event.name !== "string" || !event.name.trim() || event.name.length > 64) {
        issues.add(at(eventPath, "name"), "event.name must be a non-empty string of at most 64 characters.");
      } else if (event.name === IDE_OPEN) {
        issues.add(at(eventPath, "name"), `${IDE_OPEN} runs in the IDE, not as an event: use {"functionCall": {"@call": "${IDE_OPEN}", "args": {"path", "line"}}}.`);
      }
      if (event.userMessage !== undefined) validateProp(event.userMessage, { kind: "dstring" }, at(eventPath, "userMessage"), issues, depth + 1);
      if (event.context !== undefined) {
        if (!isObject(event.context)) issues.add(at(eventPath, "context"), "event.context must be an object.");
        else for (const [key, item] of Object.entries(event.context)) validateProp(item, { kind: "dvalue" }, at(at(eventPath, "context"), key), issues, depth + 1);
      }
      return;
    }
    case "tabs":
      if (!Array.isArray(value) || value.length === 0) return issues.add(path, "tabs must be a non-empty array of {title, child}.");
      value.forEach((tab, index) => {
        const tabPath = at(path, index);
        if (!isObject(tab)) return issues.add(tabPath, "Each tab must be {title, child}.");
        onlyKeys(tab, ["title", "child"], tabPath, issues);
        validateProp(tab.title, { kind: "dstring" }, at(tabPath, "title"), issues, depth);
        validateProp(tab.child, { kind: "child" }, at(tabPath, "child"), issues, depth);
      });
      return;
    case "options":
      if (!Array.isArray(value) || value.length === 0) return issues.add(path, "options must be a non-empty array of {label, value}.");
      value.forEach((option, index) => {
        const optionPath = at(path, index);
        if (!isObject(option)) return issues.add(optionPath, "Each option must be {label, value}.");
        onlyKeys(option, ["label", "value"], optionPath, issues);
        validateProp(option.label, { kind: "dstring" }, at(optionPath, "label"), issues, depth);
        if (typeof option.value !== "string") issues.add(at(optionPath, "value"), "An option value must be a string.");
      });
      return;
    case "icon":
      if (typeof value === "string") {
        if (!(A2UI_ICON_NAMES as readonly string[]).includes(value)) issues.add(path, `Unknown icon "${value}". Use one of the Basic Catalog icon names.`);
        return;
      }
      if (isBinding(value)) return validateBinding(value, path, issues);
      if (isObject(value) && "svgPath" in value) {
        onlyKeys(value, ["svgPath"], path, issues);
        const svgPath = value.svgPath;
        if (typeof svgPath === "string") {
          if (svgPath.length > 4096 || !SVG_PATH_PATTERN.test(svgPath)) issues.add(at(path, "svgPath"), "svgPath must be SVG path data (commands and numbers only), at most 4096 characters.");
        } else validateProp(svgPath, { kind: "dstring" }, at(path, "svgPath"), issues, depth);
        return;
      }
      return issues.add(path, "Icon name must be a catalog icon name, {\"svgPath\"} or a {\"@path\"} binding.");
  }
}

/** After folding: a root exists, every referenced child exists, the tree has
 * no cycles and stays within the depth limit. */
export function validateSurfaceStructure(surface: A2uiSurface, issues = new Issues()): A2uiValidationIssue[] {
  issues.surfaceId = surface.surfaceId;
  const byId = new Map<string, A2uiComponent>();
  for (const component of surface.components) byId.set(component.id, component);
  if (surface.components.length > A2UI_LIMITS.componentsPerSurface) {
    issues.add("", `A surface may have at most ${A2UI_LIMITS.componentsPerSurface} components.`, "PAYLOAD_TOO_LARGE");
  }
  if (Buffer.byteLength(JSON.stringify(surface.dataModel), "utf8") > A2UI_LIMITS.dataModelBytes) {
    issues.add("", `The data model is larger than ${A2UI_LIMITS.dataModelBytes} bytes.`, "PAYLOAD_TOO_LARGE");
  }
  if (!byId.has("root")) {
    issues.add("", `Surface "${surface.surfaceId}" has no component with id "root". Every surface needs one.`);
    return issues.list;
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const walk = (id: string, depth: number, from: string) => {
    if (issues.full) return;
    const component = byId.get(id);
    if (!component) return issues.add("", `Component "${from}" refers to "${id}", which does not exist.`);
    if (visiting.has(id)) return issues.add("", `Component "${id}" contains itself (a cycle through "${from}").`);
    if (done.has(id)) return;
    if (depth > A2UI_LIMITS.treeDepth) return issues.add("", `The component tree is deeper than ${A2UI_LIMITS.treeDepth} levels.`);
    visiting.add(id);
    for (const child of childIds(component)) walk(child, depth + 1, id);
    visiting.delete(id);
    done.add(id);
  };
  walk("root", 0, "root");
  return issues.list;
}

/** Every component id a component refers to (children, templates, tabs, modal). */
export function childIds(component: A2uiComponent): string[] {
  const ids: string[] = [];
  const children = component.children;
  if (Array.isArray(children)) ids.push(...children.filter((child): child is string => typeof child === "string"));
  else if (isObject(children) && typeof children.componentId === "string") ids.push(children.componentId);
  for (const key of ["child", "trigger", "content"]) {
    if (typeof component[key] === "string") ids.push(component[key] as string);
  }
  if (Array.isArray(component.tabs)) {
    for (const tab of component.tabs) if (isObject(tab) && typeof tab.child === "string") ids.push(tab.child);
  }
  return ids;
}

/** The refusal a model reads: the protocol's error messages plus one line on
 * how to fix and resend. */
export function a2uiErrorReport(errors: A2uiValidationIssue[]): string {
  const envelopes = errors.map((error) => ({ version: A2UI_VERSION, error }));
  return [
    "A2UI_VALIDATION_FAILED: the surface was not rendered. Fix every error below and send the corrected messages again in this turn.",
    JSON.stringify(envelopes, null, 1),
  ].join("\n");
}
