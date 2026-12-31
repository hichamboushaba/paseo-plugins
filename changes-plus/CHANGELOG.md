# Changelog

## Unreleased

### Changed
- Restyled controls to match the shared Paseo Plugin Kit.

### Added
- Initial release (`0.1.0`) of Changes+ (`paseo-changes-plus`) for Paseo `>=0.23.0`, with a static **Changes+** tab title.
- One list of every changed file with sticky, collapsible headers, and a folder sidebar that filters the list or jumps to a file.
- All changes, Uncommitted and single-commit scopes with scope-aware re-anchoring. Outdated threads stay on their file with the original lines quoted.
- Unified and Split syntax-highlighted diff viewer with intraline word highlights, wrapped long lines, expandable context lines, and multi-line selection by mouse or touch.
- Inline AI discussion threads backed by background Paseo agents with adaptive main-chat context (`buildForkContext` and `search_main_chat`), per-thread Ask/Edit mode, concurrency edit lock, hash-verified Undo, a Threads list that opens any thread, and Send to main chat.
