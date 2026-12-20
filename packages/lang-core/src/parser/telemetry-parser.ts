import {
  captureParserParseException,
  captureParserParseResult,
  prepareParserParseTelemetry,
} from "../telemetry/runtime";
import { createParser as createPlainParser, type Parser } from "./parser";
import type { LibraryJSONSchema, ParseResult } from "./types";

/**
 * Create a parser from a library JSON Schema document.
 * Pass `library.toJSONSchema()` to get the schema.
 *
 * @example
 * ```ts
 * const parser = createParser(library.toJSONSchema());
 * const result = parser.parse(openuiLangString);
 * ```
 */
export function createParser(schema: LibraryJSONSchema, rootName?: string): Parser {
  const parser = createPlainParser(schema, rootName);
  return {
    parse(input: string): ParseResult {
      const telemetry = prepareParserParseTelemetry();
      try {
        const result = parser.parse(input);
        captureParserParseResult(telemetry, result);
        return result;
      } catch (error) {
        captureParserParseException(telemetry);
        throw error;
      }
    },
  };
}
