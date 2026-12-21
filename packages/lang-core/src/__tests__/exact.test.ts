// `@openuidev/lang-core/exact`: the parser and evaluator with no Zod, telemetry, Node or DOM
// import reachable at runtime, and the same results as the package entry.
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import * as exact from "../exact";
import * as pkg from "../index";
import { createLibrary, createParser as createTrackedParser, defineComponent } from "../index";
import {
  ACTION_DEF_NAMES,
  BUILTIN_CALLS,
  BUILTIN_FUNCTIONS,
  BUILTIN_STEP_IMPLS,
  isReservedCall,
} from "../parser/builtin-calls";
import { ACTION_DEFS, BUILTIN_STEPS, BUILTINS } from "../parser/builtins";
import * as telemetry from "../telemetry/runtime";

vi.mock("../telemetry/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof telemetry>();
  return {
    ...actual,
    prepareParserParseTelemetry: vi.fn(() => undefined),
    captureParserParseResult: vi.fn(),
    captureParserParseException: vi.fn(),
  };
});

const SRC = path.join(__dirname, "..");

// `import x from "y"`, `export { x } from "y"`, `import "y"`; type-only ones are erased at build.
const FROM = /^\s*(?:import|export)\s+([^;]*?)\s+from\s+["']([^"']+)["']/gm;
const BARE = /^\s*import\s+["']([^"']+)["']/gm;

function typeOnly(clause: string): boolean {
  const c = clause.trim();
  if (/^type\b/.test(c)) return true;
  const named = /^\{([\s\S]*)\}$/.exec(c);
  if (!named) return false;
  const names = named[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return names.every((s) => /^type\b/.test(s));
}

function resolveModule(from: string, spec: string): string {
  const base = path.resolve(path.dirname(from), spec);
  const file = [`${base}.ts`, path.join(base, "index.ts")].find((f) => fs.existsSync(f));
  if (!file) throw new Error(`cannot resolve ${spec} from ${from}`);
  return file;
}

/** The source files a runtime import of `entry` loads, and the packages it imports. */
function runtimeGraph(entry: string) {
  const files = new Set<string>();
  const packages = new Set<string>();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    const src = fs.readFileSync(file, "utf8");
    const specs = [
      ...[...src.matchAll(FROM)].filter((m) => !typeOnly(m[1])).map((m) => m[2]),
      ...[...src.matchAll(BARE)].map((m) => m[1]),
    ];
    for (const spec of specs) {
      if (spec.startsWith(".")) pending.push(resolveModule(file, spec));
      else packages.add(spec);
    }
  }
  return { files: [...files].map((f) => path.relative(SRC, f)).sort(), packages: [...packages] };
}

const Title = defineComponent({
  name: "Title",
  description: "A title",
  props: z.object({ text: z.string() }),
  component: null,
});
const Card = defineComponent({
  name: "Card",
  description: "A card",
  props: z.object({ children: z.array(Title.ref) }),
  component: null,
});
const schema = createLibrary({ components: [Card, Title], root: "Card" }).toJSONSchema();

const PROGRAM = [
  "$items = [3, 1, 2]",
  'root = Card([Title("Total " + @Sum($items)), Title("Top " + @First(@Sort($items, "", "desc")))])',
].join("\n");

