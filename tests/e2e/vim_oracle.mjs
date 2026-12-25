// Runs cases through real Vim so the engine is checked against Vim, not against our memory of it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { tokens } from "./harness.mjs";

export function runVim(cases) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vim-oracle-"));
  const input = path.join(dir, "in.json"), output = path.join(dir, "out.json");
  writeFileSync(
    input,
    JSON.stringify(cases.map((c) => ({
      lines: c.text.split("\n"),
      pos: c.pos,
      // Vim drops queued keys when a command fails, so feed one command at a time.
      parts: (c.parts || [c.keys]).map((k) => tokens(k).map((t) => (t === "<" ? "<lt>" : t)).join("")),
    }))),
  );
  const script = path.join(dir, "run.vim");
  writeFileSync(
    script,
    `
set nocompatible backspace=indent,eol,start encoding=utf-8 shiftwidth=2 expandtab noautoindent
set startofline nojoinspaces nowrapscan viminfo= belloff=all
let out = []
for c in json_decode(join(readfile('${input}'), "\\n"))
  enew!
  set undolevels=-1
  call setline(1, c.lines)
  set undolevels=1000
  call setreg('"', '')
  call setpos("''", [0, 1, 1, 0])
  " Offset (in characters) to line and column.
  let left = c.pos
  let l = 0
  while l < len(c.lines) - 1 && left > strchars(c.lines[l])
    let left -= strchars(c.lines[l]) + 1
    let l += 1
  endwhile
  call cursor(l + 1, byteidx(c.lines[l] . ' ', left) + 1)
  for part in c.parts
    let keys = substitute(part, '<[A-Z][A-Za-z-]*.\\?>\\|<lt>', '\\=eval("\\"\\\\" . submatch(0) . "\\"")', 'g')
    try
      call feedkeys(keys, 'tx')
    catch
    endtry
  endfor
  let before = getline(1, line('.') - 1)
  let off = 0
  for b in before
    let off += strchars(b) + 1
  endfor
  let off += strchars(strpart(getline('.'), 0, col('.') - 1))
  call add(out, {'text': join(getline(1, '$'), "\\n"), 'pos': off})
endfor
call writefile([json_encode(out)], '${output}')
qa!
`,
  );
  try {
    execFileSync("vim", ["-Nu", "NONE", "-i", "NONE", "-n", "-es", "-S", script], {
      timeout: 60000,
      stdio: "ignore",
    });
  } catch (e) {
    if (e.code === "ENOENT") return null; // Vim isn't installed.
  }
  return JSON.parse(readFileSync(output, "utf8"));
}
