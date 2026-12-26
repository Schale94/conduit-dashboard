import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { withThemeFade } from "../client/themeFade.js";

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const CSS = read("../../public/app.css");
const THEME_JS = read("../public/theme.js");

// ---------- CSS helpers ----------

/** The body of the first block that opens with `selector {` (balanced braces). */
function block(css: string, opener: string): string {
  const at = css.indexOf(opener);
  assert.ok(at >= 0, `block ${opener} exists`);
  let depth = 0;
  const start = css.indexOf("{", at);
  for (let i = start; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(start + 1, i);
  }
  throw new Error(`unbalanced block ${opener}`);
}

function tokens(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1] as string, (m[2] as string).trim());
  return out;
}

const DARK = tokens(block(CSS, ":root,\n.theme-dark {"));
const LIGHT_SYSTEM = tokens(block(block(CSS, "@media (prefers-color-scheme: light) {"), ":root:not([data-theme=\"dark\"]) {"));
const LIGHT = new Map([...DARK, ...tokens(block(CSS, ":root[data-theme=\"light\"],\n.theme-light {"))]);

// ---------- Colour maths (WCAG 2.x) ----------

type RGBA = [number, number, number, number];

function parseColor(v: string): RGBA {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const n = parseInt(hex[1] as string, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(v);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  throw new Error(`cannot parse colour ${v}`);
}

function over(top: RGBA, bottom: RGBA): RGBA {
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
}

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: RGBA, b: RGBA): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** A colour token, composited over the page background chain when it is translucent. */
function color(set: Map<string, string>, name: string, on?: string): RGBA {
  const v = set.get(name);
  assert.ok(v !== undefined, `token ${name}`);
  const c = parseColor(v);
  if (c[3] === 1) return c;
  assert.ok(on !== undefined, `${name} is translucent; give the surface it sits on`);
  return over(c, color(set, on));
}

/**
 * Every text pair the UI uses, and the minimum ratio. [text, background, sits-on (for a translucent background), minimum].
 * Body and label text 4.5:1; the focus ring 3:1 against every surface it can sit on.
 */
const TEXT_PAIRS: [string, string, string | undefined, number][] = [
  ["--fg", "--bg", undefined, 4.5],
  ["--fg", "--surface", undefined, 4.5],
  ["--fg", "--surface-2", undefined, 4.5],
  ["--fg", "--side", undefined, 4.5],
  ["--muted", "--bg", undefined, 4.5],
  ["--muted", "--surface", undefined, 4.5],
  ["--muted", "--surface-2", undefined, 4.5],
  ["--muted", "--side", undefined, 4.5],
  ["--on-accent", "--accent", undefined, 4.5],
  ["--warn-fg", "--warn-bg", undefined, 4.5],
  // Badges: --fg text on the status tint, on a card (--surface) and on the page (--bg).
  ["--fg", "--green-bg", "--surface", 4.5],
  ["--fg", "--orange-bg", "--surface", 4.5],
  ["--fg", "--red-bg", "--surface", 4.5],
  ["--fg", "--blue-bg", "--surface", 4.5],
  ["--fg", "--purple-bg", "--surface", 4.5],
  ["--fg", "--green-bg", "--bg", 4.5],
  ["--fg", "--red-bg", "--bg", 4.5],
  // Selected row, current nav item, active tab: --fg on --accent-soft.
  ["--fg", "--accent-soft", "--surface", 4.5],
  ["--fg", "--accent-soft", "--side", 4.5],
];
const FOCUS_PAIRS: [string, string][] = [
  ["--accent", "--bg"],
  ["--accent", "--surface"],
  ["--accent", "--surface-2"],
  ["--accent", "--side"],
];

