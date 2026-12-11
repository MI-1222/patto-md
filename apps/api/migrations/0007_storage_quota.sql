-- 利用者ごとの保存容量の上限のために、本文の大きさ (バイト) を記録する列。
-- 既存の行は 0 とし、次の更新か再公開で実際の大きさを記録する。
ALTER TABLE documents ADD COLUMN content_size INTEGER NOT NULL DEFAULT 0;

-- 所有者ごとの使用量の集計と、所有文書の一覧のためのインデックス。
CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_provider, owner_user_id);

-- 文書ごとの添付の合計を引くためのインデックス。無いと、集計のたびに添付の表を全件走査する。
CREATE INDEX IF NOT EXISTS idx_attachments_document ON attachments(document_id);
