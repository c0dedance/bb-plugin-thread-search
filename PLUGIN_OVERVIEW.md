Locate any past conversation even when you only remember the topic, project, or rough timeframe. Press one shortcut, type what you recall in natural language, and jump straight to the matching message.

## What you get

- **Global Spotlight overlay**: Press `Cmd+Shift+K` (`Ctrl+Shift+K` on Windows/Linux, rebindable in Settings → Keyboard) or click the Sparkles icon in the sidebar footer to search without leaving your current view.
- **Two-stage search**: Typing filters your local SQLite index immediately with Chinese and English time cues (`today`, `yesterday`, `last week`, `今天`, `上周`, `最近3天`), project hints, and archive toggles. Press `Enter` to run semantic ranking using your built-in BB AI provider with short explanations of why each thread matched.
- **Direct message jump and split view**: Press `Enter` on a result to jump directly to the matched message (`messageSeq`), or `Cmd+Enter` (`Ctrl+Enter`) to open it in a split pane.
- **CLI and bundled skill**: Run `bb thread-search status`, `bb thread-search reindex`, and `bb thread-search search "<query>"` from any terminal or agent thread.

## How it works

Thread Search keeps an incremental local SQLite index of your visible active and archived threads (titles, user prompts, assistant reply summaries, and message sequence numbers) inside BB's plugin storage, staying in sync via thread lifecycle events. When you trigger AI semantic search, it spawns a temporary hidden BB worker thread over a compact candidate catalog, validates every returned thread ID and message anchor against the local index, caches repeated queries, and stops, archives, and deletes the worker immediately after completion.

## Requirements

- Local instant search works completely offline with no external service or API key.
- AI semantic ranking uses any enabled BB agent provider you already configured (configurable in plugin settings via `aiProvider`, `aiModel`, and `aiReasoningLevel`). No separate embedding service or external API key is needed.
