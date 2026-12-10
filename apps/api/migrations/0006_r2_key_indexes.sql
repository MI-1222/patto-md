-- R2 キーから参照元の行を引くためのインデックス。
-- 既存の行がキーを重複して持っていても適用できるように、UNIQUE にしない。
CREATE INDEX IF NOT EXISTS idx_documents_content_r2_key ON documents(content_r2_key);
CREATE INDEX IF NOT EXISTS idx_attachments_r2_key ON attachments(r2_key);
