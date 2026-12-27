-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 所有者ごとの使用量の集計が、数える文書だけを読めるようにする索引。
-- 削除は論理削除で、期限切れの文書も行が残るため、所有者だけで引くと、
-- 過去に公開した全件を、登録や更新のたびに読むことになる。
CREATE INDEX IF NOT EXISTS idx_documents_owner_status_expiry
    ON documents(owner_provider, owner_user_id, status, expires_at);

-- 上の索引の先頭の 2 列と同じ内容のため、登録で書き込む行数を増やさないように消す。
-- 所有者だけで引く問い合わせ (所有文書の一覧など) は、上の索引の先頭の 2 列を使う。
DROP INDEX IF EXISTS idx_documents_owner;
