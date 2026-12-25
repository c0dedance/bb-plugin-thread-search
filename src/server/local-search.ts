import type {
  IndexedMessageRow,
  IndexedThreadRow,
  ParsedIntent,
  ProjectSummary,
  SearchResultItem,
} from "./types.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const EN_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "to",
  "of",
  "in",
  "on",
  "at",
  "for",
  "with",
  "about",
  "from",
  "by",
  "that",
  "this",
  "those",
  "these",
  "it",
  "me",
  "my",
  "i",
  "we",
  "you",
  "help",
  "find",
  "search",
  "thread",
  "threads",
  "chat",
  "session",
  "conversation",
  "previous",
  "before",
  "ago",
  "did",
  "do",
  "does",
  "can",
  "could",
  "where",
  "what",
  "when",
  "which",
  "how",
]);

const ZH_STOP_PHRASES = [
  "帮我找一下",
  "帮我找找",
  "帮我查一下",
  "帮我查查",
  "帮我搜一下",
  "帮我搜索",
  "找一下",
  "查一下",
  "搜一下",
  "那个会话",
  "那个对话",
  "那个聊天",
  "之前的会话",
  "之前的对话",
  "历史会话",
  "相关会话",
  "讨论过的",
  "之前说过",
  "之前做过",
  "之前写过",
  "之前聊过",
  "之前修过",
  "帮我",
  "之前",
  "上次",
  "那个",
  "这个",
  "有关",
  "关于",
  "怎么",
  "如何",
  "什么",
  "哪个",
  "一个",
  "会话",
  "对话",
  "聊天",
  "记录",
  "问题",
  "东西",
];

const ZH_STOP_CHARS = new Set([
  "的",
  "了",
  "在",
  "是",
  "我",
  "有",
  "和",
  "就",
  "不",
  "人",
  "都",
  "一",
  "上",
  "也",
  "很",
  "到",
  "说",
  "要",
  "去",
  "你",
  "会",
  "着",
  "没",
  "看",
  "好",
  "这",
  "那",
  "里",
  "把",
  "给",
  "被",
  "让",
  "用",
  "做",
  "下",
  "过",
  "个",
  "吗",
  "呢",
  "啊",
  "吧",
]);

interface TimeMatch {
  label: string;
  sinceMs: number;
  untilMs: number | null;
  matchedText: string;
}

function startOfLocalDay(nowMs: number): number {
  const date = new Date(nowMs);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfLocalWeek(nowMs: number): number {
  const date = new Date(nowMs);
  const day = date.getDay(); // 0 = Sunday
  const diffToMonday = day === 0 ? 6 : day - 1;
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - diffToMonday);
  return date.getTime();
}

