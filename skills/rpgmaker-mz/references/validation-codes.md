# Validation codes

`rmmz validate` prints `LEVEL code  site` and a message. Levels: **error** (the game will
crash, soft-lock or misbehave), **warning** (probably a mistake), **info** (hygiene;
shown with `--info`). `--only code,code` filters; `--json` gives structured output with
`where` addresses usable in scripts. Exit status is 1 when there is any error.

A site such as `Map003 event #6 "Console" page 3 @6` means command index 6 of that page:
`rmmz event show 3 6 --page 3`.

`rmmz fix` (with `--dry-run` to preview) repairs the findings that have exactly one
right answer: `db-id-mismatch`, `db-index0` when the null was simply dropped,
`list-terminator`, `system-index0`. It never guesses at references, coordinates or
logic. Related whole-project views: `rmmz world` (unreachable maps, dead ends, one-way
and broken transfers), `rmmz plugin conflicts`, `rmmz notes` (which notetags are in use
and where: per-entry plugin configuration that this validator cannot interpret), and
`rmmz deploy-check` (leftover and backup files that would ship, development settings left
on, unlisted maps, missing and unreferenced assets). `rmmz map register <id>` fixes
`map-orphan` and `map-unregistered` by adding the missing map-list entry.

When the user asked for something else, report pre-existing findings rather than
silently fixing them: some are deliberate, and fixing story logic you do not understand
can break it. When the user asked you to find out what is wrong, fix the ones that
explain the symptoms or have a single right answer, and report the rest.

## Files and ids

| Code | Meaning | Fix |
|---|---|---|
| `file-unreadable` | Missing or invalid JSON | Restore from `.rmmz-backups/` or version control |
| `db-not-array`, `db-index0` | Top level is not an array / element 0 is not `null` | Restore the shape; ids are 1-based |
| `db-hole` | A `null` row in a database file | Put a blank row back; the editor crashes on holes |
| `db-id-mismatch` | A row's `id` differs from its array index | Set `id` to the index, or move the row back |
| `system-shape`, `system-index0` | `switches`/`variables` malformed | They are name arrays starting with `""` |

## Maps and events

| Code | Meaning | Fix |
|---|---|---|
| `map-file-missing` | `MapInfos` lists a map with no file | Restore the file or remove the entry |
| `map-orphan` | A `MapNNN.json` not in `MapInfos` | The editor ignores it and may reuse the id; register or delete it |
| `map-parent` | `parentId` points at a missing map | Set it to 0 or a real map |
| `map-data-size` | `data` length is not `width*height*6` | `rmmz map resize` (or restore); never edit width/height directly |
| `map-events` | `events` is not an array | Restore |
| `event-out-of-bounds` | Event position outside the map | `rmmz event move` |
| `event-overlap` | Two solid events on one tile | Move one or make it non-solid |
| `event-no-pages` | An event with no pages | Add a page or delete the event |
| `start-map`, `start-position`, `start-party` | Player start is invalid / party empty | Fix `System.startMapId/startX/startY/partyMembers` |
| `transfer-out-of-bounds` | Transfer destination outside the target map | Correct the coordinates (`rmmz map show <id>`) |

## Command list structure

`rmmz` refuses to save a list with any of these errors. Rebuild the block with the
EventBuilder rather than patching indents by hand.

| Code | Meaning |
|---|---|
| `list-missing`, `list-empty`, `list-terminator` | Not an array / empty / does not end with code 0 at indent 0 |
| `cmd-shape` | A command is not `{code, indent, parameters}` |
| `cmd-unknown` (warning) | A code the engine does not implement (some plugins add their own) |
| `indent-start`, `indent-jump`, `indent-drop` | Indentation that does not follow block structure |
| `block-empty` | A block opener not followed by a body one level deeper |
| `block-unterminated` | A block body that does not end with code 0 |
| `terminator-stray` (warning) | A code 0 in the middle of a block |
| `cont-orphan` | A continuation line (401, 405, 408, 505, 605, 655, 657) without its parent directly above. Typical cause: something inserted between a Show Text and its lines; the text is never shown. Fix: move the intruding command out, e.g. `move(list, 2, 2, 1)` in a run script (see `event-scripting.md`) |
| `branch-unclosed`, `loop-unclosed`, `choices-unclosed`, `battle-unclosed` | Missing 412 / 413 / 404 / 604 |
| `choices-count`, `choices-cancel`, `when-orphan` | Choice branches do not match the choice list |
| `label-missing` (warning) | Jump to a label that does not exist in the list |
| `break-outside-loop` (warning) | Break Loop with no enclosing Loop |
| `text-empty`, `text-overflow` (warning) | Message with no lines / more than 4 lines |
| `battle-no-branches` (warning) | Escape/lose allowed but no result branches |

## References

