/**
 * Built-in functions and action steps (defined like library ones), and reserved calls.
 * The Zod half: descriptions and schemas for prompts and JSON Schema. What runs lives in
 * `builtin-calls.ts`, which the parser and evaluator import without Zod.
 */

import { z } from "zod/v4";
import {
  defineAction,
  defineFunction,
  type DefinedAction,
  type DefinedFunction,
} from "../functions";
import { actionRef, tagPromptName } from "../signature";
import {
  BUILTIN_FUNCTIONS,
  BUILTIN_STEP_IMPLS,
  type BuiltinFunctionImpl,
  type BuiltinStepImpl,
} from "./builtin-calls";
import type { ActionStep } from "./types";

export {
  ACTION_STEPS,
  BUILTIN_CALLS,
  getCallDefs,
  isBuiltin,
  isReservedCall,
  isStep,
  RESERVED_CALLS,
  toNumber,
} from "./builtin-calls";

const numberOrList = () => z.union([z.number(), z.array(z.number())]);
const array = () => z.array(z.any());
const numbers = () => z.object({ numbers: z.array(z.number()) });

/** A built-in function. A lazy one (@Each) has no `fn`: the evaluator runs it on raw args. */
export type BuiltinFunction = Omit<DefinedFunction<any, any>, "fn"> & {
  fn?: (args: any) => unknown;
  lazy?: true;
};

function runtimeOf<T extends BuiltinFunctionImpl | BuiltinStepImpl>(
  impls: ReadonlyMap<string, T>,
  name: string,
): T {
  const impl = impls.get(name);
  if (!impl) throw new Error(`[OpenUI] built-in "${name}" has no runtime definition.`);
  return impl;
}

/** Describes the runtime built-in `name` for prompts: its description, params and return type. */
function builtin(
  name: string,
  description: string,
  params: z.ZodObject,
  returns?: z.ZodType,
): BuiltinFunction {
  const { fn, lazy } = runtimeOf(BUILTIN_FUNCTIONS, name);
  if (lazy) return { name, description, params, lazy };
  return defineFunction({ name, description, params, returns, fn: fn as never });
}

const builtins: BuiltinFunction[] = [
  builtin("Count", "Returns array length", z.object({ array: array() }), z.number()),
  builtin("First", "Returns first element of array", z.object({ array: array() }), z.any()),
  builtin("Last", "Returns last element of array", z.object({ array: array() }), z.any()),
  builtin("Sum", "Sum of numeric array", numbers(), z.number()),
  builtin("Avg", "Average of numeric array", numbers(), z.number()),
  builtin("Min", "Minimum value in array", numbers(), z.number()),
  builtin("Max", "Maximum value in array", numbers(), z.number()),
  builtin(
    "Sort",
    'Sort array by field. Direction: "asc" (default) or "desc"',
    z.object({
      array: array(),
      field: z.string(),
      direction: z.enum(["asc", "desc"]).optional(),
    }),
    array(),
  ),
  builtin(
    "Filter",
    "Filter array by field value",
    z.object({
      array: array(),
      field: z.string(),
      operator: z.enum(["==", "!=", ">", "<", ">=", "<=", "contains"]),
      value: z.any(),
    }),
    array(),
  ),
  builtin(
    "Round",
    "Round to N decimal places (default 0)",
    z.object({ number: numberOrList(), decimals: z.number().optional() }),
    numberOrList(),
  ),
  builtin("Abs", "Absolute value", z.object({ number: numberOrList() }), numberOrList()),
  builtin(
    "Floor",
    "Round down to nearest integer",
    z.object({ number: numberOrList() }),
    numberOrList(),
  ),
  builtin(
    "Ceil",
    "Round up to nearest integer",
    z.object({ number: numberOrList() }),
    numberOrList(),
  ),
  builtin(
    "Each",
    "Evaluate template for each element. varName is the loop variable — use it ONLY inside the template expression (inline). Do NOT create a separate statement for the template.",
    z.object({ array: array(), varName: z.string(), template: z.any() }),
  ),
];