function extractTimeMatch(query: string, nowMs: number): TimeMatch | null {
  const todayStart = startOfLocalDay(nowMs);
  const weekStart = startOfLocalWeek(nowMs);
  const lower = query.toLowerCase();

  const rules: Array<{ pattern: RegExp; resolve: (m: RegExpMatchArray) => TimeMatch }> = [
    {
      pattern: /(今天|今日|\btoday\b)/i,
      resolve: (m) => ({
        label: "今天",
        sinceMs: todayStart,
        untilMs: null,
        matchedText: m[0],
      }),
    },
    {
      pattern: /(昨天|昨日|\byesterday\b)/i,
      resolve: (m) => ({
        label: "昨天",
        sinceMs: todayStart - DAY_MS,
        untilMs: todayStart + 6 * 60 * 60 * 1000, // slight grace into early morning
        matchedText: m[0],
      }),
    },
    {
      pattern: /(前天)/,
      resolve: (m) => ({
        label: "前天",
        sinceMs: todayStart - 2 * DAY_MS,
        untilMs: todayStart - DAY_MS + 6 * 60 * 60 * 1000,
        matchedText: m[0],
      }),
    },
    {
      pattern: /(最近|近)\s*([0-9一二两三四五六七八九十]+)\s*天/,
      resolve: (m) => {
        const days = parseSmallChineseNumber(m[2] ?? "3");
        return {
          label: `最近 ${days} 天`,
          sinceMs: nowMs - days * DAY_MS,
          untilMs: null,
          matchedText: m[0],
        };
      },
    },
    {
      pattern: /\blast\s+(\d+)\s+days?\b/i,
      resolve: (m) => {
        const days = Math.max(1, Math.min(365, Number(m[1]) || 7));
        return {
          label: `最近 ${days} 天`,
          sinceMs: nowMs - days * DAY_MS,
          untilMs: null,
          matchedText: m[0],
        };
      },
    },
    {
      pattern: /(上周|上星期|\blast week\b)/i,
      resolve: (m) => ({
        label: "上周",
        sinceMs: weekStart - 7 * DAY_MS,
        untilMs: weekStart + DAY_MS,
        matchedText: m[0],
      }),
    },
    {
      pattern: /(这周|本周|这星期|\bthis week\b)/i,
      resolve: (m) => ({
        label: "本周",
        sinceMs: weekStart,
        untilMs: null,
        matchedText: m[0],
      }),
    },
    {
      pattern: /(最近一周|近一周|近7天|最近7天|\bpast week\b)/i,
      resolve: (m) => ({
        label: "最近 7 天",
        sinceMs: nowMs - 7 * DAY_MS,
        untilMs: null,
        matchedText: m[0],
      }),
    },
    {
      pattern: /(上个月|上月|\blast month\b)/i,
      resolve: (m) => {
        const d = new Date(nowMs);
        const startPrev = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
        const endPrev = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
        return {
          label: "上个月",
          sinceMs: startPrev,
          untilMs: endPrev + DAY_MS,
          matchedText: m[0],
        };
      },
    },
    {
      pattern: /(这个月|本月|\bthis month\b)/i,
      resolve: (m) => {
        const d = new Date(nowMs);
        const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
        return {
          label: "本月",
          sinceMs: start,
          untilMs: null,
          matchedText: m[0],
        };
      },
    },
    {
      pattern: /(最近一个月|近一个月|最近30天|近30天|\blast 30 days\b)/i,
      resolve: (m) => ({
        label: "最近 30 天",
        sinceMs: nowMs - 30 * DAY_MS,
        untilMs: null,
        matchedText: m[0],
      }),
    },
  ];

  for (const rule of rules) {
    const match = lower.match(rule.pattern) ?? query.match(rule.pattern);
    if (match) return rule.resolve(match);
  }
  return null;
}

function parseSmallChineseNumber(raw: string): number {
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) return Math.min(365, Math.round(num));
  const map: Record<string, number> = {
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  return map[raw] ?? 7;
}

export function tokenizeForSearch(input: string): {
  latinTokens: string[];
  cjkBigrams: string[];
  cjkRuns: string[];
  displayKeywords: string[];
} {
  let cleaned = input.toLowerCase();
  for (const phrase of ZH_STOP_PHRASES) {
    cleaned = cleaned.split(phrase).join(" ");
  }

  const latinTokens: string[] = [];
  const latinSeen = new Set<string>();
  for (const match of cleaned.matchAll(/[a-z0-9][a-z0-9_./:-]{0,63}/g)) {
    const token = match[0].replace(/^[:./-]+|[:./-]+$/g, "");
    if (token.length >= 2 && !EN_STOP_WORDS.has(token) && !latinSeen.has(token)) {
      latinSeen.add(token);
      latinTokens.push(token);
    }
  }

  const cjkRuns: string[] = [];
  const cjkBigrams: string[] = [];
  const bigramSeen = new Set<string>();

  for (const match of cleaned.matchAll(/[\u4e00-\u9fff]+/g)) {
    const rawRun = match[0];
    // Trim leading/trailing stop chars from each CJK segment
    let start = 0;
    let end = rawRun.length;
    while (start < end && ZH_STOP_CHARS.has(rawRun[start]!)) start += 1;
    while (end > start && ZH_STOP_CHARS.has(rawRun[end - 1]!)) end -= 1;
    const run = rawRun.slice(start, end);
    if (!run) continue;

    if (run.length >= 2) {
      cjkRuns.push(run);
      for (let i = 0; i < run.length - 1; i += 1) {
        const bg = run.slice(i, i + 2);
        if (
          !bigramSeen.has(bg) &&
          !(ZH_STOP_CHARS.has(bg[0]!) && ZH_STOP_CHARS.has(bg[1]!))
        ) {
          bigramSeen.add(bg);
          cjkBigrams.push(bg);
        }
      }
    } else if (!ZH_STOP_CHARS.has(run)) {
      cjkRuns.push(run);
      if (!bigramSeen.has(run)) {
        bigramSeen.add(run);
        cjkBigrams.push(run);
      }
    }
  }

  const displayKeywords = [...latinTokens, ...cjkRuns].slice(0, 12);
  return { latinTokens, cjkBigrams, cjkRuns, displayKeywords };
}

