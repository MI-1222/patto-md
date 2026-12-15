-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 文書ごとの、リビジョン履歴を保存するかどうかの設定。
-- 1 のときだけ、本文の更新で置き換えられる版を document_revisions へ残す。
-- 既定は 0 (保存しない)。0 へ戻すときは、アプリケーションが、その文書の履歴の行と R2 の本文を削除する。
ALTER TABLE documents ADD COLUMN revisions_enabled INTEGER NOT NULL DEFAULT 0
    CHECK (revisions_enabled IN (0, 1));

-- すでに履歴を持つ文書は、履歴の保存を有効のままにする。
-- 設定が 0 のまま、閲覧できる履歴だけが残る状態を作らないためである。
UPDATE documents
SET revisions_enabled = 1
WHERE id IN (SELECT DISTINCT document_id FROM document_revisions);
