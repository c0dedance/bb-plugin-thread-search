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

## 使用方式

### 1. Spotlight 搜索浮层（`Cmd+Shift+K` / `Ctrl+Shift+K`）

- **打开面板**：在 BB 中按 `Cmd+Shift+K`（Windows/Linux 为 `Ctrl+Shift+K`，可在 **Settings → Keyboard** 重新绑定），或点击侧边栏底部的搜索按钮。
- **两段式搜索**：
  - **直接输入（<30ms）**：毫秒级本地 SQLite 检索，支持中英文关键词以及时间意图解析（如 `今天`、`昨天`、`上周`、`最近3天`、`today`、`yesterday`、`last week`）、项目与归档条件。
  - **按 `Enter`**：调用 BB 内置 AI 对候选会话做语义匹配排序，并给出匹配原因。
- **打开结果**：选中后按 `Enter` 直接跳转到命中的具体消息（`messageSeq`）；按 `Cmd+Enter` / `Ctrl+Enter` 在分屏中打开。

### 2. 命令行（CLI）

```sh
bb thread-search search "上周排查登录报错的会话"   # AI 语义搜索
bb thread-search search "关键词" --local          # 仅本地离线检索
bb thread-search status                           # 查看索引统计
bb thread-search reindex [--force]                # 增量同步 / 强制重建索引
```

> 常用过滤参数：`--project <id>`、`--active-only`、`--limit <1-50>`、`--json`

### 3. 对话中直接调用

插件自带 `thread-search` Skill，在任意 BB 对话中直接让 Agent 帮你检索过往会话即可。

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
