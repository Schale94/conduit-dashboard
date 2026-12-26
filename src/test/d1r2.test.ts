/**
 * The shape check compares each `dash_contexts` source with the example source of the same variant
 * (`{ trace, ruleIds }` or `{ trace, included, omitted }`). Synthetic data only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DASH_CONTEXTS_EXAMPLE } from "./apiExamples.js";
import { shapeProblems } from "./contract/shape.js";

type Source = Record<string, unknown>;

function answer(): { items: { sources: Source[] }[] } {
  return JSON.parse(JSON.stringify(DASH_CONTEXTS_EXAMPLE)) as { items: { sources: Source[] }[] };
}

/** Source `i` of the first line (a test fails if it is absent). */
function source(a: { items: { sources: Source[] }[] }, i: number): Source {
  const s = a.items[0]?.sources[i];
  assert.ok(s !== undefined, `example has source ${i}`);
  return s;
}

function problems(a: unknown): string[] {
  const out: string[] = [];
  shapeProblems(DASH_CONTEXTS_EXAMPLE, a, "dash_contexts", out);
  return out;
}

test("D1R2 1a: sources that are a rules source followed by kind sources have no problems", () => {
  const a = answer();
  const sources = a.items[0]?.sources ?? [];
  assert.ok(sources[0]?.ruleIds !== undefined, "the example starts with a rules source");
  assert.ok(sources.slice(1).length > 0 && sources.slice(1).every((s) => s.included !== undefined && s.omitted !== undefined));
  assert.deepEqual(problems(a), []);
});

test("D1R2 1b: a kind source missing omitted is reported", () => {
  const a = answer();
  delete source(a, 1).omitted;
  assert.deepEqual(problems(a), ["dash_contexts/items/0/sources/1/omitted: missing"]);
});

test("D1R2 1c: a rules source missing ruleIds and a source with neither key are reported", () => {
  const a = answer();
  // The rules source loses ruleIds: it now has neither variant key.
  delete source(a, 0).ruleIds;
  // A kind source loses both included and omitted.
  delete source(a, 2).included;
  delete source(a, 2).omitted;
  // A source with both keys is also a problem.
  source(a, 3).ruleIds = ["synthetic-rule"];
  assert.deepEqual(problems(a), [
    "dash_contexts/items/0/sources/0: neither ruleIds nor included",
    "dash_contexts/items/0/sources/2: neither ruleIds nor included",
    "dash_contexts/items/0/sources/3: both ruleIds and included",
  ]);
});

test("D1R2 1d: other arrays keep the first-item rule (dash_meta personas' sources are not a union list)", () => {
  const out: string[] = [];
  shapeProblems({ personas: [{ sources: [{ id: "a", module: "rules" }] }] }, { personas: [{ sources: [{ id: "b", module: "kind" }, { id: "c" }] }] }, "dash_meta", out);
  assert.deepEqual(out, ["dash_meta/personas/0/sources/1/module: missing"]);
});