export function parseQueryIntent(
  query: string,
  projects: readonly ProjectSummary[],
  nowMs: number = Date.now(),
): ParsedIntent {
  const trimmed = query.trim();
  let residual = trimmed;

  const timeMatch = extractTimeMatch(trimmed, nowMs);
  if (timeMatch) {
    residual = residual.replace(new RegExp(escapeRegex(timeMatch.matchedText), "i"), " ");
  }

  let archiveHint: "archived" | "active" | null = null;
  if (/(已归档|归档的|归档|\barchived\b)/i.test(residual)) {
    archiveHint = "archived";
    residual = residual.replace(/(已归档|归档的|归档|\barchived\b)/gi, " ");
  } else if (/(未归档|活跃的|\bactive only\b)/i.test(residual)) {
    archiveHint = "active";
    residual = residual.replace(/(未归档|活跃的|\bactive only\b)/gi, " ");
  }

  let projectHintId: string | null = null;
  let projectHintName: string | null = null;
  const lowerResidual = residual.toLowerCase();
  // Match longest project name first to avoid partial shadowing (e.g. "esp" vs "esp-robot")
  const sortedProjects = [...projects].sort((a, b) => b.name.length - a.name.length);
  for (const project of sortedProjects) {
    const pName = project.name.trim().toLowerCase();
    if (pName.length < 2) continue;
    // Word-ish boundary for Latin project names so "ad" doesn't match "thread"
    const isAscii = /^[a-z0-9_-]+$/.test(pName);
    const matched = isAscii
      ? new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(pName)}(?:$|[^a-z0-9_])`, "i").test(
          lowerResidual,
        )
      : lowerResidual.includes(pName);
    if (matched) {
      projectHintId = project.id;
      projectHintName = project.name;
      break;
    }
  }

  const { displayKeywords } = tokenizeForSearch(residual);

  return {
    timeLabel: timeMatch?.label ?? null,
    sinceMs: timeMatch?.sinceMs ?? null,
    untilMs: timeMatch?.untilMs ?? null,
    archiveHint,
    projectHintId,
    projectHintName,
    keywords: displayKeywords,
  };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle || !haystack) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count += 1;
    idx += needle.length;
    if (count >= 5) break;
  }
  return count;
}

function scoreField(
  fieldLower: string,
  tokens: { latinTokens: string[]; cjkBigrams: string[]; cjkRuns: string[] },
  weight: number,
): number {
  if (!fieldLower) return 0;
  let score = 0;

  for (const token of tokens.latinTokens) {
    const hits = countOccurrences(fieldLower, token);
    if (hits > 0) {
      score += weight * (4 + Math.min(hits - 1, 3) * 0.8);
    }
  }

  for (const run of tokens.cjkRuns) {
    if (run.length >= 2 && fieldLower.includes(run)) {
      score += weight * (5.5 + Math.min(run.length, 6) * 0.6);
    }
  }

  for (const bg of tokens.cjkBigrams) {
    if (fieldLower.includes(bg)) {
      score += weight * 1.8;
    }
  }

  return score;
}

export function extractBestSnippet(
  thread: IndexedThreadRow,
  messages: readonly IndexedMessageRow[],
  tokens: { latinTokens: string[]; cjkBigrams: string[]; cjkRuns: string[] },
): {
  snippet: string;
  snippetRole: "user" | "assistant" | "title" | null;
  messageSeq: number | null;
} {
  let bestMsg: IndexedMessageRow | null = null;
  let bestScore = -1;

  for (const msg of messages) {
    const textLower = msg.text.toLowerCase();
    const roleWeight = msg.role === "user" ? 1.35 : 1.0;
    const score = scoreField(textLower, tokens, roleWeight);
    if (score > bestScore) {
      bestScore = score;
      bestMsg = msg;
    }
  }

  if (bestMsg && bestScore > 0) {
    return {
      snippet: buildWindowedSnippet(bestMsg.text, tokens, 180),
      snippetRole: bestMsg.role,
      messageSeq: bestMsg.messageSeq,
    };
  }

  const firstUser = messages.find((m) => m.role === "user") ?? messages[0] ?? null;
  if (firstUser) {
    return {
      snippet: collapseWhitespace(firstUser.text).slice(0, 180),
      snippetRole: firstUser.role,
      messageSeq: firstUser.messageSeq,
    };
  }

  return {
    snippet: thread.compactDigest.slice(0, 180) || thread.title,
    snippetRole: "title",
    messageSeq: null,
  };
}

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function buildWindowedSnippet(
  rawText: string,
  tokens: { latinTokens: string[]; cjkBigrams: string[]; cjkRuns: string[] },
  maxLength: number,
): string {
  const clean = collapseWhitespace(rawText);
  if (clean.length <= maxLength) return clean;

  const lower = clean.toLowerCase();
  const needles = [...tokens.cjkRuns, ...tokens.latinTokens, ...tokens.cjkBigrams];
  let firstHit = -1;
  for (const needle of needles) {
    const idx = lower.indexOf(needle);
    if (idx !== -1 && (firstHit === -1 || idx < firstHit)) {
      firstHit = idx;
    }
  }

  if (firstHit <= 30) {
    return `${clean.slice(0, maxLength - 1)}…`;
  }

  const start = Math.max(0, firstHit - 45);
  const end = Math.min(clean.length, start + maxLength - 2);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export interface LocalSearchCandidate {
  thread: IndexedThreadRow;
  score: number;
  lexicalScore: number;
  timeMatched: boolean;
}

export function rankThreadsLocally(args: {
  query: string;
  threads: readonly IndexedThreadRow[];
  projects: readonly ProjectSummary[];
  nowMs?: number;
}): {
  intent: ParsedIntent;
  ranked: LocalSearchCandidate[];
  tokens: ReturnType<typeof tokenizeForSearch>;
} {
  const nowMs = args.nowMs ?? Date.now();
  const trimmed = args.query.trim();
  const intent = parseQueryIntent(trimmed, args.projects, nowMs);

  let residual = trimmed;
  if (intent.timeLabel) {
    const tm = extractTimeMatch(trimmed, nowMs);
    if (tm) {
      residual = residual.replace(new RegExp(escapeRegex(tm.matchedText), "i"), " ");
    }
  }
  const tokens = tokenizeForSearch(residual);
  const fullPhrase = collapseWhitespace(residual).toLowerCase();
  const hasLexicalTokens =
    tokens.latinTokens.length > 0 ||
    tokens.cjkBigrams.length > 0 ||
    tokens.cjkRuns.length > 0;

  const scored: LocalSearchCandidate[] = [];

  for (const thread of args.threads) {
    const titleLower = thread.title.toLowerCase();
    const userLower = thread.userPrompts.toLowerCase();
    const assistantLower = thread.assistantSummary.toLowerCase();
    const projectLower = thread.projectName.toLowerCase();

    let lexicalScore = 0;
    if (hasLexicalTokens) {
      lexicalScore += scoreField(titleLower, tokens, 3.0);
      lexicalScore += scoreField(userLower, tokens, 2.2);
      lexicalScore += scoreField(assistantLower, tokens, 1.2);
      lexicalScore += scoreField(projectLower, tokens, 1.8);

      if (fullPhrase.length >= 2) {
        if (titleLower.includes(fullPhrase)) lexicalScore += 35;
        else if (userLower.includes(fullPhrase)) lexicalScore += 22;
        else if (assistantLower.includes(fullPhrase)) lexicalScore += 12;
      }
    }

    let timeMatched = false;
    let intentBoost = 0;
    if (intent.sinceMs !== null) {
      const withinStart = thread.updatedAt >= intent.sinceMs || thread.createdAt >= intent.sinceMs;
      const withinEnd =
        intent.untilMs === null ||
        thread.updatedAt <= intent.untilMs ||
        thread.createdAt <= intent.untilMs;
      if (withinStart && withinEnd) {
        timeMatched = true;
        intentBoost += 22;
      } else {
        intentBoost -= 12;
      }
    }

    if (intent.projectHintId) {
      if (thread.projectId === intent.projectHintId) {
        intentBoost += 14;
      }
    }

    if (intent.archiveHint === "archived" && thread.archived) {
      intentBoost += 10;
    } else if (intent.archiveHint === "active" && !thread.archived) {
      intentBoost += 6;
    }

    // Gentle recency tie-breaker (0 to 5 points over 60 days)
    const ageDays = Math.max(0, (nowMs - thread.updatedAt) / DAY_MS);
    const recencyBoost = 5 / (1 + ageDays / 14);

    // Determine whether this thread qualifies as a local match
    const hasFilterIntent =
      intent.sinceMs !== null ||
      intent.projectHintId !== null ||
      intent.archiveHint !== null;

    if (trimmed === "") {
      scored.push({
        thread,
        score: recencyBoost,
        lexicalScore: 0,
        timeMatched: false,
      });
      continue;
    }

    if (hasLexicalTokens) {
      if (lexicalScore > 0 || (timeMatched && intent.projectHintId === thread.projectId)) {
        scored.push({
          thread,
          score: lexicalScore + intentBoost + recencyBoost,
          lexicalScore,
          timeMatched,
        });
      }
    } else if (hasFilterIntent) {
      // Query was purely temporal/project/archive filter (e.g. "上周的会话", "webapp 归档")
      const matchesTime = intent.sinceMs === null || timeMatched;
      const matchesProject =
        intent.projectHintId === null || thread.projectId === intent.projectHintId;
      const matchesArchive =
        intent.archiveHint === null ||
        (intent.archiveHint === "archived" ? thread.archived : !thread.archived);
      if (matchesTime && matchesProject && matchesArchive) {
        scored.push({
          thread,
          score: 20 + intentBoost + recencyBoost,
          lexicalScore: 0,
          timeMatched,
        });
      }
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.thread.updatedAt - a.thread.updatedAt;
  });

  return { intent, ranked: scored, tokens };
}

export function buildLocalSearchResults(args: {
  query: string;
  ranked: readonly LocalSearchCandidate[];
  messagesByThread: ReadonlyMap<string, readonly IndexedMessageRow[]>;
  tokens: ReturnType<typeof tokenizeForSearch>;
  limit: number;
}): SearchResultItem[] {
  const isRecentOnly = args.query.trim() === "";
  const top = args.ranked.slice(0, args.limit);
  const maxScore = top.length > 0 ? Math.max(top[0]!.score, 1) : 1;

  return top.map((entry) => {
    const messages = args.messagesByThread.get(entry.thread.threadId) ?? [];
    const { snippet, snippetRole, messageSeq } = extractBestSnippet(
      entry.thread,
      messages,
      args.tokens,
    );
    const normalizedScore = isRecentOnly
      ? 0
      : Math.min(99, Math.max(15, Math.round((entry.score / maxScore) * 95)));

    return {
      threadId: entry.thread.threadId,
      projectId: entry.thread.projectId,
      projectName: entry.thread.projectName,
      title: entry.thread.title,
      status: entry.thread.status,
      archived: entry.thread.archived,
      updatedAt: entry.thread.updatedAt,
      createdAt: entry.thread.createdAt,
      score: normalizedScore,
      matchSource: isRecentOnly ? "recent" : "local",
      reason: null,
      snippet,
      snippetRole,
      messageSeq,
      messageCount: entry.thread.messageCount,
    };
  });
}
