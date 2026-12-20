/**
 * The runtime half of the built-ins: what the parser and evaluator call, with no Zod.
 * Descriptions and schemas for prompts and JSON Schema live in `builtins.ts`.
 */

import { ownValue } from "./data";
import type { ActionStep, CallDef, ParamMap } from "./types";

/**
 * Resolve a field path on a data value: "state.name" → obj.state.name. Reads own fields
 * only, so a model-written path such as "constructor" finds nothing.
 */
function resolveField(obj: unknown, path: string): unknown {
  if (!path || obj == null) return undefined;
  let cur: unknown = obj;
  for (const p of path.split(".")) {
    if (cur == null) return undefined;
    cur = ownValue(cur as Record<string, unknown>, p);
  }
  return cur;
}

export function toNumber(val: unknown): number {
  if (typeof val === "number") return val;
  if (typeof val === "string") {
    const n = Number(val);
    return isNaN(n) ? 0 : n;
  }
  if (typeof val === "boolean") return val ? 1 : 0;
  return 0;
}

const sumOf = (arr: unknown[]) => arr.reduce((a: number, b: unknown) => a + toNumber(b), 0);
/** Applies a numeric function to a number, or to each element of a list (nested lists too). */
const elementwise = (value: unknown, fn: (n: number) => number): number | number[] =>
  Array.isArray(value)
    ? (value.map((item) => elementwise(item, fn)) as number[])
    : fn(toNumber(value));

const isNumeric = (v: unknown) =>
  typeof v === "number" || (typeof v === "string" && !isNaN(Number(v)) && v !== "");

/** A built-in function at runtime. A lazy one (@Each) has no `fn`: the evaluator runs it on raw args. */
export interface BuiltinFunctionImpl {
  name: string;
  /** Param names in call order: @Sort(items, "price") → fn({array: items, field: "price"}) */
  params: readonly string[];
  fn?: (args: any) => unknown;
  lazy?: true;
}

const functions: BuiltinFunctionImpl[] = [
  {
    name: "Count",
    params: ["array"],
    fn: ({ array }) => (Array.isArray(array) ? array.length : 0),
  },
  {
    name: "First",
    params: ["array"],
    fn: ({ array }) => (Array.isArray(array) ? (array[0] ?? null) : null),
  },
  {
    name: "Last",
    params: ["array"],
    fn: ({ array }) => (Array.isArray(array) ? (array[array.length - 1] ?? null) : null),
  },
  {
    name: "Sum",
    params: ["numbers"],
    fn: ({ numbers }) => (Array.isArray(numbers) ? sumOf(numbers) : 0),
  },
  {
    name: "Avg",
    params: ["numbers"],
    fn: ({ numbers }) =>
      Array.isArray(numbers) && numbers.length ? sumOf(numbers) / numbers.length : 0,
  },
  {
    name: "Min",
    params: ["numbers"],
    fn: ({ numbers }) =>
      Array.isArray(numbers) && numbers.length
        ? numbers.reduce(
            (acc: number, b: unknown) => Math.min(acc, toNumber(b)),
            toNumber(numbers[0]),
          )
        : 0,
  },
  {
    name: "Max",
    params: ["numbers"],
    fn: ({ numbers }) =>
      Array.isArray(numbers) && numbers.length
        ? numbers.reduce(
            (acc: number, b: unknown) => Math.max(acc, toNumber(b)),
            toNumber(numbers[0]),
          )
        : 0,
  },
  {
    name: "Sort",
    params: ["array", "field", "direction"],
    fn: ({ array, field, direction }) => {
      if (!Array.isArray(array)) return array;
      const f = String(field ?? "");
      const desc = String(direction ?? "asc") === "desc";
      return [...array].sort((a: unknown, b: unknown) => {
        const av = f ? resolveField(a, f) : a;
        const bv = f ? resolveField(b, f) : b;
        if (isNumeric(av) && isNumeric(bv)) {
          const diff = toNumber(av) - toNumber(bv);
          return desc ? -diff : diff;
        }
        const cmp = String(av ?? "").localeCompare(String(bv ?? ""));
        return desc ? -cmp : cmp;
      });
    },
  },
  {
    name: "Filter",
    params: ["array", "field", "operator", "value"],
    fn: ({ array, field, operator, value }) => {
      if (!Array.isArray(array)) return [];
      const f = String(field ?? "");
      const o = String(operator ?? "==");
      return array.filter((item: unknown) => {
        const v = f ? resolveField(item, f) : item;
        switch (o) {
          case "==":
            return v == value;
          case "!=":
            return v != value;
          case ">":
            return toNumber(v) > toNumber(value);
          case "<":
            return toNumber(v) < toNumber(value);
          case ">=":
            return toNumber(v) >= toNumber(value);
          case "<=":
            return toNumber(v) <= toNumber(value);
          case "contains":
            return String(v ?? "").includes(String(value ?? ""));
          default:
            return false;
        }
      });
    },
  },
  {
    name: "Round",
    params: ["number", "decimals"],
    fn: ({ number, decimals }) => {
      const d = decimals != null ? toNumber(decimals) : 0;
      const factor = Math.pow(10, d);
      return elementwise(number, (n) => Math.round(n * factor) / factor);
    },
  },
  { name: "Abs", params: ["number"], fn: ({ number }) => elementwise(number, Math.abs) },
  { name: "Floor", params: ["number"], fn: ({ number }) => elementwise(number, Math.floor) },
  { name: "Ceil", params: ["number"], fn: ({ number }) => elementwise(number, Math.ceil) },
  { name: "Each", params: ["array", "varName", "template"], lazy: true },
];