test("F6 13.11 theme.js sets data-theme from storage before paint, and nothing for system or bad values", () => {
  const run = (stored: string | null | Error) => {
    const attrs = new Map<string, string>();
    const context = {
      localStorage: {
        getItem: (key: string) => {
          assert.equal(key, "conduit-dashboard.theme");
          if (stored instanceof Error) throw stored;
          return stored;
        },
      },
      document: { documentElement: { setAttribute: (n: string, v: string) => attrs.set(n, v) } },
    };
    vm.runInNewContext(THEME_JS, context);
    return attrs.get("data-theme");
  };
  assert.equal(run("dark"), "dark");
  assert.equal(run("light"), "light");
  assert.equal(run(null), undefined);
  assert.equal(run("system"), undefined);
  assert.equal(run("<img onerror=x>"), undefined);
  assert.equal(run(new Error("storage blocked")), undefined);
  // theme.js is a classic script (no module syntax), and the theme switch uses the same storage key.
  assert.doesNotMatch(THEME_JS, /^\s*(import|export)\s/m);
  assert.match(read("../../src/client/themeSwitch.ts"), /THEME_STORAGE_KEY = "conduit-dashboard\.theme"/);
});

test("F6 13.11 theme.js loads blocking in <head> before the stylesheet on both pages", () => {
  for (const page of ["../../public/index.html", "../../public/components.html"]) {
    const html = read(page);
    const head = html.slice(0, html.indexOf("</head>"));
    const script = head.indexOf("<script src=\"/theme.js\"></script>");
    const css = head.indexOf("<link rel=\"stylesheet\" href=\"/app.css\">");
    assert.ok(script >= 0 && css > script, `${page}: theme.js before app.css`);
    assert.doesNotMatch(head.slice(script, script + 40), /\b(async|defer|type="module")/);
  }
});

test("F6 13.11 the CSS has the three-part cascade: :root dark, system light unless dark is chosen, light when chosen", () => {
  const darkBody = block(CSS, ":root,\n.theme-dark {");
  assert.match(darkBody, /color-scheme:\s*dark;/);
  const media = block(CSS, "@media (prefers-color-scheme: light) {");
  const systemLight = block(media, ":root:not([data-theme=\"dark\"]) {");
  assert.match(systemLight, /color-scheme:\s*light;/);
  const chosenLight = block(CSS, ":root[data-theme=\"light\"],\n.theme-light {");
  assert.match(chosenLight, /color-scheme:\s*light;/);
  // The two light sets are the same values; the dark set has the same colour tokens.
  assert.deepEqual([...LIGHT_SYSTEM], [...tokens(chosenLight)]);
  for (const name of LIGHT_SYSTEM.keys()) assert.ok(DARK.has(name), `${name} is in the dark set`);
  assert.ok(DARK.size >= 30 && LIGHT_SYSTEM.size >= 28, "both token sets are complete");
  // The order matters: chosen light comes after the system block.
  assert.ok(CSS.indexOf(":root[data-theme=\"light\"]") > CSS.indexOf("@media (prefers-color-scheme: light)"));
});

test("F6 13.11 contrast: every listed text pair reaches 4.5:1 and the focus ring 3:1, in both themes", () => {
  const report: string[] = [];
  for (const [themeName, set] of [
    ["dark", DARK],
    ["light", LIGHT],
  ] as const) {
    for (const [fg, bg, on, min] of TEXT_PAIRS) {
      const background = color(set, bg, on);
      const ratio = contrast(color(set, fg, on), background);
      report.push(`${themeName} ${fg} on ${bg}${on ? ` over ${on}` : ""}: ${ratio.toFixed(2)}`);
      assert.ok(ratio >= min, `${themeName}: ${fg} on ${bg}${on ? ` over ${on}` : ""} is ${ratio.toFixed(2)}, needs ${min}`);
    }
    for (const [ring, bg] of FOCUS_PAIRS) {
      const ratio = contrast(color(set, ring), color(set, bg));
      report.push(`${themeName} focus ${ring} on ${bg}: ${ratio.toFixed(2)}`);
      assert.ok(ratio >= 3, `${themeName}: focus ring ${ring} on ${bg} is ${ratio.toFixed(2)}, needs 3`);
    }
  }
  // Printed for the report.
  console.log(report.join("\n"));
});

test("F6 13.11 focus: 2 px accent outline with 2 px offset on :focus-visible, never removed", () => {
  assert.match(CSS, /:focus-visible, \.is-focus \{ outline: var\(--focus-width\) solid var\(--accent\); outline-offset: var\(--focus-offset\); \}/);
  assert.match(block(CSS, ":root {\n  --h-sm"), /--focus-width: 2px;[\s\S]*--focus-offset: 2px;/);
  assert.doesNotMatch(CSS, /outline:\s*(none|0)\b/, "no rule removes the outline");
});