| Code | Meaning | Fix |
|---|---|---|
| `ref-missing` | A command, condition or database field points at a nonexistent entry or map | Point it at the right id, or create the entry |
| `map-unregistered` | A transfer targets a map whose `MapNNN.json` exists but which has no `MapInfos` entry. It works in the game, but the editor does not list the map and will overwrite the file when a new map gets that id | Add the MapInfos entry (or open the project in the editor and recreate the map properly); see also `map-orphan` |
| `ref-out-of-range` | Switch/variable id beyond the named range | `rmmz switch name <id> <name>` grows the table |
| `ref-zero` (warning) | A command refers to id 0 ("nothing selected" in the editor) | Choose a real entry |
| `asset-missing` | Referenced image/audio/effect file does not exist | Add the file or fix the name; the game halts with "Failed to load" when it is needed |
| `asset-case` (warning) | File exists with different capitalisation | Make the reference match exactly; it breaks outside Windows |
| `asset-empty` (warning) | The file exists but is 0 bytes | Replace it with a real file; it cannot be decoded |
| `self-switch-outside-map` (warning) | Self switch used in a common event or troop | In a common event it affects the calling event; in a troop it does nothing |

## Logic

| Code | Meaning |
|---|---|
| `self-switch-never-set` (warning) | A page requires a self switch that no command in the event turns ON |
| `autorun-lock` (warning) | An autorun page that never changes state, erases itself, transfers or calls other logic: it repeats forever and the player cannot move. Fix: end the page with `selfSwitch("A", true)` and add an empty second page conditioned on self switch A (recipe "Cutscene that plays once" in `event-scripting.md`), or Erase Event if it should replay on every visit |
| `never-written` (info) | A switch/variable is read but no event command writes it (maybe a plugin or script does) |
| `never-read` (info) | Written but never read: dead state, or read only by a plugin |
| `unnamed` (info) | A used switch/variable has no name; name it so it is visible in the editor |

Ids given to an enabled plugin through a typed parameter (`@type switch`, `variable`,
`item` ...) count as used by that plugin: they are skipped by `never-written`/`never-read`
and never handed out by `switch new` / `variable new`.

Script commands and damage formulas are scanned for `$gameSwitches.value(n)`,
`$gameVariables.setValue(n, ...)`, `v[n]` and similar literal uses; ids computed at
runtime and anything a plugin does internally are invisible to this analysis.

## Plugin commands in events

| Code | Meaning |
|---|---|
| `plugin-command-missing-plugin` | Event calls a plugin that is not in `js/plugins.js`: throws when the event runs |
| `plugin-command-disabled` | The plugin is listed but OFF: same failure |
| `plugin-command-unknown` (warning) | The plugin's header declares no such `@command` |
| `plugin-arg-unknown` (warning) | Argument name not declared by the command (typo, or the plugin changed) |
| `plugin-arg-missing` (info) | A declared argument is not set; the plugin receives `undefined` |
| `plugin-command-mv` (info) | An MV-style plugin command (code 356); does nothing in MZ unless a plugin handles it |

## Plugins (`rmmz plugin lint`; `validate` shows only the game-breaking ones)

| Code | Meaning |
|---|---|
| `plugins-unreadable`, `plugin-file-missing`, `plugin-duplicate` | `js/plugins.js` problems |
| `plugin-syntax` | JavaScript syntax error (with line); the game stops at boot |
| `plugin-base-missing`, `plugin-base-disabled`, `plugin-base-order` | A `@base` dependency is absent, OFF, or loaded later |
| `plugin-order` (warning) | `@orderAfter` / `@orderBefore` violated by the current list |
| `plugin-command-name` | `registerCommand` uses a plugin name that differs from the file name |
| `plugin-command-unregistered` | `@command` with no `registerCommand` |
| `plugin-command-undeclared` (warning) | `registerCommand` with no `@command` (cannot be selected in the editor) |
| `plugin-params-name` | Reads `PluginManager.parameters` under a name that is not its file name |
| `plugin-no-header`, `plugin-no-default-locale`, `plugin-target` (warnings) | Missing or MV-style annotation header |
| `plugin-type`, `plugin-default`, `plugin-options`, `plugin-parent` (warnings) | Annotation mistakes the editor tolerates silently |
| `plugin-struct-missing`, `plugin-dup-param`, `plugin-dup-command`, `plugin-dup-arg`, `plugin-empty-name` | Annotation errors |
| `plugin-mv-command` (warning) | Overrides the MV `pluginCommand` hook and registers no MZ commands |
| `plugin-scaffold` (warning) | `rmmz plugin new` placeholders are still in the file (`// TODO: implement`, default help text) |
| `plugin-obfuscated`, `plugin-no-desc`, `plugin-no-author`, `plugin-no-help` (info) | Informational |

Third-party plugins often trip the annotation warnings and work anyway. Fix the user's
own plugins; for others, report only what breaks the game.
