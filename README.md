# bb-plugin-thread-search

Natural language semantic search across all your BB threads — powered by a local SQLite index + BB's built-in AI (no external API keys required).

## Features

- **Global Spotlight Overlay (`Cmd+Shift+K` / `Ctrl+Shift+K`)**: Press the shortcut anywhere in BB (or click the Sparkles icon in the sidebar footer) to search conversations without leaving your current flow.
- **Two-stage Retrieval**:
  - **Instant Local Search (<30ms)**: Multi-field CJK + Latin matching with natural-language time (`今天`, `昨天`, `上周`, `最近3天`), project, and archive intent parsing.
  - **BB Built-in AI Semantic Search (`Enter`)**: Feeds a compact catalog of indexed threads (titles, user prompts, assistant summaries, and `#msg` anchors) to a hidden BB worker thread to rank by semantic meaning and explain *why* each thread matches.
- **Exact Message Jump & Split Open**: Press `Enter` on a result to jump straight to the matched message (`navigate.toThread(id, { messageSeq })`), or `Cmd/Ctrl+Enter` to open it in a split pane.
- **Zero-clutter Incremental SQLite Index**: Automatically syncs visible active & archived threads on startup and reacts to `thread.idle`, `thread.archived`, `thread.unarchived`, and `thread.deleted` events; temporary AI workers are always stopped, archived, and deleted in `finally`.

## Development

```bash
# Typecheck
npx tsc --noEmit

# Build bundles
bb plugin build

# Run tests
node --test tests/plugin.test.mjs

# Install into local BB
bb plugin install . --yes

# Live dev reload loop
bb plugin dev
```

## CLI

```bash
bb thread-search status
bb thread-search reindex [--force]
bb thread-search search "上周排查登录报错的会话" [--local] [--project <id>] [--active-only]
```
