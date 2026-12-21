// Checks that every colour pair in styles.css is readable (WCAG 2.2 AA) in light and dark, for every accent.
// It reads the real stylesheet, so the check cannot drift from what ships. Run: npm run check:contrast
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

/** The text between the braces that follow `marker`, matching nested braces. */
function block(source, marker) {
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`Cannot find ${marker}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}' && --depth === 0) return source.slice(source.indexOf('{', start) + 1, i);
  }
  throw new Error(`Unbalanced braces after ${marker}`);
}

/** Rules inside the light-dark block: [{ selector, tokens: { name: { light, dark } } }] */
function parseRules(text) {
  const rules = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const [, selector, body] of text.matchAll(pattern)) {
    const tokens = {};
    for (const [, name, value] of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
      const pair = value.match(/^light-dark\(\s*(#[0-9a-f]{6})\s*,\s*(#[0-9a-f]{6})\s*\)$/i);
      if (pair) tokens[name] = { light: pair[1], dark: pair[2] };
    }
    rules.push({ selector: selector.trim(), tokens });
  }
  return rules;
}

const rules = parseRules(block(css, '@supports (color: light-dark'));
const base = Object.assign({}, ...rules.filter((r) => r.selector === ':root').map((r) => r.tokens));
const accents = {};
for (const rule of rules) {
  for (const match of rule.selector.matchAll(/\[data-accent='(\w+)'\]/g)) accents[match[1]] = rule.tokens;
}

const channel = (v) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// [foreground, background, minimum ratio, what it is]
const TEXT = 4.5;
const GRAPHIC = 3;
const basePairs = [
  ['ink', 'paper', TEXT, 'body text on the page'],
  ['ink', 'surface', TEXT, 'body text on panels'],
  ['muted', 'paper', TEXT, 'secondary text on the page'],
  ['muted', 'surface', TEXT, 'secondary text on panels'],
  ['red', 'paper', TEXT, 'error text on the page'],
  ['red', 'surface', TEXT, 'error text on panels'],
  ['red', 'red-wash', TEXT, 'error text on its tint'],
  ['green', 'surface', TEXT, 'success text'],
  ['green', 'paper', TEXT, 'success text on the page (product match on an invoice line)'],
  ['amber', 'paper', TEXT, 'warning text on the page (product match on an invoice line)'],
  ['green', 'green-wash', TEXT, 'success text on its tint'],
  ['amber', 'surface', TEXT, 'warning text'],
  ['amber', 'amber-wash', TEXT, 'warning text on its tint'],
  ['ink', 'red-wash', TEXT, 'text on the error tint'],
  ['ink', 'green-wash', TEXT, 'text on the success tint'],
  ['ink', 'amber-wash', TEXT, 'text on the warning tint'],
  ['line', 'paper', 1.2, 'hairline (decorative only)'],
];
const accentPairs = [
  ['accent', 'paper', TEXT, 'links and quiet buttons on the page'],
  ['accent', 'surface', TEXT, 'links and quiet buttons on panels'],
  ['accent', 'accent-wash', TEXT, 'links on the highlighted tint'],
  ['accent-ink', 'accent', TEXT, 'text on primary buttons'],
  ['ink', 'accent-wash', TEXT, 'text on the highlighted tint'],
  ['accent', 'paper', GRAPHIC, 'focus ring and selected borders'],
];

let failures = 0;
let checked = 0;
const value = (tokens, name, scheme) => (tokens[name] ?? base[name])?.[scheme];

for (const scheme of ['light', 'dark']) {
  for (const [fg, bg, min, what] of basePairs) {
    const a = value(base, fg, scheme);
    const b = value(base, bg, scheme);
    if (!a || !b) throw new Error(`Missing token for ${fg}/${bg}`);
    const r = ratio(a, b);
    checked += 1;
    if (r < min) {
      failures += 1;
      console.error(`FAIL ${scheme} ${fg} on ${bg}: ${r.toFixed(2)}:1, needs ${min}:1 (${what})`);
    }
  }
  for (const [name, tokens] of Object.entries(accents)) {
    for (const [fg, bg, min, what] of accentPairs) {
      const a = value(tokens, fg, scheme);
      const b = value(tokens, bg, scheme);
      if (!a || !b) throw new Error(`Missing token for ${name} ${fg}/${bg}`);
      const r = ratio(a, b);
      checked += 1;
      if (r < min) {
        failures += 1;
        console.error(`FAIL ${scheme} accent ${name}: ${fg} on ${bg} is ${r.toFixed(2)}:1, needs ${min}:1 (${what})`);
      }
    }
  }
}

if (Object.keys(accents).length < 5) throw new Error(`Expected 5 accents, found ${Object.keys(accents).join(', ')}`);
console.log(`${checked} colour pairs checked across ${Object.keys(accents).length} accents in light and dark.`);
if (failures > 0) {
  console.error(`${failures} pair(s) below WCAG AA.`);
  process.exit(1);
}
console.log('All pairs pass.');
