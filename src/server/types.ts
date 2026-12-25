import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const projectSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["personal", "standard"]),
  threadCount: z.number().int().nonnegative(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

export const indexStatusSchema = z.object({
  totalThreads: z.number().int().nonnegative(),
  activeThreads: z.number().int().nonnegative(),
  archivedThreads: z.number().int().nonnegative(),
  messageCount: z.number().int().nonnegative(),
  indexing: z.boolean(),
  lastIndexedAt: z.number().nullable(),
  lastError: z.string().nullable(),
  projects: z.array(projectSummarySchema),
});
export type IndexStatus = z.infer<typeof indexStatusSchema>;

export const parsedIntentSchema = z.object({
  timeLabel: z.string().nullable(),
  sinceMs: z.number().nullable(),
  untilMs: z.number().nullable(),
  archiveHint: z.enum(["archived", "active"]).nullable(),
  projectHintId: z.string().nullable(),
  projectHintName: z.string().nullable(),
  keywords: z.array(z.string()),
});
export type ParsedIntent = z.infer<typeof parsedIntentSchema>;

export const searchResultItemSchema = z.object({
  threadId: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  title: z.string(),
  status: z.string(),
  archived: z.boolean(),
  updatedAt: z.number(),
  createdAt: z.number(),
  score: z.number(),
  matchSource: z.enum(["ai", "local", "recent"]),
  reason: z.string().nullable(),
  snippet: z.string(),
  snippetRole: z.enum(["user", "assistant", "title"]).nullable(),
  messageSeq: z.number().int().nonnegative().nullable(),
  messageCount: z.number().int().nonnegative(),
});
export type SearchResultItem = z.infer<typeof searchResultItemSchema>;

export const aiSearchMetaSchema = z.object({
  providerId: z.string().nullable(),
  model: z.string().nullable(),
  candidateCount: z.number().int().nonnegative(),
  cached: z.boolean(),
  fallbackReason: z.string().nullable(),
});
export type AiSearchMeta = z.infer<typeof aiSearchMetaSchema>;

export const searchResponseSchema = z.object({
  mode: z.enum(["local", "ai", "local-fallback", "recent"]),
  query: z.string(),
  results: z.array(searchResultItemSchema),
  parsedIntent: parsedIntentSchema,
  totalIndexed: z.number().int().nonnegative(),
  tookMs: z.number().int().nonnegative(),
  aiMeta: aiSearchMetaSchema.nullable(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

export const searchInputSchema = z
  .object({
    query: z.string().max(1000),
    projectId: z.string().min(1).nullable().optional(),
    includeArchived: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();
export type SearchInput = z.infer<typeof searchInputSchema>;

export const rpcContract = defineRpcContract({
  index_status: {
    input: z.null(),
    output: indexStatusSchema,
  },
  index_sync: {
    input: z
      .object({
        force: z.boolean().optional(),
      })
      .strict()
      .nullable(),
    output: indexStatusSchema,
  },
  search_local: {
    input: searchInputSchema,
    output: searchResponseSchema,
  },
  search_semantic: {
    input: searchInputSchema,
    output: searchResponseSchema,
  },
});

export interface IndexedThreadRow {
  threadId: string;
  projectId: string;
  projectName: string;
  projectKind: "personal" | "standard";
  title: string;
  status: string;
  archived: boolean;
  providerId: string;
  createdAt: number;
  updatedAt: number;
  indexedUpdatedAt: number;
  messageCount: number;
  userPrompts: string;
  assistantSummary: string;
  compactDigest: string;
  indexedAt: number;
}

export interface IndexedMessageRow {
  threadId: string;
  messageSeq: number;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
}

export interface ThreadSearchSettings {
  aiProvider: string;
  aiModel: string;
  aiReasoningLevel: "auto" | "low" | "medium";
  includeArchivedByDefault: boolean;
  maxCandidatesForAi: number;
  aiTimeoutSeconds: number;
}

export const REALTIME_INDEX_UPDATED = "index-updated";
