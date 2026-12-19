-- 外部キー制約の有効化。
PRAGMA foreign_keys = ON;

-- 同時編集の部屋の、1 日 (UTC) あたりの稼働時間。
-- 公式インフラの無料枠 (Durable Objects の実行時間) を、1 日の間に使い切らないために、
-- 部屋が貸出を延ばすときと、最後の接続が閉じるときに、経過した秒数を加算する。
-- 1 日 1 行で、増え方は小さい。
CREATE TABLE IF NOT EXISTS collab_usage_daily (
  day TEXT PRIMARY KEY,
  room_seconds INTEGER NOT NULL DEFAULT 0
);
