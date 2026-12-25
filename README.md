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

## Usage

### 1. Global Spotlight Overlay (`Cmd+Shift+K` / `Ctrl+Shift+K`)

- **Open**: Press `Cmd+Shift+K` (`Ctrl+Shift+K` on Windows/Linux, rebindable in **Settings → Keyboard**) or click the search button in the sidebar footer.
- **Two-stage search**:
  - **Type to filter (<30ms)**: Instant local SQLite search with CJK + Latin matching and natural-language time cues (`today`, `yesterday`, `last week`, `今天`, `昨天`, `上周`, `最近3天`), project hints, and archive intent.
  - **Press `Enter`**: Run BB built-in AI semantic ranking over candidate threads with short explanations of *why* each thread matches.
- **Open results**: Press `Enter` to jump straight to the matched message (`messageSeq`), or `Cmd+Enter` / `Ctrl+Enter` to open in a split pane.

### 2. CLI

```sh
bb thread-search search "last week login error"   # AI semantic search
bb thread-search search "keyword" --local         # Offline local search only
bb thread-search status                           # Show index statistics
bb thread-search reindex [--force]                # Sync or force-rebuild local index
```

> Common filters: `--project <id>`, `--active-only`, `--limit <1-50>`, `--json`

### 3. Agent Skill

Includes the `thread-search` skill so BB agents can search your past conversations directly in chat.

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
