-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 同時編集中の期限 (ISO 8601)。この日時より前は、文書の本文が同時編集の部屋に預けられている。
-- 部屋の外 (CLI、MCP、再公開) からの本文の更新は、この期間は 409 で拒否する。
-- 部屋が接続の開始と活動のたびに延ばし、最後の接続が閉じたときに NULL へ戻す。
-- 部屋が異常終了しても、期限が過ぎれば自然に解除される。
ALTER TABLE documents ADD COLUMN collab_until TEXT;