describe("@openuidev/lang-core/exact", () => {
  beforeEach(() => vi.clearAllMocks());

  it("loads no package, telemetry, Node or DOM module at runtime", () => {
    const { files, packages } = runtimeGraph(path.join(SRC, "exact.ts"));
    expect(packages).toEqual([]);
    expect(files.filter((f) => f.startsWith("telemetry"))).toEqual([]);
    expect(files).not.toContain(path.join("parser", "builtins.ts"));
    for (const file of files) {
      const src = fs.readFileSync(path.join(SRC, file), "utf8");
      expect(src, file).not.toMatch(/\brequire\(|\bimport\(|\bprocess\.|\bglobalThis\b/);
    }
  });

  it("exports the parser, evaluator, runtime, message and AST helpers", () => {
    expect(Object.keys(exact).sort()).toEqual([
      "ACTION_STEPS",
      "McpToolError",
      "ToolNotFoundError",
      "builtInValidators",
      "createParser",
      "createQueryManager",
      "createStore",
      "createStreamingParser",
      "evaluate",
      "evaluateElementProps",
      "evaluateRoot",
      "isElementNode",
      "isReactiveAssign",
      "isReactiveSchema",
      "markReactive",
      "mergeStatements",
      "parseMessage",
      "parseRules",
      "parseStructuredRules",
      "stripReactiveAssign",
      "validate",
      "walkAST",
    ]);
  });

  it("shares the package entry's runtime, apart from the telemetry-free parsers", () => {
    const own = ["createParser", "createStreamingParser"];
    for (const name of Object.keys(exact).filter((key) => !own.includes(key))) {
      expect(exact[name as keyof typeof exact], name).toBe((pkg as Record<string, unknown>)[name]);
    }
  });

  it("parses like the package entry, without telemetry", () => {
    const expected = createTrackedParser(schema).parse(PROGRAM);
    expect(telemetry.prepareParserParseTelemetry).toHaveBeenCalledTimes(1);
    expect(telemetry.captureParserParseResult).toHaveBeenCalledTimes(1);
    vi.clearAllMocks();

    const result = exact.createParser(schema).parse(PROGRAM);
    expect(result).toEqual(expected);
    expect(result.meta.errors).toEqual([]);
    expect(exact.isElementNode(result.root)).toBe(true);
    expect(telemetry.prepareParserParseTelemetry).not.toHaveBeenCalled();
    expect(telemetry.captureParserParseResult).not.toHaveBeenCalled();
  });

  it("streams and evaluates a message's content", () => {
    const message = `]]>openui:content\n${PROGRAM}\n]]>openui:end`;
    const { content, end } = exact.parseMessage(message);
    expect(end).toBe(true);

    const stream = exact.createStreamingParser(schema);
    stream.push(content.slice(0, 20));
    const result = stream.push(content.slice(20));
    expect(result.root?.typeName).toBe("Card");

    const titles = result.root!.props.children as Array<{ props: { text: unknown } }>;
    const state = new Map(Object.entries(result.stateDeclarations));
    const ctx = { getState: (name: string) => state.get(name), resolveRef: () => undefined };
    const texts = titles.map((t) => exact.evaluate(t.props.text as exact.ASTNode, ctx));
    expect(texts).toEqual(["Total 6", "Top 3"]);

    const kinds = new Set<string>();
    exact.walkAST(titles[0]!.props.text as exact.ASTNode, (node) => kinds.add(node.k));
    expect(kinds).toContain("Comp");
  });

  it("evaluates an element tree with the store's state", () => {
    const store = exact.createStore();
    const program = '$name = "Ada"\nroot = Card([Title("Hi " + $name)])';
    const result = exact.createParser(schema).parse(program);
    store.initialize(result.stateDeclarations, {});
    const library = createLibrary({ components: [Card, Title], root: "Card" });
    const evalCtx = {
      ctx: { getState: (name: string) => store.get(name), resolveRef: () => undefined },
      library,
      store,
    };
    const titles = () =>
      (exact.evaluateRoot(result, evalCtx)!.props.children as exact.ElementNode[]).map(
        (title) => title.props.text,
      );
    expect(titles()).toEqual(["Hi Ada"]);
    store.set("$name", "Grace");
    expect(titles()).toEqual(["Hi Grace"]);
    expect(exact.evaluateElementProps(result.root!, evalCtx)).toEqual(
      pkg.evaluateElementProps(result.root!, evalCtx),
    );
  });

  it("does not let query names overwrite the loading and error lists", async () => {
    const manager = exact.createQueryManager({ callTool: async () => 42 });
    try {
      const keys = ["__openui_loading", "__openui_refetching", "__openui_errors"];
      manager.evaluateQueries(
        keys.map((statementId) => ({
          statementId,
          toolName: "list",
          args: {},
          defaults: null,
          deps: undefined,
          complete: true,
        })),
      );
      await vi.waitFor(() => expect(manager.isAnyLoading()).toBe(false));
      for (const key of keys) {
        expect(manager.getResult(key)).toBe(42);
        expect(manager.getSnapshot()[key]).toEqual([]);
      }
    } finally {
      manager.dispose();
    }
  });

  it("keeps state and query keys as data, never as prototype fields", () => {
    const store = exact.createStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.initialize(JSON.parse('{"__proto__": 1, "constructor": 2}'), {});
    expect(store.getSnapshot()).toEqual(JSON.parse('{"__proto__": 1, "constructor": 2}'));
    expect(Object.getPrototypeOf(store.getSnapshot())).toBe(Object.prototype);
    store.set("form", { constructor: 1 });
    store.set("form", {});
    expect(listener).toHaveBeenCalledTimes(3);

    expect(exact.validate("x", [{ type: "constructor" }])).toBeUndefined();
    expect(exact.validate("", exact.parseStructuredRules({ required: true }))).toBe(
      "This field is required",
    );
    expect(exact.parseRules(["minLength:3"])).toEqual([{ type: "minLength", arg: 3 }]);
  });

  it("runs queries with no setInterval, refreshing through invalidate", async () => {
    const callTool = vi.fn(async (_tool: string, args: Record<string, unknown>) => args);
    const manager = exact.createQueryManager({ callTool });
    const intervals = vi.spyOn(globalThis, "setInterval");
    vi.stubGlobal("setInterval", undefined);
    try {
      manager.evaluateQueries([
        {
          statementId: "__proto__",
          toolName: "list",
          args: { b: 1, a: 2 },
          defaults: [],
          deps: undefined,
          refreshInterval: 5,
          complete: true,
        },
      ]);
      await vi.waitFor(() => expect(manager.isAnyLoading()).toBe(false));
      expect(manager.getSnapshot()).toEqual(
        JSON.parse(
          '{"__openui_loading":[],"__openui_refetching":[],"__openui_errors":[],"__proto__":{"a":2,"b":1}}',
        ),
      );
      manager.invalidate(["__proto__"]);
      await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(2));
    } finally {
      vi.unstubAllGlobals();
      manager.dispose();
    }
    expect(intervals).not.toHaveBeenCalled();
  });

  it("merges an edit into a program", () => {
    expect(exact.mergeStatements('root = Card([a])\na = Title("x")', 'a = Title("y")')).toBe(
      'root = Card([a])\na = Title("y")',
    );
  });
});

describe("built-in definitions", () => {
  const paramNames = (params: { shape: object }) => Object.keys(params.shape);

  it("describe the same functions, steps and params the runtime runs", () => {
    expect(Object.keys(BUILTINS)).toEqual([...BUILTIN_FUNCTIONS.keys()]);
    for (const [name, impl] of BUILTIN_FUNCTIONS) {
      expect(paramNames(BUILTINS[name]!.params), name).toEqual(impl.params);
      expect(BUILTINS[name]!.fn, name).toBe(impl.fn);
      expect(BUILTINS[name]!.lazy, name).toBe(impl.lazy);
    }
    expect(Object.keys(BUILTIN_STEPS)).toEqual([...BUILTIN_STEP_IMPLS.keys()]);
    for (const [name, impl] of BUILTIN_STEP_IMPLS) {
      expect(paramNames(BUILTIN_STEPS[name]!.params), name).toEqual(impl.params);
      expect(BUILTIN_STEPS[name]!.step, name).toBe(impl.step);
    }
    expect(Object.keys(ACTION_DEFS)).toEqual(ACTION_DEF_NAMES);
    expect([...BUILTIN_CALLS.keys()]).toEqual([
      ...BUILTIN_FUNCTIONS.keys(),
      ...BUILTIN_STEP_IMPLS.keys(),
      "Action",
    ]);
  });

  it("reserve only Query and Mutation", () => {
    expect(isReservedCall("Query")).toBe(true);
    expect(isReservedCall("Mutation")).toBe(true);
    expect(isReservedCall("toString")).toBe(false);
    expect(isReservedCall("constructor")).toBe(false);
  });

  it("read only own fields of data", () => {
    const filter = BUILTIN_FUNCTIONS.get("Filter")!.fn!;
    const items: Record<string, string>[] = [{ name: "a" }, { name: "b", constructor: "x" }];
    expect(filter({ array: items, field: "constructor", operator: "==", value: null })).toEqual([
      items[0],
    ]);
    expect(filter({ array: items, field: "name", operator: "==", value: "b" })).toEqual([items[1]]);
    const sort = BUILTIN_FUNCTIONS.get("Sort")!.fn!;
    expect(sort({ array: [{ v: { n: 2 } }, { v: { n: 1 } }], field: "v.n" })).toEqual([
      { v: { n: 1 } },
      { v: { n: 2 } },
    ]);
  });
});
