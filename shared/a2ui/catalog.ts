// The A2UI v1.0 Basic Catalog, as data both sides read: the server validates
// agent payloads against it (server/a2ui/validator.ts) and the renderer
// (src/components/a2ui/) draws exactly these components and evaluates exactly
// these functions. Transcribed from the official catalog
// (a2ui-project/a2ui catalogs/basic/v1/catalog.json, protocolVersion 1.0);
// anything not listed here is refused, never rendered.

export const A2UI_VERSION = "1.0";
export const A2UI_BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

/** How one property is checked. `d*` kinds are the catalog's Dynamic* types:
 * a literal, a {"@path"} data binding, or a {"@call"} function call. */
export type A2uiPropKind =
  | { kind: "dstring"; media?: boolean }
  | { kind: "dnumber" }
  | { kind: "dbool" }
  | { kind: "dstrlist" }
  | { kind: "dvalue" }
  | { kind: "enum"; values: readonly string[] }
  | { kind: "number" }
  | { kind: "integer"; min?: number }
  | { kind: "boolean" }
  | { kind: "string" }
  | { kind: "child" }
  | { kind: "children" }
  | { kind: "action" }
  | { kind: "tabs" }
  | { kind: "options" }
  | { kind: "icon" };

export interface A2uiComponentSpec {
  props: Record<string, A2uiPropKind>;
  required: readonly string[];
  /** Supports renderer-side `@checks` (catalog `Checkable`). */
  checkable?: boolean;
}

const dstring: A2uiPropKind = { kind: "dstring" };
const media: A2uiPropKind = { kind: "dstring", media: true };
const weight: A2uiPropKind = { kind: "number" };
const enumOf = (...values: string[]): A2uiPropKind => ({ kind: "enum", values });
const JUSTIFY = enumOf("start", "center", "end", "spaceBetween", "spaceAround", "spaceEvenly", "stretch");
const ALIGN = enumOf("start", "center", "end", "stretch");

export const A2UI_ICON_NAMES = [
  "accountCircle", "add", "arrowBack", "arrowForward", "attachFile", "calendarToday", "call", "camera", "check",
  "close", "delete", "download", "edit", "event", "error", "fastForward", "favorite", "favoriteOff", "folder",
  "help", "home", "info", "locationOn", "lock", "lockOpen", "mail", "menu", "moreVert", "moreHoriz",
  "notificationsOff", "notifications", "pause", "payment", "person", "phone", "photo", "play", "print",
  "refresh", "rewind", "search", "send", "settings", "share", "shoppingCart", "skipNext", "skipPrevious",
  "star", "starHalf", "starOff", "stop", "upload", "visibility", "visibilityOff", "volumeDown", "volumeMute",
  "volumeOff", "volumeUp", "warning",
] as const;
export type A2uiIconName = (typeof A2UI_ICON_NAMES)[number];

export const A2UI_COMPONENTS: Record<string, A2uiComponentSpec> = {
  Text: { props: { text: dstring, variant: enumOf("caption", "body"), weight }, required: ["text"] },
  Image: {
    props: {
      url: media, description: dstring,
      fit: enumOf("contain", "cover", "fill", "none", "scaleDown"),
      variant: enumOf("icon", "avatar", "smallFeature", "mediumFeature", "largeFeature", "header"),
      weight,
    },
    required: ["url"],
  },
  Icon: { props: { name: { kind: "icon" }, weight }, required: ["name"] },
  Video: { props: { url: media, posterUrl: media, weight }, required: ["url"] },
  AudioPlayer: { props: { url: media, description: dstring, weight }, required: ["url"] },
  Row: { props: { children: { kind: "children" }, justify: JUSTIFY, align: ALIGN, weight }, required: ["children"] },
  Column: { props: { children: { kind: "children" }, justify: JUSTIFY, align: ALIGN, weight }, required: ["children"] },
  List: {
    props: { children: { kind: "children" }, direction: enumOf("vertical", "horizontal"), align: ALIGN, weight },
    required: ["children"],
  },
  Card: { props: { child: { kind: "child" }, weight }, required: ["child"] },
  Tabs: { props: { tabs: { kind: "tabs" }, weight }, required: ["tabs"] },
  Modal: { props: { trigger: { kind: "child" }, content: { kind: "child" }, weight }, required: ["trigger", "content"] },
  Divider: { props: { axis: enumOf("horizontal", "vertical"), weight }, required: [] },
  Button: {
    props: { child: { kind: "child" }, variant: enumOf("default", "primary", "borderless"), action: { kind: "action" }, weight },
    required: ["child", "action"],
    checkable: true,
  },
  TextField: {
    props: { label: dstring, value: dstring, placeholder: dstring, variant: enumOf("longText", "number", "shortText", "obscured"), weight },
    required: ["label", "value"],
    checkable: true,
  },
  CheckBox: { props: { label: dstring, value: { kind: "dbool" }, weight }, required: ["label", "value"], checkable: true },
  ChoicePicker: {
    props: {
      label: dstring,
      variant: enumOf("multipleSelection", "mutuallyExclusive"),
      options: { kind: "options" },
      value: { kind: "dstrlist" },
      displayStyle: enumOf("checkbox", "chips"),
      filterable: { kind: "boolean" },
      weight,
    },
    required: ["options", "value"],
    checkable: true,
  },
  Slider: {
    props: { label: dstring, min: { kind: "number" }, max: { kind: "number" }, value: { kind: "dnumber" }, steps: { kind: "integer", min: 1 }, weight },
    required: ["value", "max"],
    checkable: true,
  },
  DateTimeInput: {
    props: {
      value: dstring, enableDate: { kind: "boolean" }, enableTime: { kind: "boolean" },
      min: dstring, max: dstring, label: dstring, weight,
    },
    required: ["value"],
    checkable: true,
  },
};

