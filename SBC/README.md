# Oracle SBC ACLI Simulator & Configuration Console

A two-part offline testing environment built from the Oracle Communications
SBC **ACLI Reference Guide** (G49656-04): a command-line simulator and a
graphical configuration console, both driven by the same real, extracted
parameter data — and both reading/writing the **same shared lab
configuration**, so anything you build in one shows up in the other.

## Launching it

Double-click `index.html` for the ACLI (command-line) console, or
`gui.html` for the graphical configuration console. Both link to each other
in their header. Fully offline — no server, no internet connection, no
install required, though see the note on saving below.

## What's in the box

| File            | Purpose                                                              |
|-----------------|-----------------------------------------------------------------------|
| `index.html` / `app.js` | The ACLI (terminal) simulator                                 |
| `gui.html` / `gui.js` / `gui.css` | The graphical configuration console                 |
| `styles.css`    | ACLI console look & feel                                              |
| `acli_data.js`  | The entire reference guide, parsed into structured JSON — shared by both consoles |
| `build-pipeline/` | The Python extraction/parsing scripts and raw structured JSON, for transparency and re-generation |

## Saving your work — how it actually works

Both consoles auto-save every change to your browser's local storage as you
go, using the exact same storage key, so switching between the ACLI console
and the GUI console (as tabs on the same page/folder) shows a consistent
configuration.

**Important caveat, tested and confirmed:** browsers block local storage
entirely for pages opened directly as a file (`file://...index.html`) — this
is a real browser security restriction, not a bug in this app. When that
happens, both consoles clearly tell you so on load and fall back to their
primary save mechanism instead:

- **Export Config** (button in the header of both consoles) downloads your
  entire lab configuration as a `.json` file you keep on your computer.
- **Import Config** loads it back in — in either console, since they share
  the exact same file format.
- In the ACLI console, `save-config` and `activate-config` are also wired
  to real behavior (not just documentation lookup) and will tell you plainly
  whether the save actually persisted or not.

If you want real auto-save between visits without manually exporting each
time, serve the folder instead of double-clicking it:
```
cd path/to/acli-simulator
python3 -m http.server 8000
```
then open `http://localhost:8000`.

## The GUI Configuration Console

Modeled on the real Session Element Manager's structure (navigation pane
organized exactly like the ACLI's own configure-terminal tree, object lists,
click-to-configure dialogs) — not a pixel-for-pixel reproduction of Oracle's
proprietary interface, but a faithful, functional recreation of how it's
organized and how configuring an element actually works.

Every configuration dialog is auto-generated from the same real parameter
data as the ACLI console — dropdowns for enumerated values, number inputs
for ranged values, text fields otherwise — and every dialog has an
**"Equivalent ACLI"** tab showing you the exact command sequence that
produces the same result, so both interfaces visibly teach the same
underlying configuration.

## Known data-accuracy fixes in this revision

A user caught that `system-access-list` was reachable directly from the
config root instead of requiring `system` first. Root-caused to page-wrap
artifacts in the source PDF's own path descriptions (missing punctuation,
truncated text) breaking the extraction script's pattern matching. Fixed
the parser and added a validation pass that checks every sub-element's
resolved path actually ends with its own name — this caught and corrected
**11 more** silently-misplaced elements (including `session-agent`, which
was incorrectly sitting at the tree root instead of nested under
`session-router`) beyond the one originally reported. All 234 elements are
now placed in exactly one correct location in the tree (up from 230/234).

## What's new in this revision

A **Scenarios** tab alongside Config Tree, Commands, and Search — three
real-world guided walkthroughs (a basic SIP trunk build, locking a realm
down with an ACL, bringing up an HA pair), each showing the real command
sequence with a plain-language reason for every line. Type
`run scenario <name>` at the `ORACLE#` prompt and watch it type itself into
the terminal live, or work through it yourself first and use it to check
your work.

## What was extracted from the PDF

- **234 configuration elements** (chapters "ACLI Configuration Elements A-M / N-Z"),
  each with its full parameter list — name, description, default value, and
  valid values — plus its exact navigation path in the config tree.
- **214 ACLI commands** (chapters "ACLI Commands A-M / N-Z"), each with its
  description, syntax, arguments, and documented example.

This was done with a custom text-extraction + parsing pipeline (not manual
transcription), matching every entry against the guide's own table of
contents to make sure nothing was dropped.

## How to use the ACLI console

1. **Log in** — any username/password works (this is a simulator).
2. `enable` → privileged mode. `configure terminal` → configuration mode.
3. Navigate by typing category or element names, same as the real ACLI —
   e.g. `media-manager` then `realm-config`.
4. Inside an element: `<parameter> <value>` to set a field, `show` to view
   current values, `no <parameter>` to reset one, `done` to save, `exit` to
   leave.
5. `show running-config` any time to see everything you've built.
6. `help <name>` or `?` for documentation lookup on any of the 448 commands
   and elements — works from anywhere, not just when you're "inside" it.
7. `Tab` for completions.

## How to use the GUI console

1. Click through the left navigation pane the same way you'd navigate the
   ACLI's menu tree.
2. Click a configuration element to see its existing instances, or
   **+ Add New** to create one.
3. Fill in the auto-generated form — field types (dropdown, number, text)
   are inferred from each parameter's real documented valid values.
4. Check the **Equivalent ACLI** tab before saving to see the exact command
   sequence you're about to produce.
5. **Save** commits it to your shared lab configuration — switch to the
   ACLI console and run `show running-config` to see it there too.
