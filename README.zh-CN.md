# bb-plugin-thread-search

[English](./README.md) | 简体中文

基于 **本地 SQLite 索引 + BB 内置 AI** 的历史会话自然语言搜索插件，无需额外配置外部 API Key，即可快速找回过往对话与具体消息位置。

## 安装

要求 BB 版本 `>= 0.52`：

```sh
# 从 BB 社区市场安装
bb plugin install thread-search

# 或直接从 GitHub 安装
bb plugin install https://github.com/c0dedance/bb-plugin-thread-search
```

> 本地源码安装：`bb plugin install <插件目录路径> --yes`

## 图文使用教程

### 1. 唤起 Spotlight 浮层与本地即时检索（`Cmd+Shift+K` / `Ctrl+Shift+K`）

在 BB 任意页面按 `Cmd+Shift+K`（Windows/Linux 为 `Ctrl+Shift+K`，可在 **Settings → Keyboard** 重新绑定），或点击左下角侧边栏底部的搜索图标，即可打开搜索浮层。

输入关键词后，插件会基于本地 SQLite 索引在毫秒内完成过滤，支持中英文关键词、按项目筛选、切换是否包含已归档会话，以及自然语言时间表达式（如 `今天`、`昨天`、`上周`、`最近3天`、`today`、`last week`）：

![Spotlight 本地即时检索](./screenshots/spotlight-local-search.png)

### 2. AI 语义检索与直接跳转（`Enter`）

当只记得大概内容、记不清原词时，按下 **`Enter`**（或点击右上角 **`AI 检索`**），插件会调用 BB 内置 AI 对候选会话做语义匹配排序，并展示匹配原因与相关度：

- **`Enter`**：直接跳转到命中的具体消息位置（`messageSeq`）。
- **`Cmd+Enter` / `Ctrl+Enter`**：在分屏中打开该会话。
- **`Shift+Enter`**：跳过缓存重新执行 AI 语义检索。

![AI 语义检索结果与匹配原因](./screenshots/spotlight-ai-search.png)

### 3. 插件设置与本地索引管理

前往 **Settings → Installed plugins → Thread Search**，可以指定语义搜索使用的内置 AI provider、模型和推理强度，也可以查看当前本地索引统计，并手动触发 **增量同步** 或 **全量重建**：

![Thread Search 插件设置与索引状态](./screenshots/plugin-settings.png)

### 4. 命令行（CLI）与对话内调用

```sh
bb thread-search search "上周排查登录报错的会话"   # AI 语义搜索
bb thread-search search "关键词" --local          # 仅本地离线检索
bb thread-search status                           # 查看索引统计
bb thread-search reindex [--force]                # 增量同步 / 强制重建索引
```

- 常用过滤参数：`--project <id>`、`--active-only`、`--limit <1-50>`、`--json`。
- **对话内调用**：插件自带 `thread-search` Skill，在任意 BB 对话中直接让 Agent 帮你检索过往会话即可。

## 常用配置

可在 **Settings → Installed plugins** 中设置，或通过 `bb plugin config thread-search` 修改：

- `aiProvider` / `aiModel` / `aiReasoningLevel`：指定语义搜索使用的内置 AI provider、模型及推理强度（`auto` / `low` / `medium`）。
- `includeArchivedByDefault`：默认是否包含已归档会话（默认 `true`）。
- `maxCandidatesForAi`：送入 AI 排序的候选会话上限（`20–150`，默认 `100`）。
- `aiTimeoutSeconds`：AI 语义搜索超时时间（`10–120` 秒，默认 `40`）。

## 开发调试

```bash
# 类型检查
npx tsc --noEmit

# 构建产物
bb plugin build

# 运行测试
node --test tests/plugin.test.mjs

# 安装到本地 BB
bb plugin install . --yes

# 开发热重载
bb plugin dev
```
