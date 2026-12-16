-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 文書ごとの OGP 画像 (Web からの公開と更新の時点で、ブラウザが生成した PNG) の R2 キーと大きさ (バイト)。
-- 画像が無い文書は、キーが NULL、大きさが 0。通常の添付 (attachments) とは別に持ち、添付の一覧と件数の上限に影響させない。
-- 大きさは、利用者ごとの保存容量の集計に含める。
ALTER TABLE documents ADD COLUMN ogp_image_key TEXT;
ALTER TABLE documents ADD COLUMN ogp_image_size INTEGER NOT NULL DEFAULT 0;

-- 配信の可否の判定と、他の文書が使うキーの検査で、キーから文書を引くための索引。画像の無い文書は含めない。
CREATE INDEX IF NOT EXISTS idx_documents_ogp_image_key
    ON documents(ogp_image_key) WHERE ogp_image_key IS NOT NULL;
