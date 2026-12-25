import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type {
  IndexedMessageRow,
  IndexedThreadRow,
  ProjectSummary,
} from "./types.js";

type PluginDatabase = ReturnType<BbPluginApi["storage"]["database"]>;

const MIGRATIONS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS indexed_threads (
    thread_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    project_kind TEXT NOT NULL DEFAULT 'standard',
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'idle',
    archived INTEGER NOT NULL DEFAULT 0,
    provider_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    indexed_updated_at INTEGER NOT NULL,
    message_count INTEGER NOT NULL DEFAULT 0,
    user_prompts TEXT NOT NULL DEFAULT '',
    assistant_summary TEXT NOT NULL DEFAULT '',
    compact_digest TEXT NOT NULL DEFAULT '',
    indexed_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_indexed_threads_updated_at
    ON indexed_threads(updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_indexed_threads_project
    ON indexed_threads(project_id, archived, updated_at DESC);
  CREATE TABLE IF NOT EXISTS indexed_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL,
    message_seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(thread_id, message_seq)
  );
  CREATE INDEX IF NOT EXISTS idx_indexed_messages_thread
    ON indexed_messages(thread_id, message_seq ASC);`,
];

interface RawThreadRow {
  thread_id: string;
  project_id: string;
  project_name: string;
  project_kind: string;
  title: string;
  status: string;
  archived: number;
  provider_id: string;
  created_at: number;
  updated_at: number;
  indexed_updated_at: number;
  message_count: number;
  user_prompts: string;
  assistant_summary: string;
  compact_digest: string;
  indexed_at: number;
}

interface RawMessageRow {
  thread_id: string;
  message_seq: number;
  role: string;
  text: string;
  created_at: number;
}

function mapThreadRow(row: RawThreadRow): IndexedThreadRow {
  return {
    threadId: row.thread_id,
    projectId: row.project_id,
    projectName: row.project_name,
    projectKind: row.project_kind === "personal" ? "personal" : "standard",
    title: row.title,
    status: row.status,
    archived: row.archived === 1,
    providerId: row.provider_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    indexedUpdatedAt: row.indexed_updated_at,
    messageCount: row.message_count,
    userPrompts: row.user_prompts,
    assistantSummary: row.assistant_summary,
    compactDigest: row.compact_digest,
    indexedAt: row.indexed_at,
  };
}

function mapMessageRow(row: RawMessageRow): IndexedMessageRow {
  return {
    threadId: row.thread_id,
    messageSeq: row.message_seq,
    role: row.role === "assistant" ? "assistant" : "user",
    text: row.text,
    createdAt: row.created_at,
  };
}

export class SearchDatabase {
  private readonly db: PluginDatabase;
  private version = 1;

  constructor(bb: BbPluginApi) {
    this.db = bb.storage.database();
    bb.storage.migrate(this.db, [...MIGRATIONS]);
  }

  getVersion(): number {
    return this.version;
  }

  private bumpVersion(): void {
    this.version += 1;
  }

  getIndexedUpdatedAtMap(): Map<string, number> {
    const rows = this.db
      .prepare("SELECT thread_id, indexed_updated_at FROM indexed_threads")
      .all() as Array<{ thread_id: string; indexed_updated_at: number }>;
    const map = new Map<string, number>();
    for (const row of rows) {
      map.set(row.thread_id, row.indexed_updated_at);
    }
    return map;
  }

  upsertThread(
    thread: IndexedThreadRow,
    messages: readonly IndexedMessageRow[],
  ): void {
    const upsertThreadStmt = this.db.prepare(`
      INSERT INTO indexed_threads (
        thread_id, project_id, project_name, project_kind, title, status,
        archived, provider_id, created_at, updated_at, indexed_updated_at,
        message_count, user_prompts, assistant_summary, compact_digest, indexed_at
      ) VALUES (
        @threadId, @projectId, @projectName, @projectKind, @title, @status,
        @archived, @providerId, @createdAt, @updatedAt, @indexedUpdatedAt,
        @messageCount, @userPrompts, @assistantSummary, @compactDigest, @indexedAt
      )
      ON CONFLICT(thread_id) DO UPDATE SET
        project_id = excluded.project_id,
        project_name = excluded.project_name,
        project_kind = excluded.project_kind,
        title = excluded.title,
        status = excluded.status,
        archived = excluded.archived,
        provider_id = excluded.provider_id,
        created_at = excluded.created_at,
        updated_at = excluded.updated_at,
        indexed_updated_at = excluded.indexed_updated_at,
        message_count = excluded.message_count,
        user_prompts = excluded.user_prompts,
        assistant_summary = excluded.assistant_summary,
        compact_digest = excluded.compact_digest,
        indexed_at = excluded.indexed_at
    `);
    const deleteMsgsStmt = this.db.prepare(
      "DELETE FROM indexed_messages WHERE thread_id = ?",
    );
    const insertMsgStmt = this.db.prepare(`
      INSERT INTO indexed_messages (thread_id, message_seq, role, text, created_at)
      VALUES (@threadId, @messageSeq, @role, @text, @createdAt)
    `);

    const runTx = this.db.transaction(() => {
      upsertThreadStmt.run({
        threadId: thread.threadId,
        projectId: thread.projectId,
        projectName: thread.projectName,
        projectKind: thread.projectKind,
        title: thread.title,
        status: thread.status,
        archived: thread.archived ? 1 : 0,
        providerId: thread.providerId,
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        indexedUpdatedAt: thread.indexedUpdatedAt,
        messageCount: thread.messageCount,
        userPrompts: thread.userPrompts,
        assistantSummary: thread.assistantSummary,
        compactDigest: thread.compactDigest,
        indexedAt: thread.indexedAt,
      });
      deleteMsgsStmt.run(thread.threadId);
      for (const msg of messages) {
        insertMsgStmt.run({
          threadId: msg.threadId,
          messageSeq: msg.messageSeq,
          role: msg.role,
          text: msg.text,
          createdAt: msg.createdAt,
        });
      }
    });

    runTx();
    this.bumpVersion();
  }

  updateThreadMetadataOnly(args: {
    threadId: string;
    title?: string;
    status?: string;
    archived?: boolean;
    updatedAt?: number;
  }): boolean {
    const existing = this.getThread(args.threadId);
    if (!existing) return false;
    this.db
      .prepare(
        `UPDATE indexed_threads
         SET title = @title, status = @status, archived = @archived, updated_at = @updatedAt
         WHERE thread_id = @threadId`,
      )
      .run({
        threadId: args.threadId,
        title: args.title ?? existing.title,
        status: args.status ?? existing.status,
        archived: (args.archived ?? existing.archived) ? 1 : 0,
        updatedAt: args.updatedAt ?? existing.updatedAt,
      });
    this.bumpVersion();
    return true;
  }

  deleteThread(threadId: string): boolean {
    const runTx = this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM indexed_messages WHERE thread_id = ?")
        .run(threadId);
      const res = this.db
        .prepare("DELETE FROM indexed_threads WHERE thread_id = ?")
        .run(threadId);
      return res.changes > 0;
    });
    const removed = runTx();
    if (removed) this.bumpVersion();
    return removed;
  }

  pruneMissingThreads(validThreadIds: ReadonlySet<string>): number {
    const existingRows = this.db
      .prepare("SELECT thread_id FROM indexed_threads")
      .all() as Array<{ thread_id: string }>;
    const toRemove = existingRows
      .map((row) => row.thread_id)
      .filter((id) => !validThreadIds.has(id));
    if (toRemove.length === 0) return 0;

    const delMsgs = this.db.prepare(
      "DELETE FROM indexed_messages WHERE thread_id = ?",
    );
    const delThread = this.db.prepare(
      "DELETE FROM indexed_threads WHERE thread_id = ?",
    );
    const runTx = this.db.transaction(() => {
      for (const id of toRemove) {
        delMsgs.run(id);
        delThread.run(id);
      }
    });
    runTx();
    this.bumpVersion();
    return toRemove.length;
  }

  getThread(threadId: string): IndexedThreadRow | null {
    const row = this.db
      .prepare("SELECT * FROM indexed_threads WHERE thread_id = ?")
      .get(threadId) as RawThreadRow | undefined;
    return row ? mapThreadRow(row) : null;
  }

  listThreads(options?: {
    projectId?: string | null;
    includeArchived?: boolean;
    limit?: number;
  }): IndexedThreadRow[] {
    const clauses: string[] = [];
    const params: Record<string, unknown> = {};

    if (options?.projectId) {
      clauses.push("project_id = @projectId");
      params.projectId = options.projectId;
    }
    if (options?.includeArchived === false) {
      clauses.push("archived = 0");
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limitSql =
      typeof options?.limit === "number" ? "LIMIT @limit" : "";
    if (typeof options?.limit === "number") {
      params.limit = options.limit;
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM indexed_threads ${where} ORDER BY updated_at DESC ${limitSql}`,
      )
      .all(params) as RawThreadRow[];
    return rows.map(mapThreadRow);
  }

  getMessagesForThreads(
    threadIds: readonly string[],
  ): Map<string, IndexedMessageRow[]> {
    const result = new Map<string, IndexedMessageRow[]>();
    if (threadIds.length === 0) return result;

    // Batch in chunks of 200 to stay well below SQLite's bind parameter limit.
    for (let i = 0; i < threadIds.length; i += 200) {
      const chunk = threadIds.slice(i, i + 200);
      const placeholders = chunk.map(() => "?").join(",");
      const rows = this.db
        .prepare(
          `SELECT thread_id, message_seq, role, text, created_at
           FROM indexed_messages
           WHERE thread_id IN (${placeholders})
           ORDER BY message_seq ASC`,
        )
        .all(...chunk) as RawMessageRow[];
      for (const row of rows) {
        const mapped = mapMessageRow(row);
        const list = result.get(mapped.threadId);
        if (list) {
          list.push(mapped);
        } else {
          result.set(mapped.threadId, [mapped]);
        }
      }
    }
    return result;
  }

  getStats(): {
    totalThreads: number;
    activeThreads: number;
    archivedThreads: number;
    messageCount: number;
    projects: ProjectSummary[];
  } {
    const threadCounts = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN archived = 0 THEN 1 ELSE 0 END) AS active,
           SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END) AS archived
         FROM indexed_threads`,
      )
      .get() as {
      total: number;
      active: number | null;
      archived: number | null;
    };

    const msgCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM indexed_messages")
      .get() as { count: number };

    const projectRows = this.db
      .prepare(
        `SELECT project_id, project_name, project_kind, COUNT(*) AS thread_count
         FROM indexed_threads
         GROUP BY project_id, project_name, project_kind
         ORDER BY thread_count DESC, project_name ASC`,
      )
      .all() as Array<{
      project_id: string;
      project_name: string;
      project_kind: string;
      thread_count: number;
    }>;

    return {
      totalThreads: threadCounts.total,
      activeThreads: threadCounts.active ?? 0,
      archivedThreads: threadCounts.archived ?? 0,
      messageCount: msgCount.count,
      projects: projectRows.map((row) => ({
        id: row.project_id,
        name: row.project_name,
        kind: row.project_kind === "personal" ? "personal" : "standard",
        threadCount: row.thread_count,
      })),
    };
  }
}
