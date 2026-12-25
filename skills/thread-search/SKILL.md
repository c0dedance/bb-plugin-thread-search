---
name: thread-search
description: "Search past BB threads using natural language via the Thread Search plugin's local SQLite index and BB built-in AI."
---

# Thread Search

Use `bb thread-search` to inspect the local thread index or search past conversations by natural language intent.

## Commands

- `bb thread-search status [--json]` — Show indexed thread/message counts, project breakdown, and last sync time.
- `bb thread-search reindex [--force] [--json]` — Incrementally sync (or force-rebuild) the local SQLite index of visible active and archived threads.
- `bb thread-search search <query> [--local] [--project <id>] [--active-only] [--limit <1-50>] [--json]` — Search threads using natural language. Defaults to BB built-in AI semantic matching over the indexed thread catalog; pass `--local` for instant offline lexical + time/project intent search.

## UI & Shortcut

- Press `Cmd+Shift+K` (macOS) / `Ctrl+Shift+K` (rebindable in **Settings → Keyboard**) or click the Sparkles button in the sidebar footer to open the Spotlight search overlay.
- Type to filter instantly via local index; press `Enter` to invoke BB built-in AI semantic search; press `Enter` on a result to jump directly to the matched message or `Cmd/Ctrl+Enter` to open in a split pane.

## Settings (`bb plugin config thread-search`)

- `aiProvider`: Optional BB provider ID for semantic search workers (blank = auto-select available provider).
- `aiModel`: Optional model ID (blank = provider default).
- `aiReasoningLevel`: `auto` (prefers `low`), `low`, or `medium`.
- `includeArchivedByDefault`: Whether archived threads are included by default (`true`).
- `maxCandidatesForAi`: Candidate catalog cap (`20`–`150`, default `100`).
- `aiTimeoutSeconds`: Timeout for AI semantic search worker (`10`–`120`, default `40`).
