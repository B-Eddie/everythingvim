# Vim Everywhere

Vim keys for the whole browser: real Vim editing in Google Docs, Gmail and every text field, plus
[Vimium](https://github.com/philc/vimium)'s keyboard navigation for pages, links and tabs. Free and
open source.

**Install:**
[Chrome, Edge, Brave and Arc](https://chromewebstore.google.com/detail/mglliapjiolajkmcfaombcifockgaekc)
· [Firefox](https://addons.mozilla.org/firefox/addon/everything-vim/) ·
[Try the editor on the website](https://vim-everywhere.vercel.app)

![The search box open over a web page](store/images/4-search.png)

If you use Vimium, turn it off after installing this. Both answer the same keys.

Vim Everywhere was called Everything Vim before version 1.1.0.

## Editing text

Fields start in insert mode, so typing works as usual. Press `Esc` for normal mode, and `Esc` again
to leave the field.

| Keys                                        | What they do                                     |
| ------------------------------------------- | ------------------------------------------------ |
| `i` `a` `I` `A` `o` `O`                     | Start typing                                     |
| `h` `j` `k` `l` `w` `b` `e` `0` `^` `$` `%` | Move                                             |
| `f` `t` `F` `T` `;` `,` `gg` `G` `{` `}`    | Jump                                             |
| `d` `c` `y` `>` `<` `gu` `gU`               | Operators, with any motion, count or text object |
| `iw` `i"` `i(` `it` `ip` and `a…`           | Text objects                                     |
| `v` `V` `gv` `o`                            | Visual mode                                      |
| `x` `r` `~` `J` `p` `P` `u` `Ctrl-R` `.`    | Everyday edits, undo and repeat                  |
| `"a` `m` `` ` `` `q` `@`                    | Registers, marks and macros                      |
| `/` `?` `n` `N` `*` `#`                     | Search                                           |
| `:s` `:g/…/d` `:sort` with ranges           | Commands                                         |

Where it works:

- **Plain text fields:** any `<textarea>` or text `<input>`.
- **Rich text:** Gmail and other `contenteditable` fields, and editors built on ProseMirror, TipTap,
  Lexical, Slate, Quill, Draft.js and CKEditor. Formatting is kept.
- **Google Docs:** see below.
- **Code editors:** Monaco, CodeMirror and Ace keep their own keys, since most have a Vim mode.

### Google Docs

Docs draws its text as a picture. The extension can read it once accessibility support is on, which
Google saves to your account:

1. Open a document and choose **Tools > Accessibility**.
2. Tick **Turn on screen reader support** and **Turn on Braille support**, then click **OK**.
3. Reload the document and press `Esc`.

Macros don't work in Docs.

## Browsing

Type `?` on any page to see these keys.

Navigating the current page:

    ?       show the help dialog for a list of all available keys
    h       scroll left
    j       scroll down
    k       scroll up
    l       scroll right
    gg      scroll to top of the page
    G       scroll to bottom of the page
    d       scroll down half a page
    u       scroll up half a page
    f       open a link in the current tab
    F       open a link in a new tab
    r       reload
    gs      view source
    i       enter insert mode -- all commands will be ignored until you hit Esc to exit
    yy      copy the current url to the clipboard
    yf      copy a link url to the clipboard
    gf      cycle forward to the next frame
    gF      focus the main/top frame

Navigating to new pages:

    o       Open URL, bookmark, or history entry
    O       Open URL, bookmark, history entry in a new tab
    b       Open bookmark
    B       Open bookmark in a new tab

Using find:

    /       enter find mode
              -- type your search query and hit enter to search, or Esc to cancel
    n       cycle forward to the next find match
    N       cycle backward to the previous find match

For advanced usage, see [regular expressions](https://github.com/philc/vimium/wiki/Find-Mode) on the
wiki.

Navigating your history:

    H       go back in history
    L       go forward in history

Manipulating tabs:

    J, gT   go one tab left
    K, gt   go one tab right
    g0      go to the first tab. Use ng0 to go to n-th tab
    g$      go to the last tab
    ^       visit the previously-visited tab
    t       create tab
    yt      duplicate current tab
    x       close current tab
    X       restore closed tab (i.e. unwind the 'x' command)
    T       search through your open tabs
    W       move current tab to new window
    <a-p>   pin/unpin current tab

Using marks:

    ma, mA  set local mark "a" (global mark "A")
    `a, `A  jump to local mark "a" (global mark "A")
    ``      jump back to the position before the previous jump
              -- that is, before the previous gg, G, n, N, / or `a

Additional advanced browsing commands:

    ]], [[  Follow the link labeled 'next' or '>' ('previous' or '<')
              - helpful for browsing paginated sites
    <a-f>   open multiple links in a new tab
    gi      focus the first (or n-th) text input box on the page. Use <tab> to cycle through options.
    gu      go up one level in the URL hierarchy
    gU      go up to root of the URL hierarchy
    ge      edit the current URL
    gE      edit the current URL and open in a new tab
    zH      scroll all the way left
    zL      scroll all the way right
    v       enter visual mode; use p/P to paste-and-go, use y to yank
    V       enter visual line mode
    R       Hard reload the page (skip the cache)

Vim Everywhere supports command repetition so, for example, hitting `5t` will open 5 tabs in rapid
succession. `<Esc>` (or `<c-[>`) will clear any partial commands in the queue and will also exit
insert and find modes.

There are additional commands which aren't included in this README; refer to the help dialog (type
`?`) for a full list.

## Custom Key Mappings

You may remap or unmap any of the default key bindings in the "Custom key mappings" on the options
page.

Enter one of the following key mapping statements per line:

- `map key command`: Maps a key to an Vim Everywhere command. Overrides Chrome's default behavior
  for that key, if any.
- `unmap key`: Unmaps a key and restores Chrome's default behavior (if any).
- `unmapAll`: Unmaps all bindings. This is useful if you want to completely wipe Vim Everywhere's
  defaults and start from scratch with your own setup.

Examples:

- `map <c-d> scrollPageDown` maps ctrl+d to scrolling the page down. Chrome's default behavior of
  showing a bookmark dialog is suppressed.
- `map r reload hard` maps the r key to reloading the page, and also includes the "hard" option to
  hard-reload the page.
- `unmap <c-d>` removes any mapping for ctrl+d and restores Chrome's default behavior.
- `unmap r` removes any mapping for the r key.

See the [command reference](https://vim-everywhere.vercel.app/commands) for every Vim Everywhere
command and its options.

You can add comments to key mappings by starting a line with `"` or `#`.

The following special keys are available for mapping:

- `<c-*>`, `<a-*>`, `<s-*>`, `<m-*>` for ctrl, alt, shift, and meta (command on Mac) respectively
  with any key. Replace `*` with the key of choice.
- `<left>`, `<right>`, `<up>`, `<down>` for the arrow keys.
- `<f1>` through `<f12>` for the function keys.
- `<space>` for the space key.
- `<tab>`, `<enter>`, `<delete>`, `<backspace>`, `<insert>`, `<home>` and `<end>` for the
  corresponding non-printable keys.

Shifts are automatically detected so, for example, `<c-&>` corresponds to ctrl+shift+7 on an English
keyboard.

## New tab pages

Browsers don't let extensions run on their own new tab page. To use the keys there, install the
[Vimium New Tab Page](https://github.com/philc/vimium-new-tab/) extension, which replaces it with a
blank page.

## Custom search engines

You can give a search engine a keyword in **Options > Custom search engines**, one per line:

    w: https://en.wikipedia.org/w/index.php?title=Special:Search&search=%s Wikipedia

Then press `o`, type `w`, a space and your search. Vim Everywhere asks some sites, Wikipedia
included, for suggestions as you type. The search text goes to that site only.

## Privacy

The extension has no server, accounts or tracking. See the
[privacy policy](https://vim-everywhere.vercel.app/privacy).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for how to run it from source, how it's put together and how
to test it. Problems go in the [issue tracker](https://github.com/B-Eddie/everythingvim/issues).
Changes in each version are in the [changelog](CHANGELOG.md).

## License

MIT, see [MIT-LICENSE.txt](MIT-LICENSE.txt). Built on [Vimium](https://github.com/philc/vimium),
copyright (c) Phil Crosby, Ilya Sukhar.