/** The built-in functions by name, in prompt order. */
export const BUILTIN_FUNCTIONS: ReadonlyMap<string, BuiltinFunctionImpl> = new Map(
  functions.map((f) => [f.name, f]),
);

/** Maps parser-level action step names → runtime step type values. Single source of truth. */
export const ACTION_STEPS = {
  Run: "run",
  ToAssistant: "continue_conversation",
  OpenUrl: "open_url",
  Set: "set",
  Reset: "reset",
} as const;

/** A built-in step at runtime: `step` builds it from coerced args; a lazy one reads raw args. */
export interface BuiltinStepImpl {
  name: string;
  params: readonly string[];
  step?: (args: any) => ActionStep;
  lazy?: true;
}

const steps: BuiltinStepImpl[] = [
  { name: "Run", params: ["ref"], lazy: true },
  {
    name: "ToAssistant",
    params: ["message", "context"],
    // The context may be any value and is passed through unchanged; null means none
    step: ({ message, context }) => ({
      type: ACTION_STEPS.ToAssistant,
      message: String(message ?? ""),
      context: context ?? undefined,
    }),
  },
  {
    name: "OpenUrl",
    params: ["url"],
    step: ({ url }) => ({ type: ACTION_STEPS.OpenUrl, url: String(url ?? "") }),
  },
  { name: "Set", params: ["variable", "value"], lazy: true },
  { name: "Reset", params: ["variable"], lazy: true },
];

/** The built-in steps by name, in prompt order. */
export const BUILTIN_STEP_IMPLS: ReadonlyMap<string, BuiltinStepImpl> = new Map(
  steps.map((s) => [s.name, s]),
);

/** Names of the action `$defs` every library carries (ACTION_DEFS in builtins.ts). */
export const ACTION_DEF_NAMES: readonly string[] = ["ActionExpression", "OpenUrl", "ToAssistant"];

const callDef = (kind: CallDef["kind"], def: BuiltinFunctionImpl | BuiltinStepImpl): CallDef => ({
  kind,
  params: def.params.map((name) => ({ name, required: false })),
  builtin: true,
  ...(def.lazy ? { lazy: true } : {}),
});

/** The built-in functions, steps and Action: the base of every library's call registry. */
export const BUILTIN_CALLS: ReadonlyMap<string, CallDef> = new Map([
  ...functions.map((f) => [f.name, callDef("function", f)] as const),
  ...steps.map((s) => [s.name, callDef("action", s)] as const),
  [
    "Action",
    { kind: "action", params: [{ name: "steps", required: true }], builtin: true, lazy: true },
  ],
]);

// getCallDefs(cat).get("Percent") -> the library's @Percent; no cat -> built-ins only
export function getCallDefs(cat: ParamMap | undefined): ReadonlyMap<string, CallDef> {
  return cat?.callDefs ?? BUILTIN_CALLS;
}

/** True for a built-in function, step, or Action (not a component). */
export function isBuiltin(name: string): boolean {
  return BUILTIN_CALLS.has(name);
}

/** True for a step call: a built-in step, Action, or one of `actions`. */
export function isStep(name: string, actions?: object): boolean {
  return (
    BUILTIN_CALLS.get(name)?.kind === "action" ||
    (!!actions && Object.prototype.hasOwnProperty.call(actions, name))
  );
}

/** Reserved statement-level call names — not builtins, not components */
export const RESERVED_CALLS = { Query: "Query", Mutation: "Mutation" } as const;

const RESERVED_CALL_NAMES: ReadonlySet<string> = new Set(Object.values(RESERVED_CALLS));

/** Check if a name is a reserved statement call (Query, Mutation) */
export function isReservedCall(name: string): boolean {
  return RESERVED_CALL_NAMES.has(name);
}
