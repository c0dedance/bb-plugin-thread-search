# bb-plugin-thread-search

[中文说明](#中文说明) · [English](#english)

---

## 中文说明

基于 **本地 SQLite 索引 + BB 内置 AI** 的历史会话自然语言搜索插件，无需额外配置外部 API Key，即可快速找回过往对话与具体消息位置。

### 安装

要求 BB 版本 `>= 0.52`。在终端执行：

```sh
bb plugin install https://github.com/c0dedance/bb-plugin-thread-search
```

> 本地源码安装：`bb plugin install <插件目录路径> --yes`

### 使用方式

1. **Spotlight 搜索浮层（快捷键）**
   - **打开面板**：按 `Cmd+Shift+K`（Windows/Linux 为 `Ctrl+Shift+K`，可在 **Settings → Keyboard** 重新绑定），或点击侧边栏底部的搜索按钮。
   - **两段式搜索**：
     - **直接输入**：毫秒级本地检索，支持中英文关键词及时间意图（如 `今天`、`昨天`、`上周`、`最近3天`、`last week`）。
     - **按 `Enter`**：调用 BB 内置 AI 进行语义匹配排序，并附带匹配原因。
   - **打开结果**：选中后按 `Enter` 直接跳转到命中的具体消息；按 `Cmd+Enter`（或 `Ctrl+Enter`）在分屏中打开。

2. **命令行（CLI）**
   ```sh
   bb thread-search search "上周排查登录报错的会话"   # AI 语义搜索
   bb thread-search search "关键词" --local          # 仅本地离线检索
   bb thread-search status                           # 查看索引统计
   bb thread-search reindex [--force]                # 增量同步 / 强制重建索引
   ```
   > 常用过滤参数：`--project <id>`、`--active-only`、`--limit <1-50>`、`--json`

3. **对话中直接调用**
   - 安装后自带 `thread-search` Skill，在任意 BB 对话中直接让 Agent 帮你检索过往会话即可。

### 常用配置

可在 **Settings → Installed plugins** 或通过 `bb plugin config thread-search` 修改：
- `aiProvider` / `aiModel` / `aiReasoningLevel`：指定语义搜索使用的内置 AI 与推理强度（`auto` / `low` / `medium`）
- `includeArchivedByDefault`：默认是否包含已归档会话（默认 `true`）
- `maxCandidatesForAi`：送入 AI 排序的候选会话上限（`20–150`，默认 `100`）
- `aiTimeoutSeconds`：AI 搜索超时时间（`10–120` 秒，默认 `40`）

---

## English

Natural language semantic search across all your BB threads — powered by a local SQLite index + BB's built-in AI (no external API keys required).

### Installation

Requires BB `>= 0.52`:

```sh
bb plugin install https://github.com/c0dedance/bb-plugin-thread-search
```

### Usage

- **Global Spotlight Overlay (`Cmd+Shift+K` / `Ctrl+Shift+K`)**: Press the shortcut anywhere in BB (rebindable in **Settings → Keyboard**) or click the search button in the sidebar footer.
  - **Instant Local Search (<30ms)**: Multi-field CJK + Latin matching with natural-language time (`今天`, `昨天`, `上周`, `最近3天`, `today`, `yesterday`, `last week`), project, and archive intent parsing.
  - **BB Built-in AI Semantic Search (`Enter`)**: Ranks indexed candidates by semantic meaning using BB's built-in AI and explains *why* each thread matches.
  - **Direct Jump & Split View**: Press `Enter` on a result to jump straight to the matched message (`messageSeq`), or `Cmd/Ctrl+Enter` to open in a split pane.
- **CLI**:
  ```sh
  bb thread-search status
  bb thread-search reindex [--force]
  bb thread-search search "上周排查登录报错的会话" [--local] [--project <id>] [--active-only]
  ```
- **Agent Skill**: Includes the `thread-search` skill so BB agents can search your past threads directly in chat.
- **Settings** (`Settings → Installed plugins` or `bb plugin config thread-search`): `aiProvider`, `aiModel`, `aiReasoningLevel`, `includeArchivedByDefault`, `maxCandidatesForAi`, `aiTimeoutSeconds`.

### Development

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
