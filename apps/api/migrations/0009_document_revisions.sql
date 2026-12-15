-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 文書のリビジョン履歴。文書の本文を更新するたびに、置き換えられる直前の版を 1 行ずつ残す。
-- 現行の版は documents が持つため、この表には現行より前の版だけが入る。
--
-- 行の意味は「更新によって置き換えられた版」である。
-- title と content_r2_key は、置き換えられた版の内容を表す。
-- created_at、created_by_*、created_via は、その版を置き換えた更新の日時と実行者を表す。
-- 版そのものを書いた人は、一つ前の行の実行者になる。
--
-- revision_number は文書ごとに 1 から増える通し番号で、古い版を削除しても詰め直さず、再利用しない。
-- 本文の実体は R2 に置き、文書と同じ有効期限のプレフィックスの下に保存する。
-- 保持する件数の上限は、アプリケーション側で制御する。
--
-- 親の文書は論理削除 (status = 'deleted') で扱うため、通常の運用では行は消えない。
-- 文書の行を物理削除した場合は ON DELETE CASCADE で行も消える。R2 の実体は、
-- 文書と同じ有効期限のプレフィックスのライフサイクルで消える。
-- created_at は、アプリケーションが ISO 8601 の文字列で書く (列の既定値は持たない)。
-- created_by_user_id と created_by_provider は、更新者が利用者の場合に限り、両方に値が入る。
-- 編集用や更新用のトークンだけで更新した場合は、どちらも NULL になる。
-- created_via は、更新の経路 (REST API か MCP) を表す。
CREATE TABLE IF NOT EXISTS document_revisions (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
    title TEXT NOT NULL,
    content_r2_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by_user_id TEXT,
    created_by_provider TEXT,
    created_via TEXT NOT NULL DEFAULT 'api' CHECK (created_via IN ('api', 'mcp')),
    CHECK ((created_by_user_id IS NULL) = (created_by_provider IS NULL))
);

-- 文書ごとに、新しい版から順に一覧する、または上限を超えた古い版を探すためのインデックス。
-- 同じ文書の同じ番号の重複を防ぐ一意制約を兼ねる。制約を別に持つと、同じ内容の索引が 2 つになり、挿入の書き込みが増える。
CREATE UNIQUE INDEX IF NOT EXISTS idx_revisions_doc_rev
    ON document_revisions(document_id, revision_number DESC);

-- R2 キーから参照元の行を引くためのインデックス。
-- 既存の行がキーを重複して持っていても適用できるように、UNIQUE にしない。
CREATE INDEX IF NOT EXISTS idx_revisions_r2_key ON document_revisions(content_r2_key);
