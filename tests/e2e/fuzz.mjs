// Random keys on random text, compared with real Vim. `node fuzz.mjs [seed] [count] [kind]`
import { parity } from "./parity.mjs";

const [seed = "1", count = "1500", kind = "textarea"] = process.argv.slice(2);
let state = Number(seed) * 2654435761 >>> 0 || 1;
const rnd = (n) => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state >>> 0) % n;
};
const pick = (a) => a[rnd(a.length)];
const many = (lo, hi, f) => Array.from({ length: lo + rnd(hi - lo + 1) }, f);

const words = [
  "foo",
  "bar",
  "a",
  "x1",
  "the",
  "foo_bar",
  "(a",
  "b)",
  "(c)",
  "[d]",
  "{",
  "}",
  '"q r"',
  "'s'",
  "end.",
  "Hi!",
  "a,b",
  "--",
  "42",
  "-7",
  "é",
  "Ünï",
  "x;y",
  '"',
  "e",
];
const line = () => {
  if (rnd(5) === 0) return "";
  const s = many(1, 6, () => pick(words)).join(pick([" ", " ", " ", "  "]));
  return pick(["", "", "", "  "]) + s + pick(["", "", "", " "]);
};
const text = () => many(1, 6, line).join("\n") || "a";

const counts = ["", "", "", "", "2", "3"];
const motions = [
  "h",
  "l",
  "j",
  "k",
  "w",
  "W",
  "b",
  "B",
  "e",
  "E",
  "ge",
  "gE",
  "0",
  "^",
  "$",
  "g_",
  "gg",
  "G",
  "{",
  "}",
  "%",
  "fo",
  "te",
  "Fa",
  "T ",
  "|",
  "_",
  "+",
  "-",
];
const objects = [
  "iw",
  "aw",
  "iW",
  "aW",
  'i"',
  'a"',
  "i'",
  "a'",
  "i(",
  "a(",
  "ib",
  "i[",
  "a{",
  "iB",
  "ip",
  "ap",
];
const op = () => pick(["d", "d", "c", "y", "gu", "gU", "g~", ">", "<"]);
const motion = () => {
  const m = pick(motions);
  // Vim changes the whole line for "g~h" in the first column; that is a Vim bug, not a rule.
  return m === "0" ? m : pick(counts) + m;
};
const target = () => rnd(3) ? motion() : pick(objects);
const change = () => {
  const o = op();
  const own = { gu: "guu", gU: "gUU", "g~": "g~~" }[o] || o + o;
  const s = rnd(6) ? o + target() : pick(counts) + own;
  return o === "c" ? s + pick(["Q", "zz ", ""]) + "<Esc>" : s;
};
const command = () =>
  pick([
    change,
    change,
    change,
    motion,
    motion,
    () => pick(counts) + pick(["x", "X", "~", "J", "gJ", "D", "p", "P", "rZ", "u", "."]),
    () =>
      pick(counts) + pick(["i", "a", "I", "A", "o", "O", "s", "S", "C"]) + pick(["Q", "yo x"]) +
      "<Esc>",
    () => [
      pick(["v", "V"]),
      ...many(0, 2, motion),
      pick(["d", "y", "cQ<Esc>", "~", "u", "U", "J", ">", "<", "rZ", "p", "x", "<Esc>"]),
    ],
  ])();

const cases = many(Number(count), Number(count), () => {
  const t = text();
  let pos = rnd(t.length + 1);
  // Start where normal mode allows a caret.
  while (pos > 0 && (pos >= t.length || t[pos] === "\n") && t[pos - 1] !== "\n") pos--;
  // "rzylfa" gives "." , "p" and ";" something to act on.
  const parts = ["rz", "yl", "fa", ...many(1, 3, command).flat()];
  // On an empty line "yl" fails, and "p" would depend on the case before.
  if (/(^|\n)$/.test(t.slice(0, pos)) && /^(\n|$)/.test(t.slice(pos))) parts[1] = "yy";
  return { text: t, pos, parts, keys: parts.join("") };
});
const failures = await parity(cases, [kind], 6);
for (
  const f of failures.sort((a, b) =>
    a.keys.length * 3 + a.text.length - b.keys.length * 3 - b.text.length
  ).slice(0, 25)
) {
  const { got, want } = f;
  console.log(
    JSON.stringify([
      f.parts.slice(3).join(" "),
      f.pos,
      f.text,
      "GOT",
      got.text,
      got.pos,
      "WANT",
      want.text,
      want.pos,
    ]),
  );
}
console.log(`${cases.length - failures.length}/${cases.length} match Vim (seed ${seed}, ${kind})`);
process.exitCode = failures.length ? 1 : 0;
