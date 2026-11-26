# Changelog

All notable changes to this package are documented here. This project follows [Semantic Versioning](https://semver.org/).

## 1.2.0 - Unreleased

Package metadata only. No code or behavior changes.
- Package metadata: author, funding link, homepage, repository and issue tracker in `package.json`, and the copyright holder in `LICENSE`.

## 1.0.0 - 2026-11-26

First release.

- Prompts: `text` (`initial`, `default`, `placeholder`, `required`, sync/async `validate`, `transform`), `password` (masked, never echoed), `confirm` (`y`/`n`, custom labels), `number` (`min`/`max`/`step`, arrow keys, `float`), `select` (arrow/`j`/`k`, disabled choices with reasons, hints, scrolling with `pageSize`, optional type-to-filter), `multiselect` (space, `a` all, `i` invert, `min`/`max`/`required`, `validate`), `autocomplete` (static `choices` or async `source` with `AbortSignal`) and `list` (separated values).
- `quizzo([...])` / `prompt([...])` asks questions in order with `when` conditions, `message` functions and pre-filled `answers`, and infers the answers object type (choice values become literal unions).
- Ctrl+C and Esc reject with `CancelError` (`isCancel()` helper); `signal: AbortSignal` support on every prompt. Raw mode and cursor are always restored, including when a callback throws.
- Non-TTY mode: reads one line per prompt (empty line or end of input = default); invalid answers reject with `PromptError`.
- Injectable `input`/`output` streams, keys typed ahead carry over to the next prompt.
- Themes (symbols and styles), `configure()` defaults, `NO_COLOR`/`FORCE_COLOR`, ASCII fallback symbols for legacy Windows consoles.
- ESM + CommonJS, zero dependencies.