/** All built-in functions by name, in prompt order. */
export const BUILTINS: Record<string, BuiltinFunction> = Object.fromEntries(
  builtins.map((b) => [b.name, b]),
);

/** A schema that only names its type in prompt signatures, e.g. `$variable`. */
function named(id: string) {
  const schema = z.any();
  tagPromptName(schema, id);
  return schema;
}

const openUrlData = () => z.object({ type: z.literal("open_url"), url: z.string() });
const toAssistantData = () =>
  z.object({ type: z.literal("continue_conversation"), context: z.string().optional() });

const actionSchema = z.union([
  openUrlData(),
  toAssistantData(),
  z.object({ type: z.string(), params: z.record(z.string(), z.any()).optional() }),
]);
tagPromptName(actionSchema, "ActionExpression");

/**
 * Schema for a component's action prop: `action: action().optional()`. Tagged
 * `ActionExpression`, so the prompt teaches the @step syntax (one @step, or
 * Action([...]) for several). Its JSON schema describes the legacy `{ type, ... }`
 * action objects, which also still work. Returns the same schema on every call.
 */
export function action() {
  return actionSchema;
}

/** A slot schema naming one action, typed like an action prop: `z.union([steps.OpenUrl.ref])`. */
export type ActionRef = z.ZodType<z.infer<typeof actionSchema>>;

/** Refs of the built-in steps that have a legacy JSON shape, for restricted action slots. */
export const steps = {
  OpenUrl: { ref: actionRef("OpenUrl", openUrlData()) },
  ToAssistant: { ref: actionRef("ToAssistant", toAssistantData()) },
};

/** The action `$defs` of every library, e.g. action: {$ref: "#/$defs/ActionExpression"}. */
export const ACTION_DEFS: Record<string, z.ZodType> = {
  ActionExpression: actionSchema,
  OpenUrl: steps.OpenUrl.ref,
  ToAssistant: steps.ToAssistant.ref,
};

/** A built-in step: `step` builds it from coerced args; a lazy one reads raw args in the evaluator. */
export type BuiltinStep = DefinedAction<any> & {
  step?: (args: any) => ActionStep;
  lazy?: true;
};

/** Describes the runtime step `name` for prompts; `ref` replaces the generic one. */
function builtinStep(
  name: string,
  description: string,
  params: z.ZodObject,
  ref?: ActionRef,
): BuiltinStep {
  const { step, lazy } = runtimeOf(BUILTIN_STEP_IMPLS, name);
  return {
    ...defineAction({ name, description, params }),
    ...(ref ? { ref } : {}),
    ...(step ? { step } : {}),
    ...(lazy ? { lazy } : {}),
  };
}

const builtinSteps: BuiltinStep[] = [
  builtinStep(
    "Run",
    "Execute a Mutation or re-fetch a Query (ref must be a declared Query/Mutation)",
    z.object({ ref: named("Query | Mutation") }),
  ),
  builtinStep(
    "ToAssistant",
    'Send a message to the assistant (for conversational buttons like "Tell me more", "Explain this"). The optional context is any value (object, array, string, number) passed to the assistant as hidden data, e.g. @ToAssistant("Show details", {orderId: 42})',
    z.object({ message: z.string(), context: z.any().optional() }),
    steps.ToAssistant.ref,
  ),
  builtinStep("OpenUrl", "Navigate to a URL", z.object({ url: z.string() }), steps.OpenUrl.ref),
  builtinStep(
    "Set",
    "Set a $variable to a specific value",
    z.object({ variable: named("$variable"), value: z.any() }),
  ),
  builtinStep(
    "Reset",
    'Reset $variables to their declared defaults; pass several to reset each (e.g. @Reset($title, $priority) restores $title="" and $priority="medium")',
    z.object({ variable: named("$variable") }),
  ),
];

/** All built-in steps by name, in prompt order. */
export const BUILTIN_STEPS: Record<string, BuiltinStep> = Object.fromEntries(
  builtinSteps.map((s) => [s.name, s]),
);
