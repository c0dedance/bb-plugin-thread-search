# bb-plugin-thread-search

English | [简体中文](./README.zh-CN.md)

Natural language semantic search across all your BB threads — powered by a local SQLite index and BB's built-in AI (no external API keys required).

## Installation

Requires BB `>= 0.52`:

```sh
# Install from BB Community Marketplace
bb plugin install thread-search

# Or install directly from GitHub
bb plugin install https://github.com/c0dedance/bb-plugin-thread-search
```

> Local source install: `bb plugin install <path-to-plugin> --yes`

## Usage Tutorial

### 1. Open Spotlight & Instant Local Search (`Cmd+Shift+K` / `Ctrl+Shift+K`)

Press `Cmd+Shift+K` (`Ctrl+Shift+K` on Windows/Linux, rebindable in **Settings → Keyboard**) anywhere in BB, or click the **Search** icon in the sidebar footer to open the Spotlight overlay.

As you type, the local SQLite index filters threads in milliseconds — supporting CJK + Latin keywords, project filtering, archive toggles, and natural-language time cues (`today`, `yesterday`, `last week`, `今天`, `昨天`, `上周`, `最近3天`):

![Instant local search in Spotlight](./screenshots/spotlight-local-search.png)

### 2. AI Semantic Search & Direct Jump (`Enter`)

When you only recall the topic rather than exact words, press **`Enter`** (or click **`AI 检索`**) to rank candidate threads with BB's built-in AI. Each result explains *why* it matched and lets you jump straight to the exact message:

- **`Enter`**: Jump directly to the matched message (`messageSeq`).
- **`Cmd+Enter` / `Ctrl+Enter`**: Open the thread in a split pane.
- **`Shift+Enter`**: Re-run AI semantic ranking (bypasses cache).

![AI semantic search results with match reasons](./screenshots/spotlight-ai-search.png)

### 3. Settings & Index Management

Open **Settings → Installed plugins → Thread Search** to configure the built-in AI provider/model/reasoning effort, archive defaults, candidate cap, and timeout — or inspect index statistics and trigger incremental sync / full rebuild manually:

![Thread Search plugin settings and index status](./screenshots/plugin-settings.png)

### 4. CLI & Agent Skill

```sh
bb thread-search search "last week login error"   # AI semantic search
bb thread-search search "keyword" --local         # Offline local search only
bb thread-search status                           # Show index statistics
bb thread-search reindex [--force]                # Sync or force-rebuild local index
```

- Common filters: `--project <id>`, `--active-only`, `--limit <1-50>`, `--json`.
- **Agent Skill**: Includes the `thread-search` skill so BB agents can search your past conversations directly in chat.

## Configuration

Configurable in **Settings → Installed plugins** or via `bb plugin config thread-search`:

- `aiProvider` / `aiModel` / `aiReasoningLevel`: Built-in AI provider, model, and reasoning effort (`auto` / `low` / `medium`) for semantic search.
- `includeArchivedByDefault`: Include archived threads by default (`true`).
- `maxCandidatesForAi`: Max candidate threads sent to AI (`20–150`, default `100`).
- `aiTimeoutSeconds`: AI semantic search timeout in seconds (`10–120`, default `40`).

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
