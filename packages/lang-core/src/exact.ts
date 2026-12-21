// `@openuidev/lang-core/exact`: the parser, evaluator, state store, query manager and
// validators for runtimes that admit plain ESM only, such as Expo Exact. No Zod, telemetry,
// Node or DOM import is reachable from here.
// Its createParser sends no telemetry; the package entry's sends what it always has.

export { parseMessage } from "./message";
export type { ParseMessageOptions, ParsedMessage } from "./message";

export { createParser, createStreamingParser } from "./parser/parser";
export type { Parser, StreamParser } from "./parser/parser";

export { walkAST } from "./parser/ast";
export type { ASTNode, CallNode, RuntimeExprNode, Statement } from "./parser/ast";

export { ACTION_STEPS } from "./parser/builtin-calls";

export { isElementNode } from "./parser/types";
export type {
  ActionPlan,
  ActionStep,
  ElementNode,
  LibraryJSONSchema,
  MutationStatementInfo,
  OpenUIError,
  OpenUIErrorCode,
  OpenUIErrorSource,
  ParseResult,
  QueryStatementInfo,
  ValidationError,
  ValidationErrorCode,
} from "./parser/types";

export { mergeStatements } from "./parser/merge";

export { isReactiveSchema, markReactive } from "./reactive";

export { evaluateElementProps, evaluateRoot } from "./runtime/evaluate-tree";
export type { EvalContext } from "./runtime/evaluate-tree";
export { evaluate, isReactiveAssign, stripReactiveAssign } from "./runtime/evaluator";
export type { EvaluationContext, ReactiveAssign } from "./runtime/evaluator";

export { McpToolError } from "./runtime/mcp";
export { createQueryManager } from "./runtime/queryManager";
export type {
  MutationNode,
  MutationResult,
  QueryManager,
  QueryNode,
  QuerySnapshot,
  ToolProvider,
} from "./runtime/queryManager";
export { createStore } from "./runtime/store";
export type { Store } from "./runtime/store";
export { ToolNotFoundError } from "./runtime/toolProvider";

export { builtInValidators, parseRules, parseStructuredRules, validate } from "./utils/validation";
export type { ParsedRule, ValidatorFn } from "./utils/validation";
