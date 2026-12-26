# Contributing

Found a bug? [Open an issue](https://github.com/B-Eddie/everythingvim/issues) with the site, your
browser, the keys you pressed, and what you expected.

## Running it from source

**Chrome:** open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and pick
this folder.

**Firefox:** run `deno install` and `./make.js package`, open
`about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on** and pick
`dist/firefox/manifest.json`.

You need [Deno](https://deno.land) 2.9 or later for the build and unit tests, and Node for the
browser tests.

## Building the store packages

On macOS or Linux, with Deno 2.9 or later:

    deno install                   # once, gets the packages the build script uses
    ./make.js package

This writes `dist/vim-everywhere-chrome-<version>.zip` and
`dist/vim-everywhere-firefox-<version>.zip`. Nothing is minified or bundled.
`content_scripts/vim_edit/vim_motions_inline.js` is generated from `vim_motions.json` by
`python3 build_scripts/gen_motions_inline.py`.

## How it's put together

Page navigation is [Vimium](https://github.com/philc/vimium)'s code. Text editing is ours:

| File                                            | What it does                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `content_scripts/mode_edit.js`                  | Gets every key first, and decides who handles it. Draws the block cursor and mode indicator |
| `content_scripts/vim_edit/vim_core.js`          | Vim itself, working on plain text. No page access                                           |
| `content_scripts/vim_edit/vim_executor.js`      | Reads and changes text fields, rich text and framework editors                              |
| `content_scripts/vim_edit/vim_docs_executor.js` | Does the same for Google Docs                                                               |
| `content_scripts/vim_edit/vim_motions.json`     | The key table. Run `python3 build_scripts/gen_motions_inline.py` after changing it          |

Some things to know:

- `mode_edit.js` has to load before `vimium_frontend.js`, so that it sees keys first.
- Framework editors (ProseMirror, Slate and so on) keep their own copy of the text. We change it
  through the browser's input events, wait, and check the result. If the editor refuses, we open the
  text in a pop-up box and write it back on `Esc`.
- Google Docs draws text on a canvas. We read it from the hidden copy that Docs makes for Braille
  displays, and change it by selecting text and sending Docs the same events as typing.
- Colors come from `lib/theme.js`. Use its variables, not literal colors. All themes are dark.
- Some setting names still start with `everythingVim`, the old name. Don't rename them, or people
  lose their settings.

## Tests

    ./make.js test                 # unit and DOM tests
    ./make.js check                # formatting and lint
    ./make.js package              # builds dist/, which the Firefox tests load
    cd tests/e2e && npm install    # once

    node parity.mjs textarea       # 532 edits compared with real Vim (needs vim installed)
    node parity.mjs contenteditable
    node fields.mjs                # how different sites' fields behave
    node editors.mjs tiptap slate  # framework editors, by name
    node docs.mjs                  # Google Docs, against a stand-in page
    node nav.mjs                   # page navigation and code editors
    node welcome.mjs               # what a new user sees
    node site.mjs                  # the website, after ./make.js website

Set `BROWSER=firefox` to run `fields`, `parity` and `editors` in Firefox. For `nav`, run
`node nav.mjs firefox`.

The Docs tests use a stand-in page, so also try changes to that file in a real document.

## Website and store listing

`website/` is the site. `./make.js website` copies in the editor it demonstrates and the command
reference, so run it after changing either. `store/` has the listing text and the scripts that make
the store images.