/** Properties every component may carry besides its catalog ones. */
export const A2UI_COMMON_COMPONENT_KEYS = ["id", "component", "@catalogId", "@accessibility", "@metadata"] as const;

export interface A2uiFunctionSpec {
  args: Record<string, A2uiPropKind | { kind: "regexPattern" } | { kind: "boolList" } | { kind: "url" } | { kind: "idePath" }>;
  required: readonly string[];
  /** The args object must name at least one of these. */
  anyOf?: readonly string[];
  returns: "boolean" | "string" | "void" | "number";
}

export const A2UI_FUNCTIONS: Record<string, A2uiFunctionSpec> = {
  required: { args: { value: { kind: "dvalue" } }, required: ["value"], returns: "boolean" },
  regex: { args: { value: dstring, pattern: { kind: "regexPattern" } }, required: ["value", "pattern"], returns: "boolean" },
  length: {
    args: { value: dstring, min: { kind: "integer", min: 0 }, max: { kind: "integer", min: 0 } },
    required: ["value"], anyOf: ["min", "max"], returns: "boolean",
  },
  numeric: {
    args: { value: { kind: "dnumber" }, min: { kind: "number" }, max: { kind: "number" } },
    required: ["value"], anyOf: ["min", "max"], returns: "boolean",
  },
  email: { args: { value: dstring }, required: ["value"], returns: "boolean" },
  formatString: { args: { value: dstring }, required: ["value"], returns: "string" },
  formatNumber: {
    args: { value: { kind: "dnumber" }, decimals: { kind: "dnumber" }, grouping: { kind: "dbool" } },
    required: ["value"], returns: "string",
  },
  formatCurrency: {
    args: { value: { kind: "dnumber" }, currency: dstring, decimals: { kind: "dnumber" }, grouping: { kind: "dbool" } },
    required: ["currency", "value"], returns: "string",
  },
  formatDate: { args: { value: { kind: "dvalue" }, format: dstring }, required: ["format", "value"], returns: "string" },
  pluralize: {
    args: { value: { kind: "dnumber" }, zero: dstring, one: dstring, two: dstring, few: dstring, many: dstring, other: dstring },
    required: ["value", "other"], returns: "string",
  },
  openUrl: { args: { url: { kind: "url" } }, required: ["url"], returns: "void" },
  and: { args: { values: { kind: "boolList" } }, required: ["values"], returns: "boolean" },
  or: { args: { values: { kind: "boolList" } }, required: ["values"], returns: "boolean" },
  not: { args: { value: { kind: "dbool" } }, required: ["value"], returns: "boolean" },
  "@index": { args: { offset: { kind: "dnumber" } }, required: [], returns: "number" },
  // ASTER extension, not in the Basic Catalog: open a workspace file at a
  // line in the ASTER IDE (shared/a2ui/ide-open.ts). Client-side only.
  "ide.open": { args: { path: { kind: "idePath" }, line: { kind: "dnumber" } }, required: ["path"], returns: "void" },
};

/** Size limits ASTER puts on one surface. The protocol sets none; these keep a
 * runaway model from writing a multi-megabyte transcript row. */
export const A2UI_LIMITS = {
  /** Serialized bytes of one render request (all of its messages). */
  payloadBytes: 128 * 1024,
  messagesPerRequest: 20,
  componentsPerSurface: 200,
  /** Serialized bytes of a surface's data model. */
  dataModelBytes: 64 * 1024,
  /** Nesting depth of the component tree from root. */
  treeDepth: 32,
  surfaceIdLength: 64,
  componentIdLength: 64,
  /** Template expansions a single List/Row/Column may draw. */
  templateItems: 200,
} as const;
