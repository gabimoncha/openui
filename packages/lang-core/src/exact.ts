// `@openuidev/lang-core/exact`: the parser and evaluator for runtimes that admit plain
// ESM only, such as Expo Exact. No Zod, telemetry, Node or DOM import is reachable from here.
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

export { evaluate } from "./runtime/evaluator";
export type { EvaluationContext } from "./runtime/evaluator";
