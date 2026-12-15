-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- リビジョンの本文の大きさ (バイト)。利用者ごとの保存容量の集計に含めるために記録する。
-- 置き換えられた版の大きさで、更新の時点の documents.content_size を写す。
-- 既存の行と、上限を設ける前の文書の版は 0 とし、集計では 0 と数える。
ALTER TABLE document_revisions ADD COLUMN content_size INTEGER NOT NULL DEFAULT 0;
