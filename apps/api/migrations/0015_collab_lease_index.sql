-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 同時編集中の文書の数を数えるための部分索引。
-- 貸出中の文書は、全文書のごく一部のため、NULL の行を索引に含めない。
-- 同時に動く部屋の数の上限の判定で、`collab_until` が現在より後の文書を数えるのに使う。
CREATE INDEX IF NOT EXISTS idx_documents_collab_until
  ON documents(collab_until)
  WHERE collab_until IS NOT NULL;