test("F6 13.11 reduced motion removes transforms and shimmer, keeps opacity at most 100 ms (CSS check)", () => {
  const reduced = block(CSS, "@media (prefers-reduced-motion: reduce) {");
  const all = block(reduced, "*, *::before, *::after {");
  assert.match(all, /transform:\s*none\s*!important/);
  assert.match(all, /animation:\s*none\s*!important/);
  assert.match(all, /transition-property:\s*opacity\s*!important/);
  const duration = /transition-duration:\s*(\d+)ms\s*!important/.exec(all);
  assert.ok(duration !== null && Number(duration[1]) <= 100);
  // Changed 2026-12-21: was a check of `.theme-fading, .theme-fading * { transition: none !important; }`, the old
  // class-based cross-fade. The fade is now a view transition; reduced motion stops its animations.
  assert.match(reduced, /::view-transition-group\(\*\), ::view-transition-old\(\*\), ::view-transition-new\(\*\) \{ animation: none !important; \}/, "no theme cross-fade");
  assert.doesNotMatch(CSS, /theme-fading/, "the old per-element cross-fade is gone");
});

test("theme fade: one view transition, none with reduced motion or without the API; the change runs once", () => {
  const seen: string[] = [];
  const update = (): void => void seen.push("update");
  // The API: the change runs inside the transition, which the document's own method starts (called on the document).
  let rejectReady: (e: unknown) => void = () => undefined;
  const doc = {
    startViewTransition(this: unknown, cb: () => void) {
      seen.push(this === doc ? "start on doc" : "start elsewhere");
      cb();
      // A transition a newer one skipped: both promises reject; nothing may surface as an unhandled rejection.
      const ready = new Promise((_, reject) => (rejectReady = reject));
      return { ready, finished: Promise.reject(new Error("skipped")), updateCallbackDone: Promise.resolve() };
    },
  };
  assert.equal(withThemeFade(doc, false, update), "faded");
  assert.deepEqual(seen, ["start on doc", "update"]);
  rejectReady(new Error("skipped"));
  // Reduced motion: no transition even though the API exists.
  seen.length = 0;
  assert.equal(withThemeFade(doc, true, update), "instant");
  assert.deepEqual(seen, ["update"]);
  // No API (an older browser): the change at once.
  seen.length = 0;
  assert.equal(withThemeFade({}, false, update), "instant");
  assert.deepEqual(seen, ["update"]);
  // CSS: the root snapshots (and their group) fade over --t-theme (200 ms); no element gets a colour transition for the switch.
  assert.match(CSS, /::view-transition-group\(root\), ::view-transition-old\(root\), ::view-transition-new\(root\) \{ animation-duration: var\(--t-theme\); animation-timing-function: ease-out; \}/);
  assert.match(block(CSS, ":root {\n  --h-sm"), /--t-theme: 200ms;/);
  assert.match(CSS, /:root:active-view-transition \* \{ transition: none !important; \}/, "no second fade of an element's own colour transition");
  // The switch uses the helper, not a class and a timer.
  const SWITCH = read("../../src/client/themeSwitch.ts");
  assert.match(SWITCH, /withThemeFade\(document as FadeDocument, prefersReducedMotion\(\), \(\) => \{/);
  assert.doesNotMatch(SWITCH, /setTimeout|classList/);
});

test("F6 13.11 motion: transitions never animate width, height, top or left; durations follow the spec", () => {
  for (const m of CSS.matchAll(/transition(?:-property)?:\s*([^;]+);/g)) {
    assert.doesNotMatch(m[1] as string, /(^|[\s,])(width|height|top|left|right|bottom|all)\b/, `transition: ${m[1]}`);
  }
  const root = block(CSS, ":root {\n  --h-sm");
  assert.match(root, /--t-color: 150ms ease-out;/);
  assert.match(root, /--t-press: 100ms ease-out;/);
  assert.match(root, /--ease-in: cubic-bezier\(\.2, \.8, \.2, 1\);/);
  assert.match(root, /--t-in: 200ms var\(--ease-in\);/);
  assert.match(root, /--t-out: 150ms ease-out;/);
  assert.match(root, /--shimmer: 1\.2s;/);
  assert.match(CSS, /transform: scale\(\.98\)/, "press scale 0.98");
});
